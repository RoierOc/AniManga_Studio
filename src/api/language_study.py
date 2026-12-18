"""Inventario textual de episodios autorizados para el reproductor nativo."""
import hashlib
import json
import math
from collections import OrderedDict
from concurrent.futures import Future
from pathlib import Path
import subprocess
import tempfile
from threading import RLock

import pysubs2

from flask import Blueprint, jsonify, request

from api import anime
from api.anime_file_usage import reserve_paths
from api.observability import record_error
from api.subtitle import _LANG_NAMES, _is_sign_style, is_ass_drawing

language_study_bp = Blueprint('language_study', __name__)
_TEXT_CODECS = {'ass', 'ssa', 'subrip', 'srt', 'mov_text', 'webvtt', 'text'}
_SIDECAR_FORMATS = {'.ass': 'ass', '.ssa': 'ssa', '.srt': 'subrip', '.vtt': 'webvtt'}
_LANGUAGES = set(_LANG_NAMES) | {'es', 'spa', 'und'}
MAX_SUBTITLE_BYTES = 10 * 1024 * 1024
MAX_EVENTS = 20_000
CACHE_TRACKS = 32
CACHE_BYTES = 32 * 1024 * 1024
_PARSER_VERSION = 'pysubs2-1.8.1-study-2'
_cache = OrderedDict()
_inflight = {}
_cache_lock = RLock()


class StudyError(Exception):
    def __init__(self, message, code, status):
        super().__init__(message)
        self.code, self.status = code, status


@language_study_bp.errorhandler(StudyError)
def _error(error):
    return jsonify(error=str(error), code=error.code), error.status


def _body(*, require_anime=True):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise StudyError('Se requiere EpisodeRef', 'invalid_input', 400)
    if (not isinstance(data.get('anime_id'), str) or (require_anime and not data['anime_id'].strip())
            or isinstance(data.get('episode'), bool)
            or not isinstance(data.get('episode'), (int, float))
            or (isinstance(data['episode'], float) and not math.isfinite(data['episode']))
            or data['episode'] < 0 or data['episode'] != int(data['episode'])):
        raise StudyError('Identidad de episodio inválida', 'invalid_input', 400)
    for field in ('episode_key', 'info_hash', 'relative_path', 'local_path', 'track_id'):
        if field in data and not isinstance(data[field], str):
            raise StudyError('Identidad de episodio inválida', 'invalid_input', 400)
    if 'file_index' in data and (type(data['file_index']) is not int or data['file_index'] < 0):
        raise StudyError('Índice de archivo inválido', 'invalid_input', 400)
    data['episode'] = int(data['episode'])
    return data


def _fingerprint(path):
    stat = path.stat()
    return (str(path.resolve()), stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns)


def _cached(key, compute):
    """Share in-flight work; store serialized bytes so the memory limit is measurable."""
    with _cache_lock:
        if key in _cache:
            _cache.move_to_end(key)
            return json.loads(_cache[key])
        future = _inflight.get(key)
        owner = future is None
        if owner:
            if len(_inflight) >= CACHE_TRACKS:
                raise StudyError('Demasiadas extracciones simultáneas', 'file_busy', 409)
            future = _inflight[key] = Future()
    if not owner:
        return json.loads(future.result())
    try:
        raw = json.dumps(compute(), ensure_ascii=False, allow_nan=False).encode('utf-8')
        with _cache_lock:
            if len(raw) <= CACHE_BYTES:
                _cache[key] = raw
                while len(_cache) > CACHE_TRACKS or sum(map(len, _cache.values())) > CACHE_BYTES:
                    _cache.popitem(last=False)
            future.set_result(raw)
        return json.loads(raw)
    except Exception as exc:
        future.set_exception(exc)
        raise
    finally:
        with _cache_lock:
            _inflight.pop(key, None)


def _resolve(data):
    row = anime._lib_read().get(data['anime_id'])
    if not row:
        raise StudyError('Episodio no registrado', 'forbidden', 403)
    identity = dict(data)
    episodes = row.get('episodes') or {}
    if identity.get('info_hash') and not any(
            str(ep.get('info_hash') or '').lower() == identity['info_hash'].lower()
            for ep in episodes.values()):
        raise StudyError('Torrent no registrado', 'forbidden', 403)
    if not identity.get('local_path') and not identity.get('info_hash'):
        ep = episodes.get(str(identity.get('episode_key') or identity['episode'])) or {}
        identity['local_path'] = ep.get('local_path') or row.get('local_path') or ''
        identity['info_hash'] = ep.get('info_hash') or ''
    video, error = anime.resolve_episode_video(identity)
    if error:
        _, status = error
        code = {400: 'invalid_input', 403: 'forbidden', 404: 'not_found'}.get(status, 'resolve_failed')
        # Resolver messages can contain private filesystem paths.
        raise StudyError('No se pudo resolver el episodio autorizado', code, status)
    if not video or not Path(video).is_file():
        raise StudyError('Archivo no disponible', 'not_found', 404)
    return Path(video).resolve()


def _id(video, source, selector):
    # Identity survives server restarts; authorization comes from episode/track validation.
    value = json.dumps([str(Path(video).resolve()), source, str(selector)], ensure_ascii=False).encode('utf-8')
    return hashlib.sha256(value).hexdigest()


def _probe(path):
    with tempfile.TemporaryFile() as output, tempfile.TemporaryFile() as errors:
        try:
            result = subprocess.run(
                ['ffprobe', '-v', 'error', '-show_streams', '-of', 'json', str(path)],
                stdout=output, stderr=errors, timeout=15, check=False)
        except subprocess.TimeoutExpired as exc:
            raise StudyError('FFprobe agotó el tiempo límite', 'tool_timeout', 504) from exc
        except OSError as exc:
            raise StudyError('FFprobe no disponible', 'tool_failed', 502) from exc
        if result.returncode:
            raise StudyError('FFprobe no pudo leer el archivo', 'tool_failed', 502)
        output.seek(0)
        raw = output.read(1024 * 1024 + 1)
        if len(raw) > 1024 * 1024:
            raise StudyError('Inventario demasiado grande', 'limit_exceeded', 413)
        try:
            streams = json.loads(raw)['streams']
            if not isinstance(streams, list):
                raise ValueError('streams')
            return streams
        except (ValueError, KeyError, TypeError) as exc:
            raise StudyError('Inventario FFprobe inválido', 'tool_failed', 502) from exc


def _inventory(video):
    tracks, paths = [], {}
    subtitle_index = 0
    fingerprint = _fingerprint(video)
    streams = _cached(('probe', fingerprint), lambda: _probe(video))
    if fingerprint != _fingerprint(video):
        raise StudyError('El archivo cambió durante el sondeo', 'file_unavailable', 409)
    for stream in streams:
        if not isinstance(stream, dict):
            raise StudyError('Inventario FFprobe inválido', 'tool_failed', 502)
        if stream.get('codec_type') != 'subtitle':
            continue
        index = stream.get('index')
        if type(index) is not int or index < 0:
            raise StudyError('Índice FFprobe inválido', 'tool_failed', 502)
        if any(stream.get(field) is not None and not isinstance(stream[field], dict)
               for field in ('tags', 'disposition')):
            raise StudyError('Metadatos FFprobe inválidos', 'tool_failed', 502)
        tags = stream.get('tags') or {}
        codec = stream.get('codec_name') or 'unknown'
        if (not isinstance(codec, str)
                or any(tags.get(field) is not None and not isinstance(tags[field], str)
                       for field in ('language', 'title'))):
            raise StudyError('Metadatos FFprobe inválidos', 'tool_failed', 502)
        tracks.append({'id': _id(video, 'embedded', index), 'source': 'embedded',
                       'stream_index': index, 'subtitle_index': subtitle_index,
                       'language': tags.get('language') or 'und', 'title': tags.get('title') or '',
                       'codec': codec, 'forced': bool((stream.get('disposition') or {}).get('forced')),
                       'text_supported': codec in _TEXT_CODECS})
        subtitle_index += 1
    for path in sorted(video.parent.iterdir()):
        codec = _SIDECAR_FORMATS.get(path.suffix.lower())
        if not codec or not (path.stem == video.stem or path.stem.startswith(video.stem + '.')):
            continue
        _validate_sidecar(video, path)
        if not path.is_file():
            continue
        suffix = path.stem[len(video.stem):].strip('.').split('.')
        language = next((part for part in suffix if part.lower().split('-')[0] in _LANGUAGES), 'und')
        track_id = _id(video, 'sidecar', path.name)
        tracks.append({'id': track_id, 'source': 'sidecar', 'stream_index': None,
                       'subtitle_index': None, 'language': language, 'title': path.name,
                       'codec': codec, 'forced': 'forced' in [part.lower() for part in suffix],
                       'text_supported': True})
        paths[track_id] = path
    return tracks, paths


def _validate_sidecar(video, path):
    target = path.resolve()
    if (target.parent != video.parent
            or not (target.stem == video.stem or target.stem.startswith(video.stem + '.'))):
        raise StudyError('Sidecar fuera del episodio autorizado', 'forbidden', 403)


def _parse(path, codec, track_id):
    with path.open('rb') as source:
        raw = source.read(MAX_SUBTITLE_BYTES + 1)
    if len(raw) > MAX_SUBTITLE_BYTES:
        raise StudyError('Subtítulo supera 10 MiB', 'limit_exceeded', 413)
    if not raw.strip():
        return []
    try:
        # UTF-16 BOMs are common in local SRTs; never replace unreadable characters.
        encoding = 'utf-16' if raw.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig'
        text = raw.decode(encoding)
        fmt = {'subrip': 'srt', 'webvtt': 'vtt'}.get(codec, codec)
        if fmt in ('ass', 'ssa') and '[Events]' not in text:
            raise ValueError('Missing ASS events section')
        if fmt in ('ass', 'ssa'):
            count = 0
            for line in text.splitlines():
                if line.strip().startswith(('Dialogue:', 'Comment:')):
                    if len(line.split(':', 1)[1].split(',', 9)) != 10:
                        raise ValueError('Incomplete ASS event')
                    count += 1
                    if count > MAX_EVENTS:
                        raise StudyError('Subtítulo supera 20.000 eventos', 'limit_exceeded', 413)
        subs = pysubs2.SSAFile.from_string(text, format_=fmt)
    except (UnicodeError, ValueError, pysubs2.exceptions.Pysubs2Error) as exc:
        raise StudyError('Subtítulo ilegible', 'invalid_subtitle', 422) from exc
    if len(subs) > MAX_EVENTS:
        raise StudyError('Subtítulo supera 20.000 eventos', 'limit_exceeded', 413)
    # pysubs2 accepts unrecognizable SRT as zero events; distinguish corruption from an empty file.
    if not subs and fmt in ('srt', 'vtt') and text.strip() != 'WEBVTT':
        raise StudyError('Subtítulo sin eventos válidos', 'invalid_subtitle', 422)
    rows = []
    try:
        play_res_y = float(subs.info.get('PlayResY', 288))
        if not math.isfinite(play_res_y) or play_res_y <= 0:
            raise ValueError('PlayResY')
    except (TypeError, ValueError) as exc:
        raise StudyError('Resolución ASS inválida', 'invalid_subtitle', 422) from exc
    for index, event in enumerate(subs):
        if (event.is_comment or is_ass_drawing(event.text)
                or (fmt in ('ass', 'ssa') and _is_sign_style(event.style))):
            continue
        if event.start < 0 or event.end <= event.start:
            raise StudyError('Intervalo de subtítulo inválido', 'invalid_subtitle', 422)
        visible = event.plaintext.strip()
        if visible:
            row = {'id': f'{track_id}:{index}', 'start': event.start / 1000,
                   'end': event.end / 1000, 'text': visible}
            if fmt in ('ass', 'ssa'):
                style = subs.styles.get(event.style, subs.styles.get('Default'))
                if style:
                    def metric(value):
                        if not math.isfinite(float(value)) or not 0 <= value <= 10000:
                            raise StudyError('Métrica ASS inválida', 'invalid_subtitle', 422)
                        return float(value) * 720 / play_res_y
                    def color(value):
                        return f'#{value.r:02x}{value.g:02x}{value.b:02x}'
                    row['style'] = {'font': style.fontname, 'size': metric(style.fontsize),
                                    'bold': bool(style.bold), 'outline': metric(style.outline),
                                    'shadow': metric(style.shadow), 'color': color(style.primarycolor),
                                    'outline_color': color(style.outlinecolor),
                                    'shadow_color': color(style.backcolor)}
            rows.append(row)
    return sorted(rows, key=lambda row: row['start'])


def _extract(video, track):
    fmt = 'ass' if track['codec'] in ('ass', 'ssa') else 'srt'
    with tempfile.TemporaryDirectory(prefix='animanga-study-') as directory:
        output = Path(directory) / ('selected.' + fmt)
        with reserve_paths('language_study_extract', [video, output]):
            with tempfile.TemporaryFile() as errors:
                try:
                    result = subprocess.run(
                        ['ffmpeg', '-nostdin', '-y', '-v', 'error', '-i', str(video),
                         '-map', f'0:{track["stream_index"]}', '-c:s', fmt,
                         '-fs', str(MAX_SUBTITLE_BYTES + 1), str(output)],
                        stdout=subprocess.DEVNULL, stderr=errors, timeout=60, check=False)
                except subprocess.TimeoutExpired as exc:
                    raise StudyError('Extracción agotó el tiempo límite', 'tool_timeout', 504) from exc
                except OSError as exc:
                    raise StudyError('FFmpeg no disponible', 'tool_failed', 502) from exc
                if result.returncode or not output.is_file():
                    raise StudyError('No se pudo extraer la pista', 'tool_failed', 502)
            return _parse(output, fmt, track['id'])


def _with_episode(operation):
    data = _body()
    try:
        video = _resolve(data)
        with reserve_paths('language_study', [video]):
            if _resolve(data) != video:
                raise StudyError('El episodio cambió durante la solicitud', 'file_unavailable', 409)
            return operation(data, video)
    except StudyError as exc:
        if exc.status >= 500:
            record_error('language_study', exc, op=operation.__name__)
        raise
    except ValueError as exc:
        raise StudyError('Archivo ocupado', 'file_busy', 409) from exc
    except OSError as exc:
        record_error('language_study', exc, op=operation.__name__)
        raise StudyError('Archivo no disponible', 'file_unavailable', 409) from exc


@language_study_bp.post('/tracks')
def tracks():
    return _with_episode(lambda data, video: jsonify(tracks=_inventory(video)[0]))


@language_study_bp.post('/segments')
def segments():
    def selected(data, video):
        if not data.get('track_id'):
            raise StudyError('Se requiere track_id', 'invalid_input', 400)
        inventory, paths = _inventory(video)
        track = next((row for row in inventory if row['id'] == data.get('track_id')), None)
        if track is None:
            raise StudyError('Pista no disponible', 'track_not_found', 404)
        if not track['text_supported']:
            raise StudyError('La pista no es textual', 'non_text_subtitle', 422)
        path = paths.get(track['id'], video)
        with reserve_paths('language_study_track', [video, path]):
            if track['source'] == 'sidecar':
                _validate_sidecar(video, path)
            key = (_fingerprint(video), _fingerprint(path), track['id'], _PARSER_VERSION)
            def load():
                result = (_parse(path, track['codec'], track['id']) if track['source'] == 'sidecar'
                          else _extract(video, track))
                if key[:2] != (_fingerprint(video), _fingerprint(path)):
                    raise StudyError('El archivo cambió durante la extracción', 'file_unavailable', 409)
                return result
            return jsonify(track_id=track['id'], segments=_cached(key, load), truncated=False)
    return _with_episode(selected)

"""Non-destructive, revision-bound timing calibration for native text subtitles."""
import hashlib
import json
import math
from pathlib import Path
from threading import RLock

from flask import Blueprint, jsonify
from api import anime, language_study as study
from api.anime_file_usage import reserve_paths
from api.observability import record_error
from api.runtime import DATA_ROOT, write_json_atomic

ROOT = Path(DATA_ROOT) / 'subtitle_timing'
LOCK = RLock()
timing_bp = Blueprint('subtitle_timing', __name__)
timing_bp.register_error_handler(study.StudyError, study._error)
NEUTRAL = {'delay': 0.0, 'speed': 1.0}


def _path(value):
    return str(value).replace('\\', '/').casefold()


def _identity(video, track, fingerprint=None, source=None):
    fingerprint = fingerprint or study._fingerprint(video)
    if track.get('external'):
        source = source or video.parent / str(track.get('title') or '')
        study._validate_sidecar(video, source)
        if source.suffix.lower() not in study._SIDECAR_FORMATS:
            raise study.StudyError('Formato no compatible', 'non_text_subtitle', 422)
        selector = study._fingerprint(source)
    else:
        index = track.get('index')
        if type(index) is not int or index < 0:
            raise study.StudyError('Pista inválida', 'invalid_input', 400)
        selector = ['embedded', index]
    return hashlib.sha256(json.dumps([fingerprint, selector]).encode()).hexdigest()


def _read(key):
    try:
        data = json.loads((ROOT / (key + '.json')).read_text(encoding='utf8'))
        if not isinstance(data, dict) or not isinstance(data.get('anchors'), list):
            raise ValueError('Invalid calibration')
        validate_timing(data['timing'])
        return data
    except FileNotFoundError:
        return {'timing': dict(NEUTRAL), 'anchors': []}


def validate_timing(value):
    if not isinstance(value, dict):
        raise ValueError('Ajuste inválido')
    for name in ('speed', 'delay'):
        if type(value.get(name)) not in (int, float) or not math.isfinite(value[name]):
            raise ValueError('Ajuste inválido')
    if not .1 <= value['speed'] <= 10 or abs(value['delay']) > 300:
        raise ValueError('El ajuste excede el margen permitido. Comprueba las referencias o elige otra versión.')
    return value


def calculate(anchors, segments):
    if not isinstance(anchors, list) or len(anchors) > 2:
        raise ValueError('Elige una o dos referencias')
    points = []
    by_id = {row['id']: row for row in segments}
    for anchor in anchors:
        if not isinstance(anchor, dict) or not isinstance(anchor.get('segment_id'), str):
            raise ValueError('Referencia inválida')
        row = by_id.get(anchor['segment_id'])
        time = anchor.get('video_time')
        if row is None or type(time) not in (int, float) or not math.isfinite(time) or not 0 <= time <= 604800:
            raise ValueError('La referencia no pertenece a esta pista o tiene un tiempo inválido')
        points.append((row['start'], time))
    if not points:
        return dict(NEUTRAL)
    speed = 1.0
    if len(points) == 2:
        delta = points[1][0] - points[0][0]
        if delta < 10 or points[1][1] <= points[0][1]:
            raise ValueError('Elige una segunda frase posterior, separada al menos 10 segundos')
        speed = (points[1][1] - points[0][1]) / delta
    return validate_timing({'speed': speed, 'delay': points[0][1] - points[0][0] * speed})


def annotate(video, tracks):
    """No extraction on playback: only inspect timing records for current tracks."""
    video = Path(video)
    fingerprint = study._fingerprint(video)
    for track in tracks:
        try:
            key = _identity(video, track, fingerprint)
            with LOCK:
                saved = _read(key)
            track.update(timing_key=key, timing=saved['timing'])
        except Exception as exc:
            record_error('subtitle', exc, op='timing_read')
            track.update(timing=dict(NEUTRAL), timing_error='No se pudo recuperar el ajuste guardado.')
    return tracks


def _selected(data, video):
    wanted = data.get('track')
    if not isinstance(wanted, dict) or type(wanted.get('external')) is not bool:
        raise study.StudyError('Selecciona una pista del reproductor', 'invalid_input', 400)
    inventory, paths = study._inventory(video)
    if wanted['external']:
        matches = [t for t in inventory if t['source'] == 'sidecar'
                   and _path(anime._video_to_win(str(paths[t['id']]))) == _path(wanted.get('win_path', ''))]
    else:
        matches = [t for t in inventory if t['source'] == 'embedded'
                   and type(wanted.get('index')) is int and t['subtitle_index'] == wanted['index']]
    if len(matches) != 1:
        raise study.StudyError('La pista cambió. Vuelve a abrir el vídeo.', 'track_changed', 409)
    track = matches[0]
    if not track['text_supported']:
        raise study.StudyError('Esta pista es una imagen. Elige subtítulos de texto para calibrar frases.', 'non_text_subtitle', 422)
    source = paths.get(track['id'], video)
    key = _identity(video, wanted, source=source)
    if data.get('key') is not None and data['key'] != key:
        raise study.StudyError('El vídeo o la pista cambiaron. Vuelve a preparar el ajuste.', 'track_changed', 409)
    fingerprints = (study._fingerprint(video), study._fingerprint(source))
    with reserve_paths('subtitle_timing', [source]):
        def load():
            return (study._parse(source, track['codec'], track['id']) if track['source'] == 'sidecar'
                    else study._extract(video, track))
        segments = study._cached((*fingerprints, track['id'], study._PARSER_VERSION), load)
        if fingerprints != (study._fingerprint(video), study._fingerprint(source)):
            raise study.StudyError('La pista cambió durante la extracción', 'track_changed', 409)
    return key, segments


def _request(save=False):
    data = study._body(require_anime=False)
    try:
        video, error = anime.resolve_episode_video(data)
        if error or not video:
            raise study.StudyError('No se pudo resolver el episodio autorizado', 'resolve_failed', error[1] if error else 404)
        video = Path(video).resolve()
        with reserve_paths('subtitle_timing', [video]):
            key, segments = _selected(data, video)
            with LOCK:
                if save:
                    if data.get('key') != key:
                        raise study.StudyError('Vuelve a preparar el ajuste', 'track_changed', 409)
                    try:
                        result = {'timing': calculate(data.get('anchors'), segments),
                                  'anchors': [{'segment_id': a['segment_id'], 'video_time': a['video_time']}
                                              for a in data['anchors']]}
                    except (ValueError, KeyError) as exc:
                        raise study.StudyError(str(exc), 'invalid_input', 400) from exc
                    write_json_atomic(ROOT / (key + '.json'), result, keep_backup=True)
                else:
                    result = _read(key)
            return jsonify(key=key, **result, **({} if save else {'segments': segments}))
    except study.StudyError as exc:
        if exc.status >= 500:
            record_error('subtitle', exc, op='timing_save' if save else 'timing_prepare')
        raise
    except Exception as exc:
        record_error('subtitle', exc, op='timing_save' if save else 'timing_prepare')
        return jsonify(error='No se pudo guardar el ajuste.' if save else 'No se pudo preparar la sincronización.'), 500


@timing_bp.post('/prepare')
def prepare():
    return _request()


@timing_bp.post('/save')
def save():
    return _request(save=True)

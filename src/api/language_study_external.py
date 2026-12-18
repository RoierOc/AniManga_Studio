"""Pistas de estudio externas: identidad autorizada, descarga acotada y sidecar."""
import json
import hashlib
import os
import re
import tempfile
import time
import uuid
from collections import OrderedDict
from concurrent.futures import Future
from pathlib import Path
from threading import RLock
from urllib.parse import urljoin, urlsplit

import requests
from flask import Blueprint, jsonify

from api import anime, language_study as study, subtitle
from api.anime_file_usage import reserve_paths
from api.config_store import get_secret
from api.observability import record_error

language_study_external_bp = Blueprint('language_study_external', __name__)
language_study_external_bp.register_error_handler(study.StudyError, study._error)
SEARCH_TTL = 600
_cache = OrderedDict()
_inflight = {}
_lock = RLock()
_LANG = {'en': 'en', 'eng': 'en', 'ja': 'ja', 'jpn': 'ja'}
_HOSTS = {'jimaku': {'jimaku.cc'}, 'opensubtitles': {'opensubtitles.com', 'opensubtitles.org'}}


def _identity(data, video):
    return (str(video), data['anime_id'], data['episode'], data.get('episode_key', ''))


def _search(data, video):
    language = data.get('language')
    if language not in ('en', 'ja'):
        raise study.StudyError('Elige inglés o japonés', 'invalid_input', 400)
    key = (*_identity(data, video), language)
    with _lock:
        if data.get('refresh') is True:
            _cache.pop(key, None)
        for old in list(_cache):
            if time.monotonic() - _cache[old]['created'] >= SEARCH_TTL:
                del _cache[old]
        if key in _cache:
            _cache.move_to_end(key)
            return _public(_cache[key])
        future = _inflight.get(key)
        owner = future is None
        if owner:
            if len(_inflight) >= 16:
                raise study.StudyError('Hay demasiadas búsquedas en curso', 'file_busy', 409)
            future = _inflight[key] = Future()
    if not owner:
        return _public(future.result())
    try:
        row = anime._lib_read()[data['anime_id']]
        titles = subtitle._get_anime_titles(data['anime_id'])[:3] or [row.get('title', '')]
        results, sources = [], []
        for source, secret in [('opensubtitles', 'OPENSUBTITLES_API_KEY'), ('jimaku', 'JIMAKU_API_KEY')]:
            if not get_secret(secret):
                sources.append({'source': source, 'status': 'unconfigured'})
                continue
            report = []
            try:
                found = (subtitle._ext_search_opensubtitles(titles, data['episode'], languages=language, report=report)
                         if source == 'opensubtitles' else subtitle._ext_search_jimaku(
                             str(row.get('al_id') or data['anime_id']), titles, data['episode'], language=language, report=report))
                found = [item for item in found[:50] if _LANG.get(str(item.get('language', '')).lower()) == language]
                status = 'error' if any(r.get('status') == 'error' for r in report) else ('ok' if found else 'empty')
            except Exception as exc:
                record_error('language_study', exc, op='external_search', source=source)
                found, status = [], 'error'
            sources.append({'source': source, 'status': status, **({'error': 'La fuente no pudo completar la búsqueda.'} if status == 'error' else {})})
            for item in found:
                results.append({**item, 'id': uuid.uuid4().hex, 'language': language})
        entry = {'created': time.monotonic(), 'results': results, 'sources': sources}
        with _lock:
            _cache[key] = entry
            while len(_cache) > 32:
                _cache.popitem(last=False)
            future.set_result(entry)
        return _public(entry)
    except Exception as exc:
        future.set_exception(exc)
        raise
    finally:
        with _lock:
            _inflight.pop(key, None)


def _public(entry):
    return {'results': [{'id': item['id'], 'title': str(item.get('title') or '')[:1024],
                         'source': item['source'], 'language': item['language']} for item in entry['results']],
            'sources': entry['sources']}


def _trusted(url, source):
    parsed = urlsplit(url)
    host = (parsed.hostname or '').lower()
    try:
        valid_port = parsed.port in (None, 443)
    except ValueError:
        valid_port = False
    roots = _HOSTS.get(source, set())
    if (parsed.scheme != 'https' or parsed.username or parsed.password or not valid_port
            or not any(host == root or host.endswith('.' + root) for root in roots)):
        raise study.StudyError('URL del proveedor no autorizada', 'forbidden', 403)


def _fetch(url, source, *, payload=None, headers=None):
    for _ in range(4):
        _trusted(url, source)
        # Sin proxies del entorno ni redirecciones sin validar.
        with requests.Session() as client:
            client.trust_env = False
            with client.request('POST' if payload is not None else 'GET', url, json=payload,
                                headers=headers, stream=True, timeout=(5, 20), allow_redirects=False) as response:
                if response.is_redirect:
                    url = urljoin(url, response.headers.get('Location', ''))
                    payload, headers = None, None
                    continue
                response.raise_for_status()
                raw = bytearray()
                deadline = time.monotonic() + 30
                for chunk in response.iter_content(64 * 1024):
                    raw.extend(chunk)
                    if len(raw) > study.MAX_SUBTITLE_BYTES:
                        raise study.StudyError('Subtítulo supera 10 MiB', 'limit_exceeded', 413)
                    if time.monotonic() > deadline:
                        raise study.StudyError('Descarga agotó el tiempo límite', 'tool_timeout', 504)
                return bytes(raw), url
    raise study.StudyError('Demasiadas redirecciones', 'download_failed', 502)


def _download_bytes(item):
    source = item['source']
    url = item.get('url', '')
    if source == 'opensubtitles':
        token = subtitle._opensubtitles_login()
        headers = {'Api-Key': get_secret('OPENSUBTITLES_API_KEY'), 'User-Agent': 'MangaUpscaler v1.0'}
        if token:
            headers['Authorization'] = 'Bearer ' + token
        raw, _ = _fetch('https://api.opensubtitles.com/api/v1/download', source,
                        payload={'file_id': int(item['file_id'])}, headers=headers)
        url = json.loads(raw).get('link', '')
    raw, final = _fetch(url, source)
    suffix = Path(urlsplit(final).path).suffix.lower().lstrip('.')
    if suffix not in ('ass', 'ssa', 'vtt', 'srt'):
        suffix = 'ass' if b'[Events]' in raw and b'[Script Info]' in raw else ('vtt' if raw.lstrip().startswith(b'WEBVTT') else 'srt')
    # OpenSubtitles puede usar un enlace sin extensión; su formato de descarga es SRT.
    return raw, suffix


def _download(data, video):
    result_id = data.get('result_id')
    with _lock:
        item = next((item for key, entry in _cache.items()
                     if key[:4] == _identity(data, video) and time.monotonic() - entry['created'] < SEARCH_TTL
                     for item in entry['results'] if item['id'] == result_id), None)
    if item is None:
        raise study.StudyError('Resultado expirado; vuelve a buscar', 'result_not_found', 404)
    locator = hashlib.sha256(json.dumps([item['source'], item.get('file_id'), item.get('url')], sort_keys=True).encode()).hexdigest()[:24]
    dest = video.with_name(f'{video.stem}.study.{item["language"]}.{locator}.srt')
    try:
        raw, fmt = _download_bytes(item)
        if len(raw) > study.MAX_SUBTITLE_BYTES:
            raise study.StudyError('Subtítulo supera 10 MiB', 'limit_exceeded', 413)
        dest = dest.with_suffix('.' + fmt)
        study._validate_sidecar(video, dest)
        with reserve_paths('language_study_download', [dest], exclusive=True):
            handle, name = tempfile.mkstemp(prefix=video.stem + '.study.', suffix='.tmp', dir=video.parent)
            temp = Path(name)
            try:
                with os.fdopen(handle, 'wb') as output:
                    output.write(raw)
                rows = study._parse(temp, {'srt': 'subrip', 'vtt': 'webvtt'}.get(fmt, fmt), result_id)
                if not rows:
                    raise study.StudyError('La pista no contiene diálogo', 'invalid_subtitle', 422)
                text = ''.join(row['text'] for row in rows)
                kana = len(re.findall(r'[\u3040-\u30ff]', text))
                if (item['language'] == 'ja' and not kana) or (item['language'] == 'en' and kana > len(text) / 4):
                    raise study.StudyError('El contenido no coincide con el idioma anunciado', 'language_mismatch', 422)
                if dest.is_symlink():
                    raise study.StudyError('Destino no autorizado', 'forbidden', 403)
                os.replace(temp, dest)
            finally:
                temp.unlink(missing_ok=True)
        track = next(t for t in study._inventory(video)[0] if t['title'] == dest.name)
        return {'track': track, 'win_path': anime._video_to_win(str(dest))}
    except study.StudyError:
        raise
    except Exception as exc:
        record_error('language_study', exc, op='external_download', source=item['source'])
        raise study.StudyError('No se pudo descargar la pista; comprueba la fuente y su cuota', 'download_failed', 502) from exc


@language_study_external_bp.post('/search')
def search():
    return study._with_episode(lambda data, video: jsonify(_search(data, video)))


@language_study_external_bp.post('/download')
def download():
    return study._with_episode(lambda data, video: jsonify(_download(data, video)))

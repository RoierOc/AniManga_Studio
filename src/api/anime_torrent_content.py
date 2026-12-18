"""Read-only Nyaa inventories. Never register a torrent with the download client."""
import hashlib
import re
import threading
import time
from pathlib import PurePosixPath

from flask import Blueprint, jsonify, request
from requests import RequestException

from api.runtime import cache_get, cache_set

torrent_content_bp = Blueprint('anime_torrent_content', __name__)
_MAX_BYTES = 4 * 1024 * 1024
_TTL = 30 * 86400
_LOCKS = [threading.Lock() for _ in range(16)]
_NETWORK = threading.BoundedSemaphore(2)
_AUXILIARY = re.compile(
    r'(?:^|[\W_])(?:samples?|extras?|fonts?|subtitles?|ncop|nced|openings?|endings?|op|ed)(?:[\W_]|\d|$)', re.I)


def _decode(raw):
    """Bounded bencode, retaining the original info bytes for SHA-1 verification."""
    pos, nodes, info_raw = 0, 0, None

    def read(depth=0):
        nonlocal pos, nodes, info_raw
        nodes += 1
        if depth > 24 or nodes > 100000 or pos >= len(raw):
            raise ValueError('Metadatos demasiado complejos o incompletos')
        tag = raw[pos:pos + 1]
        if tag == b'i':
            end = raw.find(b'e', pos + 1)
            value = raw[pos + 1:end]
            if end < 0 or not re.fullmatch(rb'0|-?[1-9]\d{0,19}', value):
                raise ValueError('Entero bencode no válido')
            pos = end + 1
            return int(value)
        if tag in (b'l', b'd'):
            pos += 1
            value = [] if tag == b'l' else {}
            previous = None
            while pos < len(raw) and raw[pos:pos + 1] != b'e':
                key = read(depth + 1)
                if tag == b'l':
                    value.append(key)
                else:
                    if not isinstance(key, bytes) or (previous is not None and key <= previous):
                        raise ValueError('Diccionario bencode no válido')
                    previous = key
                    start = pos
                    value[key] = read(depth + 1)
                    if depth == 0 and key == b'info':
                        info_raw = raw[start:pos]
            if pos >= len(raw):
                raise ValueError('Metadatos incompletos')
            pos += 1
            return value
        colon = raw.find(b':', pos, pos + 10)
        length = raw[pos:colon]
        if colon < 0 or not re.fullmatch(rb'0|[1-9]\d{0,7}', length):
            raise ValueError('Cadena bencode no válida')
        end = colon + 1 + int(length)
        if end > len(raw):
            raise ValueError('Cadena bencode incompleta')
        value, pos = raw[colon + 1:end], end
        return value

    result = read()
    if pos != len(raw) or not isinstance(result, dict) or not isinstance(result.get(b'info'), dict):
        raise ValueError('No es un torrent válido')
    return result[b'info'], info_raw


def read_torrent(raw, expected_hash):
    from api import anime
    from api.anime_batch import _season_episode

    if not raw or len(raw) > _MAX_BYTES:
        raise ValueError('Tamaño de metadatos no válido')
    info, original = _decode(raw)
    if hashlib.sha1(original).hexdigest() != expected_hash:
        raise ValueError('El contenido no corresponde al hash solicitado')
    files = info.get(b'files')
    if files is None:
        files = [{b'path': [info.get(b'name')], b'length': info.get(b'length')}]
    if not isinstance(files, list) or not 1 <= len(files) <= 10000:
        raise ValueError('Inventario no válido')
    videos, regular, identities = 0, [], set()
    for file in files:
        if not isinstance(file, dict) or type(file.get(b'length')) is not int or file[b'length'] < 0:
            raise ValueError('Archivo no válido')
        parts = file.get(b'path')
        if not isinstance(parts, list) or not parts or any(not isinstance(p, bytes) for p in parts):
            raise ValueError('Ruta no válida')
        parts = [p.decode('utf-8') for p in parts]
        if any(not p or p in ('.', '..') or re.search(r'[/\\:\x00]', p) for p in parts):
            raise ValueError('Ruta no segura')
        path = PurePosixPath(*parts)
        if path.suffix.lower() not in anime._VIDEO_EXTS:
            continue
        videos += 1
        if _AUXILIARY.search(str(path.with_suffix(''))):
            continue
        regular.append(path)
        season, episode, _ = _season_episode(str(path))
        if episode is not None:
            identities.add((season, episode))
    kind = 'unknown'
    if len(regular) == 1:
        kind = 'episode'
    elif len(regular) > 1:
        kind = 'batch' if len(identities) == len(regular) else 'package'
    return {'kind': kind, 'file_count': len(files), 'video_count': videos,
            'episode_count': len(identities),
            'episode': next(iter(identities))[1] if kind == 'episode' and identities else None}


def inspect_content(torrent_id, info_hash):
    from api import anime

    with _LOCKS[int(info_hash[:2], 16) % len(_LOCKS)]:
        cached = cache_get('torrent_content_v1', info_hash, _TTL)
        if cached is not None:
            return cached
        with _NETWORK:
            response = anime._nyaa_http.get(f'https://nyaa.si/download/{torrent_id}.torrent',
                                            timeout=(3, 8), stream=True, allow_redirects=False)
            try:
                response.raise_for_status()
                if response.status_code != 200:
                    raise ValueError('La fuente no devolvió el archivo torrent')
                raw = bytearray()
                deadline = time.monotonic() + 12
                for chunk in response.iter_content(8192):
                    if time.monotonic() > deadline:
                        raise ValueError('La lectura de metadatos tardó demasiado')
                    raw.extend(chunk)
                    if len(raw) > _MAX_BYTES:
                        raise ValueError('Metadatos demasiado grandes')
                result = read_torrent(bytes(raw), info_hash)
            finally:
                response.close()
        cache_set('torrent_content_v1', info_hash, result, ttl=_TTL, max_entries=1000)
        return result


@torrent_content_bp.route('/torrents/inspect/<int:torrent_id>')
def inspect_torrent(torrent_id):
    from api.observability import record_error

    info_hash = (request.args.get('hash') or '').lower()
    if not 0 < torrent_id < 10**12 or not re.fullmatch(r'[0-9a-f]{40}', info_hash):
        return jsonify(error='Identificador de torrent no válido'), 400
    try:
        return jsonify(inspect_content(torrent_id, info_hash))
    except (ValueError, RequestException) as exc:
        record_error('anime', exc, op='torrent_content', torrent_id=torrent_id)
        return jsonify(error='No se pudo comprobar el contenido del torrent', content_status='unavailable'), 502

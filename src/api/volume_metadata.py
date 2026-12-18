"""MangaUpdates release evidence, kept separate from an editorial volume index."""
import re
import threading
import time
import uuid
from concurrent.futures import Future

from flask import Blueprint, jsonify, request

from api.metasource.sources import base
from api.runtime import cache_get, cache_set

volume_metadata_bp = Blueprint('volume_metadata', __name__)
_BASE = 'https://api.mangaupdates.com/v1'
_TTL = 6 * 3600
_inflight = {}
_lock = threading.Lock()
_NUMBER = re.compile(r'\d+(?:\.\d+)?\Z')


class MetadataUnavailable(Exception):
    pass


def _key(value):
    text = str(value if value is not None else '').strip()
    if len(text) > 32 or not _NUMBER.fullmatch(text):
        return None
    whole, _, fraction = text.partition('.')
    fraction = fraction.rstrip('0')
    return str(int(whole)) + (f'.{fraction}' if fraction else '')


def _chapters(value):
    text = str(value if value is not None else '').strip()
    if _NUMBER.fullmatch(text):
        return [_key(text)]
    match = re.fullmatch(r'(\d+)\s*[-–]\s*(\d+)', text)
    if match:
        lo, hi = map(int, match.groups())
        if 0 <= hi - lo <= 1000:
            return [str(n) for n in range(lo, hi + 1)]
    return []


def parse_releases(rows):
    volumes, owners = {}, {}
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get('record'), dict):
            raise MetadataUnavailable('El historial de publicaciones tiene un formato no válido')
        record = row.get('record') or {}
        volume = _key(record.get('volume'))
        chapters = _chapters(record.get('chapter'))
        if volume is None or not chapters:
            continue
        volumes.setdefault(volume, set()).update(chapters)
        for chapter in chapters:
            owners.setdefault(chapter, set()).add(volume)
    return [{
        'volume': volume, 'label': f'Tomo {volume}',
        'chapters': sorted(chapters, key=float), 'count': len(chapters),
        'coveragePartial': True, 'source': 'mangaupdates',
        'conflict': any(len(owners[ch]) > 1 for ch in chapters),
    } for volume, chapters in sorted(volumes.items(), key=lambda item: float(item[0]))]


def _canon(text):
    return ''.join(c for c in text.casefold() if c.isalnum())


def _resolve(title, md_id):
    names = [title]
    if md_id:
        data = base.get_json(f'https://api.mangadex.org/manga/{md_id}', 'volume_identity')
        if not isinstance(data, dict):
            raise MetadataUnavailable('No se pudo verificar la identidad de la obra')
        attrs = (data.get('data') or {}).get('attributes') or {}
        names += list((attrs.get('title') or {}).values())
        names += [v for alt in attrs.get('altTitles') or [] for v in alt.values()]
        mu = str((attrs.get('links') or {}).get('mu') or '')
        # Los IDs numéricos antiguos no son los IDs actuales: nunca reinterpretarlos como tales.
        if re.fullmatch(r'[a-z0-9]{1,16}', mu) and not mu.isdigit():
            return str(int(mu, 36))
    names = list(dict.fromkeys(n for n in names if n))
    exact = {_canon(n) for n in names}
    for name in names[:4]:
        data = base.post_json(f'{_BASE}/series/search', 'volume_series', json={'search': name, 'perpage': 10}, timeout=8)
        if not isinstance(data, dict) or not isinstance(data.get('results'), list):
            raise MetadataUnavailable('No se pudo consultar MangaUpdates')
        matches = {str(r['record']['series_id']) for r in data.get('results') or []
                   if r.get('record', {}).get('series_id') and _canon(r['record'].get('title') or '') in exact}
        if len(matches) == 1:
            return matches.pop()
        if len(matches) > 1:
            return None
    return None


def _fetch(title, md_id, page_size, max_pages):
    sid = _resolve(title, md_id)
    source = {'name': 'MangaUpdates', 'series_id': sid, 'status': 'unmatched', 'truncated': False}
    if sid is None:
        return {'volumes': [], 'source': source}
    rows, total = [], 0
    deadline = time.monotonic() + 25
    for page in range(1, max_pages + 1):
        data = base.post_json(f'{_BASE}/releases/search', 'volume_releases', json={
            'search': sid, 'search_type': 'series', 'page': page, 'perpage': page_size,
            'orderby': 'vol', 'asc': 'desc', 'include_metadata': False,
        }, timeout=8)
        if not isinstance(data, dict) or not isinstance(data.get('results'), list):
            raise MetadataUnavailable('No se pudo consultar el historial de publicaciones')
        batch = data['results']
        try:
            total = int(data.get('total_hits') or 0)
        except (TypeError, ValueError) as exc:
            raise MetadataUnavailable('El recuento de publicaciones no es válido') from exc
        rows.extend(batch)
        if len(rows) >= total or not batch or time.monotonic() >= deadline:
            break
    volumes = parse_releases(rows)
    source.update(status=('ok' if volumes else 'no_associations') if rows else 'empty', truncated=len(rows) < total,
                  url=f'{_BASE}/series/{sid}')
    return {'volumes': volumes, 'source': source}


def lookup(title, md_id='', *, page_size=100, max_pages=8):
    key = f'v2:{md_id}:{title.casefold()}:{page_size}:{max_pages}'
    with _lock:
        hit = cache_get('volume_metadata', key, _TTL)
        if hit is not None:
            return hit
        future = _inflight.get(key)
        owner = future is None
        if owner:
            future = _inflight[key] = Future()
    if not owner:
        return future.result()
    try:
        result = _fetch(title, md_id, page_size, max_pages)
        cache_set('volume_metadata', key, result, ttl=_TTL, max_entries=200)
        future.set_result(result)
        return result
    except Exception as exc:
        future.set_exception(exc)
        raise
    finally:
        with _lock:
            _inflight.pop(key, None)


@volume_metadata_bp.get('/volume_metadata')
def volume_metadata():
    title = (request.args.get('title') or '').strip()
    md_id = (request.args.get('md_id') or '').strip()
    if not title or len(title) > 300:
        return jsonify(error='Título no válido'), 400
    if md_id:
        try:
            md_id = str(uuid.UUID(md_id))
        except ValueError:
            return jsonify(error='Identificador de MangaDex no válido'), 400
    try:
        return jsonify(lookup(title, md_id))
    except MetadataUnavailable as exc:
        return jsonify(error=str(exc), source={'status': 'error'}), 502

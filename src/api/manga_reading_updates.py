"""Inicio: capítulos disponibles sin leer en obras avanzadas o seguidas al día."""
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path

from flask import Blueprint, jsonify

from api.metasource.sources import base
from api.observability import record_error
from api.runtime import (cache_get, cache_set, get_library_mode, manga_dir,
                         normalize_chapter, read_json_safe, set_request_library_mode,
                         write_json_atomic)

reading_updates_bp = Blueprint('manga_reading_updates', __name__)
_lock = threading.Lock()
_TTL = 600
_LANGS = ('en', 'es', 'es-la')


class CatalogueUnavailable(Exception):
    pass


def chapter_keys(values):
    result = set()
    for value in values:
        try:
            number = Decimal(str(value))
            if number.is_finite() and number >= 0:
                result.add(normalize_chapter(value))
        except (InvalidOperation, ValueError):
            continue
    return sorted(result, key=Decimal)


def reading_status(available, marks, previous):
    chapters = chapter_keys(available)
    read = set(chapter_keys(ch for ch, marked in marks.items() if marked)).intersection(chapters)
    latest = chapters[-1] if chapters else None
    # Conservar «estaba al día» aunque lleguen varios capítulos antes de la siguiente visita.
    anchor = previous.get('anchor')
    if anchor not in read:
        anchor = None
    if previous.get('latest') in read:
        anchor = previous['latest']
    if latest in read:
        anchor = latest
    frontier = max(read, key=Decimal) if read else None
    count = sum(Decimal(ch) <= Decimal(frontier) for ch in chapters) if frontier is not None else 0
    return {'latest': latest, 'anchor': anchor,
            'eligible': bool(chapters) and (count * 10 > len(chapters) * 7 or anchor is not None),
            'unread': [ch for ch in chapters if frontier is not None and Decimal(ch) > Decimal(frontier)]}


def catalogue(uuid):
    key = uuid
    langs = _LANGS
    cached = cache_get('reading_updates_catalogue', key, _TTL)
    if cached is not None:
        return cached
    chapters, offset = [], 0
    while True:
        data = base.get_json(f'https://api.mangadex.org/manga/{uuid}/feed', 'reading_updates', params={
            'limit': 500, 'offset': offset, 'translatedLanguage[]': list(langs),
            'contentRating[]': ['safe', 'suggestive', 'erotica', 'pornographic'],
            'includeFuturePublishAt': 0, 'includeUnavailable': 0, 'order[chapter]': 'asc',
        }, timeout=10)
        if not isinstance(data, dict) or not isinstance(data.get('data'), list):
            raise CatalogueUnavailable('No se pudo consultar el catálogo de MangaDex')
        rows = data['data']
        if not rows and offset < data.get('total', 0):
            raise CatalogueUnavailable('El catálogo de capítulos llegó incompleto')
        now = datetime.now(timezone.utc)
        for row in rows:
            attrs = row.get('attributes') or {}
            if attrs.get('translatedLanguage') not in langs or attrs.get('isUnavailable'):
                continue
            dates = [attrs.get(key) for key in ('publishAt', 'readableAt') if attrs.get(key)]
            try:
                stamps = [datetime.fromisoformat(date.replace('Z', '+00:00')) for date in dates]
                if any((stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)) > now for stamp in stamps):
                    continue
            except (ValueError, TypeError) as exc:
                raise CatalogueUnavailable('Fecha de publicación no válida') from exc
            if attrs.get('chapter') is not None:
                chapters.append(attrs['chapter'])
        offset += len(rows)
        if offset >= data.get('total', 0) or not rows:
            break
        if offset >= 10000:
            raise CatalogueUnavailable('Catálogo demasiado grande para comprobar su cobertura completa')
    result = chapter_keys(chapters)
    cache_set('reading_updates_catalogue', key, result, ttl=_TTL)
    return result


def _candidates(progress):
    from api.roots import series_titles
    from api.mangadex import load_local_library
    entries = {name: {'title': name} for name in series_titles()}
    for item in load_local_library():
        title = item.get('title') or item.get('name')
        if title:
            entries[title] = {**entries.get(title, {}), **item, 'title': title}
    return [entry for title, entry in entries.items()
            if not (progress.get(title) or {}).get('deleted_ts')
            and any((progress.get(title) or {}).get('read', {}).values())]


def _check(entry, progress, previous, mode):
    set_request_library_mode(mode)
    try:
        title = entry['title']
        uuid, available = _identity_catalogue(entry)
        if uuid is None:
            return title, None
        old = previous.get(title) or {}
        old_uuid = str(old.get('uuid') or '')
        # Conservar el seguimiento previo solo si la antigua edición era de esta misma obra.
        if old_uuid != uuid and old_uuid.split('@@', 1)[0] != f'__mangadex__:{uuid}':
            old = {}
        status = reading_status(available, progress[title].get('read') or {}, old)
        return title, {'manga_id': uuid, 'title': title, 'cover': entry.get('cover') or '',
                       'available_chapters': available, 'follow_anchor': status['anchor'],
                       'latest_available': status['latest'],
                       'read_chapters': chapter_keys(ch for ch, marked in progress[title].get('read', {}).items() if marked),
                       'new_chapters': status['unread'], 'new_count': len(status['unread']),
                       'eligible': status['eligible']}
    finally:
        set_request_library_mode(None)


def _identity_catalogue(entry):
    from api.manga_identity import resolve_identity, _net_reset, _net_failed
    _net_reset()
    identity = resolve_identity(entry['title'], al_id=entry.get('al_id'), uuid_hint=entry.get('id') or '')
    if not identity:
        if _net_failed():
            raise CatalogueUnavailable('No se pudo verificar la identidad de la obra')
        return None, []
    uuid = identity['md_uuid']
    return uuid, catalogue(uuid)


@reading_updates_bp.get('/home')
def home_updates():
    from api.reader import _progress_read
    mode = get_library_mode()
    path = Path(manga_dir()) / '.reading_updates.json'
    # Serializa la instantánea y su escritura; las consultas de distintas obras van en paralelo.
    with _lock:
        progress = _progress_read()
        entries = _candidates(progress)
        previous = read_json_safe(path, {}, component='reading_updates')
        if not isinstance(previous, dict):
            previous = {}
        original = dict(previous)
        result, errors = [], 0
        with ThreadPoolExecutor(max_workers=3) as pool:
            jobs = [(entry, pool.submit(_check, entry, progress, previous, mode)) for entry in entries]
            for entry, job in jobs:
                try:
                    title, item = job.result()
                    if item is None:
                        continue
                    previous[title] = {'uuid': item['manga_id'], 'latest': item['latest_available'], 'anchor': item['follow_anchor']}
                    result.append(item)
                except Exception as exc:
                    errors += 1
                    record_error('reading_updates', exc, op='check')
        # No se guardan filas de obras retiradas o que ya no tienen lecturas.
        titles = {entry['title'] for entry in entries}
        updated = {title: value for title, value in previous.items() if title in titles}
        if updated != original:
            write_json_atomic(path, updated, indent=2, keep_backup=True)
    return jsonify({'items': result, 'errors': errors})

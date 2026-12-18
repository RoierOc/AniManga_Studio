"""File-use reservations shared by playback, jobs and anime relocation."""
from contextlib import contextmanager
from functools import wraps
import inspect
import os
from pathlib import Path
from threading import RLock
import uuid

from api.anime_storage import mutate_document, read_document

_lock = RLock()
_entries: dict[str, dict] = {}


def _usage_path(path: Path) -> Path:
    resolved = Path(path).resolve()
    raw = str(resolved)
    if os.name == 'nt' or (raw.startswith('/mnt/') and len(raw) > 7
                           and raw[5].isalpha() and raw[6] == '/'):
        # Windows names compare without case; a case-sensitive DrvFS folder may be
        # conservatively blocked, never incorrectly allowed during a move.
        return Path(raw.casefold())
    return resolved


def _overlap(a: Path, b: Path) -> bool:
    return a == b or a.is_relative_to(b) or b.is_relative_to(a)


def load_native_usage(journal: Path) -> None:
    journal = Path(journal).resolve()
    with _lock:
        for token, row in read_document(journal).items():
            if (not isinstance(row, dict) or row.get('owner') != 'native'
                    or not isinstance(row.get('paths'), list) or not row['paths']
                    or not all(isinstance(path, str) and Path(path).is_absolute()
                               for path in row['paths'])):
                raise ValueError('El registro de reproducción nativa no es válido')
            _entries.setdefault(token, {'owner': 'native', 'paths': [_usage_path(Path(p)) for p in row['paths']],
                                        'exclusive': False, 'journal': journal})


def native_usage_tokens(journal: Path) -> list[str]:
    journal = Path(journal).resolve()
    load_native_usage(journal)
    with _lock:
        return [token for token, entry in _entries.items() if entry.get('journal') == journal]


def release_native_token(token: str, journal: Path) -> bool:
    load_native_usage(journal)
    with _lock:
        entry = _entries.get(token)
        if not entry or entry['owner'] != 'native':
            return False
        release_usage(token)
        return True


def acquire_usage(owner: str, paths: list[Path], *, exclusive: bool = False,
                  journal: Path | None = None) -> str:
    paths = list(dict.fromkeys(_usage_path(Path(path)) for path in paths))
    if not paths:
        raise ValueError('La reserva necesita al menos una ruta')
    with _lock:
        if journal is not None:
            if owner != 'native' or exclusive:
                raise ValueError('Solo las sesiones nativas usan reservas persistentes')
            journal = Path(journal).resolve()
            load_native_usage(journal)
        for entry in _entries.values():
            if (exclusive or entry['exclusive']) and any(
                    _overlap(a, b) for a in paths for b in entry['paths']):
                raise ValueError(f'Archivos ocupados por {entry["owner"]}; finaliza esa operación')
        token = uuid.uuid4().hex
        if journal is not None:
            mutate_document(journal, lambda data: data.update({token: {
                'owner': owner, 'paths': [str(path) for path in paths],
            }}))
        _entries[token] = {'owner': owner, 'paths': paths, 'exclusive': exclusive, 'journal': journal}
        return token


def release_usage(token: str) -> None:
    with _lock:
        entry = _entries.get(token)
        if entry and entry.get('journal') is not None:
            # Persist first: a failed write must leave the reservation blocking moves.
            mutate_document(entry['journal'], lambda data: data.pop(token, None))
        _entries.pop(token, None)


def run_using_token(function, token: str, *args, **kwargs):
    try:
        return function(*args, **kwargs)
    finally:
        release_usage(token)


@contextmanager
def reserve_paths(owner: str, paths: list[Path], exclusive: bool = False):
    token = acquire_usage(owner, paths, exclusive=exclusive)
    try:
        yield token
    finally:
        release_usage(token)


def native_usage_journal() -> Path:
    from api.anime_storage import capture_storage_context
    return capture_storage_context()['library_path'].parent / '_anime_moves' / '_native_usage.json'


def uses_video(parameter: str):
    """Protect a synchronous reader/worker for its full lifetime, not just resolve."""
    def decorate(function):
        signature = inspect.signature(function)
        @wraps(function)
        def guarded(*args, **kwargs):
            video = signature.bind(*args, **kwargs).arguments[parameter]
            with reserve_paths(function.__name__, [Path(video)]):
                return function(*args, **kwargs)
        return guarded
    return decorate


def install_anime_usage_guards(app) -> None:
    from flask import g, jsonify, request

    @app.before_request
    def guard_mutation():
        endpoint = request.endpoint or ''
        if request.method not in ('POST', 'PUT', 'PATCH', 'DELETE'):
            return
        if not endpoint.startswith(('anime.', 'anime_batch.', 'anime_upscale.', 'subtitle.', 'backup.', 'stream.')):
            return
        if endpoint.endswith(('anime_native_progress', 'subtitle_cancel', 'cancel')):
            return
        from api import anime
        body = request.get_json(silent=True) or {}
        if not isinstance(body, dict):
            return
        anime_id = str((request.view_args or {}).get('anime_id') or body.get('anime_id') or '')
        paths = []
        for key in ('path', 'folder', 'local_path'):
            raw = body.get(key)
            if isinstance(raw, str) and raw.strip():
                paths.append(Path(anime._norm_scan_root(raw)))
        lib = anime._lib_read()
        hashes = set(str(body.get('hash') or body.get('info_hash') or '').lower().split('|')) - {''}
        for aid, row in lib.items():
            matched = (aid == anime_id or endpoint.startswith('backup.')
                       or str(row.get('al_id') or '') == str(body.get('anilist_id') or body.get('al_id') or '-')
                       or any(ep.get('info_hash', '').lower() in hashes
                              for ep in row.get('episodes', {}).values()))
            if matched:
                paths.extend(Path(p) for p in anime._carpetas_de(row))
        if paths:
            try:
                g.anime_usage_token = acquire_usage(endpoint, paths)
            except ValueError as error:
                return jsonify(error=str(error)), 409

    @app.teardown_request
    def release_request_usage(error):
        token = getattr(g, 'anime_usage_token', None)
        if token:
            release_usage(token)

"""Coordinated anime JSON writes; stale callers cannot replace newer fields."""
from copy import deepcopy
import json
import os
from pathlib import Path
from threading import RLock
from typing import Any, Callable

from api.runtime import write_json_atomic

_locks_guard = RLock()
_locks: dict[str, RLock] = {}
_missing = object()


def _document_lock(path: Path) -> RLock:
    key = os.path.normcase(str(path.resolve()))
    with _locks_guard:
        # ponytail: per-document locks stay for the process lifetime; the app has few roots.
        return _locks.setdefault(key, RLock())


def read_document(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {}
    if not isinstance(data, dict):
        raise ValueError('El documento de anime no es un objeto JSON')
    return data


def mutate_document(path: Path, change: Callable[[dict], Any], *, sync_dir: bool = False) -> Any:
    path = Path(path).resolve()
    with _document_lock(path):
        data = read_document(path)
        result = change(data)
        write_json_atomic(path, data, indent=2, keep_backup=True, sync_dir=sync_dir)
        return result


def capture_storage_context() -> dict:
    # Import lazily: anime's legacy helpers use this module themselves.
    from api.anime import _lib_path, _scanpaths_path
    from api.runtime import get_library_mode
    return {'mode': get_library_mode(), 'library_path': _lib_path().resolve(),
            'scanpaths_path': _scanpaths_path().resolve()}


class DocumentSnapshot(dict):
    """A normal dict plus its read-time path and baseline, not serialized to JSON."""
    def __init__(self, path: Path, data: dict, *, writable: bool = True):
        super().__init__(data)
        self.path = Path(path).resolve()
        self.baseline = deepcopy(data)
        self.writable = writable


def read_snapshot(path: Path) -> DocumentSnapshot:
    path = Path(path).resolve()
    with _document_lock(path):
        return DocumentSnapshot(path, read_document(path))


def _apply_changes(current: dict, before: dict, after: dict, prefix: tuple = ()):
    for key in before.keys() | after.keys():
        old, new = before.get(key, _missing), after.get(key, _missing)
        if old == new:
            continue
        actual = current.get(key, _missing)
        if isinstance(old, dict) and isinstance(new, dict) and isinstance(actual, dict):
            _apply_changes(actual, old, new, prefix + (key,))
        elif actual == old or actual == new:
            if new is _missing:
                current.pop(key, None)
            else:
                current[key] = deepcopy(new)
        else:
            raise ValueError('La biblioteca cambió durante la operación; vuelve a intentarlo '
                             f'({" / ".join(map(str, prefix + (key,)))})')


def write_snapshot(data: DocumentSnapshot) -> None:
    if not isinstance(data, DocumentSnapshot) or not data.writable:
        raise ValueError('No se puede guardar una biblioteca sin una lectura válida previa')
    mutate_document(data.path, lambda current: _apply_changes(current, data.baseline, data))
    # Keep the caller's objects alive (backfill retains references to its entries).
    data.baseline = deepcopy(dict(data))

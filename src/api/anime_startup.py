"""Índice privado de presentación. Nunca se usa para abrir, mover o borrar vídeos."""
import hashlib
import json
import os
from pathlib import Path

from api.observability import record_error
from api.runtime import write_json_atomic


def folder_stamp(root: Path):
    """Una marca por directorio, también para temporadas anidadas en un batch."""
    stamps = {}
    pending = [root]
    while pending:
        folder = pending.pop()
        stamps[str(folder)] = folder.stat().st_mtime_ns
        with os.scandir(folder) as entries:
            pending.extend(Path(e.path) for e in entries if e.is_dir(follow_symlinks=False))
    return stamps


class StartupIndex:
    def __init__(self, library_path, library):
        self.path = library_path.parent / '.cache' / 'anime-startup-v1.json'
        self.key = hashlib.sha256(json.dumps(library, ensure_ascii=False).encode()).hexdigest()
        self.folders = {}
        self.rows = None
        try:
            data = json.loads(self.path.read_bytes())
            if isinstance(data.get('folders'), dict):
                self.folders = data['folders']
            if data.get('key') == self.key and isinstance(data.get('rows'), list):
                self.rows = data['rows']
        except FileNotFoundError:
            pass
        except (OSError, ValueError, AttributeError) as exc:
            record_error('anime', exc, op='startup_read')

    def save(self, rows, folders):
        try:
            write_json_atomic(self.path, dict(key=self.key, rows=rows, folders=folders), durable=False)
        except (OSError, ValueError, TypeError) as exc:
            record_error('anime', exc, op='startup_write')

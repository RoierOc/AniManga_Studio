"""Validate the whole import before extracting or installing any chapter."""
import re
import json
import shutil
import tempfile
import threading
from datetime import datetime
from pathlib import Path
from api.roots import series_titles, titulo_en_disco
from api.runtime import write_json_atomic
from api.import_impact import chapter_number, occupied_prefixes

_lock = threading.Lock()


def commit_files(specs, importer):
    with _lock:
        return _commit_files(specs, importer)


def _commit_files(specs, importer):
    if not isinstance(specs, list) or not specs:
        return {'error': 'Selecciona archivos para importar'}, 400
    plans, claimed = [], set()
    existing = series_titles()
    for spec in specs:
        if not isinstance(spec, dict):
            return {'error': 'Archivo inválido'}, 400
        arc = importer._staged_arc(spec.get('token', ''))
        if arc is None:
            return {'error': 'Un archivo expiró; vuelve a seleccionarlo'}, 404
        title = str(spec.get('title') or '').strip()
        if not title or title.startswith('.') or title.endswith('.') or any(c in title for c in ('/', '\\', '\0')):
            return {'error': 'Título inválido'}, 400
        title = titulo_en_disco(title)
        entries = importer._list_entries(arc)
        chapters = spec.get('chapters')
        if not isinstance(chapters, list) or not chapters:
            return {'error': 'No hay capítulos que importar'}, 400
        occupied = occupied_prefixes(existing.get(title, []))
        segments, used_pages = [], set()
        for segment in chapters:
            try:
                chapter = chapter_number(segment['chapter'], importer)
                start, count = int(segment['start']), int(segment['count'])
            except (KeyError, TypeError, ValueError):
                return {'error': 'Revisa los cortes de capítulos'}, 400
            if not re.fullmatch(r'\d+(?:\.\d+)?', chapter) or count <= 0 or start < 0 or start + count > len(entries):
                return {'error': 'Revisa los números y páginas de los capítulos'}, 400
            pages = set(range(start, start + count))
            if pages & used_pages:
                return {'error': 'Los cortes de un archivo se solapan'}, 400
            used_pages |= pages
            prefix = importer._chapter_file_prefix(chapter)
            if (title, prefix) in claimed or prefix in occupied:
                return {'error': f'{title}: el capítulo {chapter} ya existe o se repite entre archivos. No se ha importado nada.'}, 409
            claimed.add((title, prefix))
            segments.append((chapter, prefix, start, count))
        plans.append((spec, arc, title, entries, segments))

    installed, previous_meta, created_folders = [], {}, []
    with tempfile.TemporaryDirectory(prefix='animanga-import-') as temp:
        prepared = []
        # Extraction errors must happen before any library file is written.
        for spec, arc, title, entries, segments in plans:
            folder = importer.series_dir(title)
            for chapter, prefix, start, count in segments:
                for page, idx in enumerate(range(start, start + count), 1):
                    entry = entries[idx]
                    staged = Path(temp) / str(len(prepared))
                    staged.write_bytes(importer._extract(arc, entry))
                    prepared.append((staged, folder / f'{prefix}_{page:03d}{Path(entry).suffix.lower() or ".jpg"}'))
        try:
            for folder in {dest.parent for _, dest in prepared}:
                if not folder.exists():
                    folder.mkdir(parents=True, exist_ok=True)
                    created_folders.append(folder)
            for staged, dest in prepared:
                with dest.open('xb') as output:
                    installed.append(dest)
                    with staged.open('rb') as source:
                        shutil.copyfileobj(source, output)
            for spec, _, title, _, _ in plans:
                folder = importer.series_dir(title)
                meta_path = folder / '.source_meta.json'
                if meta_path in previous_meta:
                    continue
                previous_meta[meta_path] = meta_path.read_bytes() if meta_path.exists() else None
                supplied = spec.get('source_meta')
                meta = {**(supplied if isinstance(supplied, dict) else {}), **importer._read_meta(folder)}
                meta.update(imported=True, title=title)
                if title not in existing and folder in created_folders:
                    meta.setdefault('imported_at', datetime.now().isoformat())
                write_json_atomic(meta_path, meta)
        except Exception:
            for path in reversed(installed):
                path.unlink(missing_ok=True)
            for path, raw in previous_meta.items():
                if raw is None:
                    path.unlink(missing_ok=True)
                else:
                    write_json_atomic(path, json.loads(raw))
            for folder in created_folders:
                try:
                    folder.rmdir()
                except OSError:
                    pass
            raise
    # Optional cover must never replace the existing artwork or fail the import.
    for spec, arc, title, entries, _ in plans:
        folder = importer.series_dir(title)
        idx = spec.get('cover')
        if type(idx) is int and 0 <= idx < len(entries) and not any((folder / f'cover{ext}').exists() for ext in ('.jpg', '.png', '.webp')):
            try:
                raw = importer._extract(arc, entries[idx])
                with (folder / f'cover{Path(entries[idx]).suffix.lower()}').open('xb') as output:
                    output.write(raw)
            except Exception:
                pass
        shutil.rmtree(arc.parent, ignore_errors=True)
    importer.mark_changed()
    chapters = [segment[0] for _, _, _, _, segments in plans for segment in segments]
    return {'status': 'ok', 'title': plans[0][2], 'chapters': chapters, 'chapter_count': len(chapters)}, 200

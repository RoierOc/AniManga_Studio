"""Versioned subtitle review; only server-created IDs can select filesystem content."""
import hashlib
import json
import re
import shutil
import threading
import time
from pathlib import Path
from flask import Blueprint, jsonify, request
from api.runtime import DATA_ROOT, write_json_atomic
from api.observability import record_error

review_bp = Blueprint('subtitle_review', __name__)
ROOT = Path(DATA_ROOT) / 'subtitle_reviews'
LOCK = threading.RLock()
EXTENSIONS = {'.ass', '.ssa', '.srt', '.vtt'}


def _directory(job):
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', job):
        raise ValueError('Identificador no válido')
    return ROOT / job


def _digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _current(video):
    prefix = video.stem + '.spa.'
    return sorted(p for p in video.parent.iterdir() if p.name.startswith(prefix) and p.suffix.lower() in EXTENSIONS and p.is_file())


def _signature(video):
    return {p.name: _digest(p) for p in _current(video)}


def preserve(job, video, source, candidate, provider):
    """Save source/candidate and managed predecessors before publishing anything."""
    video, source, candidate = map(Path, (video, source, candidate))
    with LOCK:
        directory = _directory(job)
        directory.mkdir(parents=True, exist_ok=False)
        source_name = 'source' + source.suffix
        shutil.copyfile(source, directory / source_name)
        versions = []
        for index, path in enumerate([candidate, *_current(video)]):
            name = f'version_{index}{path.suffix}'
            shutil.copyfile(path, directory / name)
            versions.append({'id': str(index), 'file': name, 'digest': _digest(directory / name),
                             'label': provider['label'] if index == 0 else f'Anterior · {path.suffix[1:].upper()}'})
        stat = video.stat()
        meta = {'video': str(video), 'video_size': stat.st_size, 'video_mtime': stat.st_mtime_ns,
                'source': source_name, 'versions': versions, 'active': None, 'created_at': time.time(),
                'expected': _signature(video)}
        write_json_atomic(directory / 'review.json', meta)
        return len(versions) > 1


def mark_published(job):
    directory = _directory(job)
    with LOCK:
        meta = json.loads((directory / 'review.json').read_text())
        meta.update(active='0', expected=_signature(Path(meta['video'])))
        write_json_atomic(directory / 'review.json', meta)


def _rows(path):
    from api.subtitle import _parse_ass, _parse_srt, is_ass_drawing
    text = path.read_text(encoding='utf-8-sig', errors='replace')
    if path.suffix in ('.ass', '.ssa'):
        _, events = _parse_ass(text)
        records = [(e['prefix'].split(',')[1:3], e['text']) for e in events if not e['passthrough'] and not is_ass_drawing(e['text'])]
    else:
        records = [(b['timestamp'].split('-->'), b['text']) for b in _parse_srt(text)]
    return [{'start': times[0].strip(), 'end': times[1].strip(),
             'text': re.sub(r'\{[^}]*\}|<[^>]+>', '', text).replace(r'\N', '\n')}
            for times, text in records]


@review_bp.get('/review/<job>')
def review(job):
    try:
        directory = _directory(job)
        meta = json.loads((directory / 'review.json').read_text())
        return jsonify(source=_rows(directory / meta['source']), active=meta['active'],
                       versions=[{'id': v['id'], 'label': v['label'], 'rows': _rows(directory / v['file'])} for v in meta['versions']])
    except (ValueError, FileNotFoundError) as exc:
        if isinstance(exc, json.JSONDecodeError):
            record_error('subtitle', exc, op='review_read')
            return jsonify(error='No se pudo leer la revisión'), 500
        return jsonify(error='No hay revisión guardada para este trabajo'), 404
    except Exception as exc:
        record_error('subtitle', exc, op='review_read')
        return jsonify(error='No se pudo cargar la revisión'), 500


@review_bp.post('/review/<job>/activate')
def activate(job):
    from api.subtitle import _save_sub_external
    from api.anime_file_usage import acquire_usage, release_usage
    token = None
    try:
        with LOCK:
            directory = _directory(job)
            meta = json.loads((directory / 'review.json').read_text())
            version = next((v for v in meta['versions'] if v['id'] == (request.get_json(silent=True) or {}).get('version')), None)
            if version is None:
                return jsonify(error='Versión no válida'), 400
            video = Path(meta['video'])
            stat = video.stat()
            if (stat.st_size, stat.st_mtime_ns) != (meta['video_size'], meta['video_mtime']):
                return jsonify(error='El vídeo cambió desde esta revisión. Vuelve a preparar los subtítulos.'), 409
            token = acquire_usage('revisión de subtítulos', [video])
            if _signature(video) != meta['expected']:
                return jsonify(error='Los subtítulos cambiaron desde esta revisión. No se ha sustituido nada.'), 409
            path = directory / version['file']
            if _digest(path) != version['digest']:
                raise RuntimeError('La versión guardada no supera la comprobación de integridad')
            _save_sub_external(str(video), str(path))
            meta.update(active=version['id'], expected=_signature(video))
            write_json_atomic(directory / 'review.json', meta)
            from api.subtitle import _tasks
            from api.subtitle_batch import _batches, _save_batches
            if job in _tasks:
                _tasks[job]['review_pending'] = version['id'] != '0'
            for batch in _batches.values():
                for item in batch.get('items', []):
                    if item.get('review_id') == job:
                        item['review_pending'] = version['id'] != '0'
            _save_batches()
            return jsonify(ok=True, active=version['id'])
    except FileNotFoundError:
        return jsonify(error='La revisión o el vídeo ya no están disponibles'), 404
    except Exception as exc:
        record_error('subtitle', exc, op='review_activate')
        return jsonify(error='No se pudo activar la versión. Comprueba que el vídeo no esté en uso.'), 409
    finally:
        if token:
            release_usage(token)

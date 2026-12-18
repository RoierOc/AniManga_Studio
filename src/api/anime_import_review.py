"""Read-only import reports and matching rules shared with torrent batches."""
import hashlib
import json
import os
import re
from pathlib import Path
from flask import Blueprint, jsonify, request

anime_import_review_bp = Blueprint('anime_import_review', __name__)


def episode_slot(item):
    number, season = item.get('episode'), item.get('season')
    if type(number) is not int or number <= 0:
        return None
    if item.get('ep_type') == 'special':
        return f'sp{season or 0:02d}e{number:03d}'
    return f's{season:02d}e{number:03d}' if season is not None else str(number)


def validate_matches(files, selected, edits):
    if not isinstance(edits, dict) or not selected:
        raise ValueError('Selecciona al menos un archivo y revisa las asociaciones')
    ids = {row['id'] for row in files}
    if not selected <= ids or not set(edits) <= {str(value) for value in ids}:
        raise ValueError('La selección contiene archivos que no pertenecen a esta fuente')
    result, seen = [], set()
    for row in files:
        item = dict(row)
        change = edits.get(str(row['id']), {})
        if not isinstance(change, dict):
            raise ValueError('Asociación no válida')
        for key in ('episode', 'season', 'ep_type'):
            if key in change:
                item[key] = change[key]
        if row['id'] in selected and row['is_video']:
            number, season, kind = item.get('episode'), item.get('season'), item.get('ep_type', 'episode')
            if type(number) is not int or not 1 <= number <= 9999:
                raise ValueError('Hay vídeos sin un número de episodio válido')
            if season is not None and (type(season) is not int or not 1 <= season <= 99):
                raise ValueError('La temporada debe estar entre 1 y 99, o vacía')
            if kind not in ('episode', 'special'):
                raise ValueError('Tipo de episodio no válido')
            identity = (kind, season, number)
            if identity in seen:
                raise ValueError('Hay asociaciones duplicadas: corrige el número o excluye el archivo')
            seen.add(identity)
        result.append(item)
    return result


def inspect_folder(raw, overrides=None):
    from api import anime
    from api.anime_batch import _season_episode
    folder = Path(anime._norm_scan_root(raw)).resolve()
    if not folder.is_dir():
        raise ValueError('La carpeta no está disponible')
    pending, files, signature = [folder], [], []
    while pending:
        with os.scandir(pending.pop()) as entries:
            for entry in entries:
                if entry.is_symlink():
                    raise ValueError('La carpeta contiene enlaces; elige una ubicación sin enlaces')
                if entry.is_dir(follow_symlinks=False):
                    pending.append(Path(entry.path))
                elif entry.is_file(follow_symlinks=False):
                    path = Path(entry.path)
                    relative = path.relative_to(folder).as_posix()
                    stat = entry.stat(follow_symlinks=False)
                    signature.append((relative, stat.st_size, stat.st_mtime_ns))
                    video = path.suffix.lower() in anime._VIDEO_EXTS and not anime._es_a4k(path)
                    season, episode, kind = _season_episode(relative) if video else (None, None, 'file')
                    if video and re.search(r'(?i)(?:^|[\W_])(?:ova|oad|special|sp|ncop|nced|opening|ending)(?:[\W_]|\d|$)', path.stem):
                        kind = 'special'
                    manual = (overrides or {}).get(str(path), (overrides or {}).get(path.name))
                    if isinstance(manual, dict):
                        episode, season, kind = manual['num'], manual.get('season'), manual['ep_type']
                    elif manual in ('episode', 'special'):
                        kind = manual
                    files.append({'id': relative, 'name': relative, 'relative_path': relative,
                                  'size': stat.st_size, 'is_video': video, 'season': season,
                                  'episode': episode, 'ep_type': kind, 'selected': video and episode is not None and manual != 'hidden'})
    files.sort(key=lambda row: row['name'].casefold())
    fingerprint = hashlib.sha256(json.dumps(sorted(signature)).encode()).hexdigest()
    return {'folder': str(folder), 'files': files, 'fingerprint': fingerprint}


def reviewed_overrides(folder, review):
    if not isinstance(review, dict):
        raise ValueError('Revisión no válida')
    report = inspect_folder(folder)
    if review.get('fingerprint') != report['fingerprint']:
        raise ValueError('La carpeta cambió; vuelve a revisar los archivos')
    selected_raw = review.get('selected_file_ids')
    if not isinstance(selected_raw, list) or any(not isinstance(value, str) for value in selected_raw):
        raise ValueError('Selección de archivos no válida')
    selected = set(selected_raw)
    files = validate_matches(report['files'], selected, review.get('matches', {}))
    return {str(Path(report['folder']) / row['relative_path']):
            ({'num': row['episode'], 'season': row['season'], 'ep_type': row['ep_type']}
             if row['id'] in selected else 'hidden') for row in files if row['is_video']}


def apply_local_matches(entry, overrides):
    """Reassociate exact files, carrying viewing state rather than reassigning it by number."""
    episodes = entry.setdefault('episodes', {})
    assignments = {path: episode_slot({'episode': match['num'], 'season': match.get('season'), 'ep_type': match['ep_type']})
                   for path, match in overrides.items() if isinstance(match, dict)}
    # Older local imports store progress by number, without an episode record.
    # Recover its owner from the existing scanner before changing that identity.
    if any(entry.get(field) for field in ('watched', 'positions', 'durations')):
        from api import anime
        scanned = anime._escanear_carpetas(entry)
        for row in scanned:
            path, source = row['path'], str(row['num'])
            if row.get('reviewed') or path not in overrides or source in episodes:
                continue
            if not any(source in entry.get(field, {}) for field in ('watched', 'positions', 'durations')):
                continue
            if sum(str(other['num']) == source for other in scanned) > 1:
                raise ValueError('El progreso anterior corresponde a varios archivos; revisa esa asociación antes de cambiarla')
            episodes[source] = {'local_path': path, 'from_import_review': True}
    changed = {slot for slot, row in episodes.items()
               if row.get('from_import_review') and row.get('local_path') in overrides
               and assignments.get(row['local_path']) != slot}
    changed.update(slot for path, slot in assignments.items()
                   if episodes.get(slot, {}).get('local_path') != path)
    for path, slot in assignments.items():
        old = episodes.get(slot, {})
        if old and (not old.get('from_import_review') or old.get('local_path') not in assignments):
            raise ValueError('Ese episodio ya está asociado a otro archivo; revisa la selección')
    moves = {key: assignments[row['local_path']] for key, row in episodes.items()
             if row.get('from_import_review') and row.get('local_path') in assignments
             and key != assignments[row['local_path']]}
    for field in ('watched', 'positions', 'durations'):
        values = entry.get(field, {})
        transferred = {new: values[old] for old, new in moves.items() if old in values}
        for old in moves:
            values.pop(old, None)
        values.update(transferred)
    for old in list(episodes):
        row = episodes[old]
        if old in moves or (row.get('from_import_review') and overrides.get(row.get('local_path')) == 'hidden'):
            if old not in moves:
                for field in ('watched', 'positions', 'durations'):
                    entry.get(field, {}).pop(old, None)
            episodes.pop(old)
    for path, slot in assignments.items():
        match = overrides[path]
        episodes[slot] = {'local_path': path, 'episode': match['num'], 'season': match.get('season'),
                          'ep_type': match['ep_type'], 'from_import_review': True}
    entry.setdefault('episode_overrides', {}).update(overrides)
    return changed


@anime_import_review_bp.route('/scan/review', methods=['POST'])
def review_folder():
    body = request.get_json(silent=True) or {}
    raw = body.get('folder')
    if not isinstance(raw, str) or not raw.strip():
        return jsonify(error='Selecciona una carpeta'), 400
    try:
        from api import anime
        library = anime._lib_read()
        al_id = body.get('anilist_id')
        entry = library.get(anime._lib_key(library, al_id=al_id), {}) if al_id else {}
        return jsonify(inspect_folder(raw, entry.get('episode_overrides', {})))
    except (ValueError, OSError) as error:
        return jsonify(error=str(error)), 400

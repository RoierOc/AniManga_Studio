"""Correct library associations without touching media or torrent priorities."""
from copy import deepcopy
import hashlib
import json
import re
from flask import Blueprint, jsonify, request
from api import anime
from api.anime_import_review import episode_slot, validate_matches

anime_numbering_bp = Blueprint('anime_numbering', __name__)


def _unify_files(files, entry):
    """A local correction and a batch index may refer to the same exact file."""
    local_paths = {row['_record']['local_path'] for row in files if row['_record'].get('local_path')}
    groups = {}
    for row in files:
        record = row['_record']
        path = record.get('local_path')
        relative = record.get('relative_path')
        if not path and relative:
            candidates = {path for path in local_paths if path.replace('\\', '/').endswith('/' + relative.replace('\\', '/'))}
            if len(candidates) == 1:
                path = candidates.pop()
        groups.setdefault(path or row['id'], []).append(row)
    result = []
    for rows in groups.values():
        source_ids = {(row['_record'].get('info_hash'), row['_record'].get('file_index')) for row in rows if row['_record'].get('info_hash')}
        if len(source_ids) > 1:
            raise ValueError('El mismo archivo pertenece a varias asociaciones de torrent; revisa esa fuente antes de corregir')
        winner = next((row for row in rows if row['_record'].get('from_import_review')), rows[0])
        combined = {}
        for row in rows:
            combined.update(row['_record'])
        combined.update(winner['_record'])
        merged = {**winner, '_record': combined, '_aliases': list(dict.fromkeys(row['_state'] for row in rows))}
        previous = next((row for row in rows if row['episode'] != winner['episode'] or row['season'] != winner['season']), None)
        if previous:
            merged['preview_from'] = {key: previous[key] for key in ('episode', 'season', 'ep_type')}
        result.append(merged)
    return result


def _season_suggestion(files, total):
    regular = [row for row in files if row['ep_type'] == 'episode']
    numbers = sorted(row['episode'] for row in regular)
    if (type(total) is int and total > 0 and len(numbers) == total and numbers[0] > total
            and numbers == list(range(numbers[0], numbers[0] + total))
            and len({row['season'] for row in regular}) == 1):
        return {'first': numbers[0], 'last': numbers[-1], 'start': 1, 'clear_season': True,
                'file_ids': [row['id'] for row in regular]}
    return None


def _report(entry):
    files, paths = [], set()
    # This is an explicit maintenance action, not library polling: bypass SWR.
    for folder in anime._carpetas_de(entry):
        anime.invalidar_escaneo(anime._norm_scan_root(folder))
    scanned = anime._escanear_carpetas(entry)
    for slot, record in entry.get('episodes', {}).items():
        if slot == '0' or not (record.get('local_path') or record.get('info_hash')):
            continue
        match = re.fullmatch(r's(p?)(\d+)e(\d+)', slot, re.I)
        number = record.get('episode') or (int(match[3]) if match else anime._episode_number(slot))
        if not number:
            continue
        season = record.get('season', int(match[2]) or None if match else None)
        kind = record.get('ep_type', 'special' if match and match[1] else 'episode')
        path = record.get('local_path')
        candidates = [row for row in scanned if path and path in (row['path'], row.get('original_path'))]
        if not path and not record.get('relative_path') and record.get('file_index') is None:
            title_number = anime._parse_episode(record.get('title', ''))
            candidates = [row for row in scanned if row['num'] == title_number
                          and row.get('ep_type', 'episode') == kind]
        if len(candidates) == 1:
            local = candidates[0]
            path = local['path']
            record = {**record, 'local_path': path, 'original_path': local.get('original_path') or path,
                      'size': local.get('size', 0)}
        if path:
            paths.add(path)
            paths.add(record.get('original_path') or path)
        files.append({'id': f'record:{slot}', 'name': record.get('relative_path') or path or record.get('title') or f'Episodio {number}',
                      'episode': number, 'season': season, 'ep_type': kind, 'is_video': True, 'selected': True,
                      'size': record.get('size', 0), 'current_label': slot, '_slot': slot, '_state': slot, '_record': record})
    for row in scanned:
        path = row['path']
        original = row.get('original_path') or path
        if path in paths or original in paths:
            continue
        paths.add(path)
        season = row.get('season')
        kind = row.get('ep_type', 'episode')
        slot = episode_slot({'episode': row['num'], 'season': season, 'ep_type': kind}) if row.get('reviewed') else str(row['num'])
        files.append({'id': f'local:{path}', 'name': path, 'episode': row['num'], 'season': season,
                      'ep_type': kind, 'is_video': True, 'selected': True, 'size': row.get('size', 0),
                      'current_label': slot, '_slot': slot, '_state': slot,
                      '_record': {'local_path': path, 'original_path': original, 'from_import_review': True}})
    files = _unify_files(files, entry)
    files.sort(key=lambda row: (row['season'] or 0, row['ep_type'] != 'episode', row['episode'], row['name']))
    signature = {'episodes': entry.get('episodes', {}), 'overrides': entry.get('episode_overrides', {}), 'files': files}
    fingerprint = hashlib.sha256(json.dumps(signature, sort_keys=True).encode()).hexdigest()
    return files, fingerprint


@anime_numbering_bp.route('/library/<anime_id>/numbering', methods=['GET', 'POST'])
def numbering(anime_id):
    lib = anime._lib_read()
    if anime_id not in lib:
        return jsonify(error='La serie ya no está en la biblioteca'), 404
    try:
        files, fingerprint = _report(lib[anime_id])
        if request.method == 'GET':
            return jsonify(files=[{key: value for key, value in row.items() if not key.startswith('_')} for row in files], fingerprint=fingerprint,
                           reconciliation_count=sum(len(row['_aliases']) > 1 for row in files),
                           suggestion=_season_suggestion(files, lib[anime_id].get('total_episodes')))
        body = request.get_json(silent=True) or {}
        if body.get('fingerprint') != fingerprint:
            return jsonify(error='La biblioteca cambió; vuelve a cargar la revisión'), 409
        updated = validate_matches(files, {row['id'] for row in files}, body.get('matches', {}))
        entry = deepcopy(lib[anime_id])
        targets = {row['id']: episode_slot(row) for row in updated}
        if len({row['_state'] for row in files}) != len(files):
            raise ValueError('Varios archivos comparten la asociación anterior; revisa primero los duplicados de la carpeta')
        old_slots = {slot for row in files for slot in row['_aliases']}
        episodes = entry.setdefault('episodes', {})
        if any(slot in episodes and slot not in old_slots for slot in targets.values()):
            raise ValueError('La nueva numeración coincide con otra asociación de la biblioteca')
        moves = {slot: targets[row['id']] for row in files for slot in row['_aliases'] if slot != targets[row['id']]}
        if str(entry.get('last_ep', '')) in moves:
            entry['last_ep'] = moves[str(entry['last_ep'])]
        for field in ('watched', 'positions', 'durations'):
            if any(target in entry.get(field, {}) and target not in old_slots for target in moves.values()):
                raise ValueError('Ese número tiene progreso guardado de otro episodio; elige una numeración que no lo sobrescriba')
        for field in ('watched', 'positions', 'durations'):
            values = entry.get(field, {})
            transferred = {}
            for row in files:
                present = [values[slot] for slot in row['_aliases'] if slot in values]
                if present:
                    transferred[targets[row['id']]] = values.get(row['_state'], any(present) if field == 'watched' else max(present))
            for slot in set(moves) | set(moves.values()):
                values.pop(slot, None)
            values.update(transferred)
        for slot in old_slots:
            episodes.pop(slot, None)
        for row in updated:
            record = deepcopy(row['_record'])
            record.update(episode=row['episode'], season=row['season'], ep_type=row['ep_type'])
            episodes[targets[row['id']]] = record
            if record.get('local_path'):
                record['from_import_review'] = True
                entry.setdefault('episode_overrides', {})[record.get('original_path') or record['local_path']] = {
                    'num': row['episode'], 'season': row['season'], 'ep_type': row['ep_type']}
            if record.get('from_batch_selection') and record.get('file_index') is not None:
                saved = entry.get('batch_files', {}).get(record.get('info_hash'), {}).get('files', {})
                if str(record['file_index']) in saved:
                    saved[str(record['file_index'])].update(episode=row['episode'], season=row['season'], ep_type=row['ep_type'])
        lib[anime_id] = entry
        anime._lib_write(lib)
        for slot in set(moves) | set(moves.values()):
            anime._borrar_thumbs(anime_id, slot)
        for folder in anime._carpetas_de(entry):
            anime.invalidar_escaneo(folder)
        return jsonify(ok=True)
    except ValueError as error:
        return jsonify(error=str(error)), 400
    except OSError as error:
        anime.record_error('anime', error, op='numbering', anime_id=anime_id)
        return jsonify(error='No se pudo leer la carpeta; comprueba que el disco esté disponible'), 503

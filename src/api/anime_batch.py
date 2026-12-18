"""Granular qBittorrent file selection for anime batch torrents.

The legacy anime routes keep their episode=0 behaviour for old library records.  New
batch selections are stored by qBittorrent file index so multi-season torrents cannot
collapse S01E01 and S02E01 into the same episode slot.
"""
from __future__ import annotations

import posixpath
import re
import time
import threading
from functools import wraps
from pathlib import Path

from flask import Blueprint, jsonify, request

from api import anime

anime_batch_bp = Blueprint('anime_batch', __name__)

_HASH_RE = re.compile(r'^[0-9a-f]{40}$', re.I)
_VIDEO_EXTS = {'.mkv', '.mp4', '.avi', '.mov', '.wmv', '.m4v', '.webm', '.flv', '.ts', '.m2ts'}
_batch_lock = threading.RLock()
_cancelled_preparations = {}
_PREPARATION_RE = re.compile(r'^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$')


def _serialized_batch(fn):
    @wraps(fn)
    def run(*args, **kwargs):
        with _batch_lock:
            return fn(*args, **kwargs)
    return run


def _preparation(data):
    if not isinstance(data, dict):
        raise ValueError('Se esperaba una preparación JSON')
    value = data.get('preparation_id', '')
    if not isinstance(value, str) or (value and not _PREPARATION_RE.fullmatch(value)):
        raise ValueError('preparation_id no válido')
    return value


def _preparation_tag(preparation_id):
    return 'animanga-batch-' + preparation_id


def _tags(info):
    return {value.strip() for value in str(info.get('tags') or '').split(',') if value.strip()}


def _foreign_preparation(info, preparation_id):
    return any(tag.startswith('animanga-batch-') and tag != _preparation_tag(preparation_id)
               for tag in _tags(info))


@anime_batch_bp.route('/capabilities')
def batch_capabilities():
    return jsonify(selector_version=1)


def _stop(info_hash: str) -> None:
    response = anime._q('post', '/torrents/stop', data={'hashes': info_hash})
    if response.status_code in (400, 404):
        response = anime._q('post', '/torrents/pause', data={'hashes': info_hash})
    if response.status_code not in (200, 204):
        raise RuntimeError('No se pudo detener el torrent; no se cambiará la selección')


def _hash(value: str) -> str:
    value = value.strip().lower() if isinstance(value, str) else ''
    return value if _HASH_RE.fullmatch(value) else ''


def _safe_relative(name: str) -> str:
    """Normalize qBittorrent's relative name without accepting an absolute path."""
    raw = str(name or '').replace('\\', '/')
    if not raw or raw.startswith('/') or re.match(r'^[A-Za-z]:/', raw):
        return ''
    normalized = posixpath.normpath(raw)
    if normalized in ('', '.') or normalized == '..' or normalized.startswith('../'):
        return ''
    return normalized


def _season_episode(name: str) -> tuple[int | None, int | None, str]:
    stem = Path(name).stem
    extra_context = f'{Path(name).parent.name}/{stem}'
    special = bool(re.search(r'(?i)(?:^|[\W_])(?:ova|oad|specials?|sp|ncop|nced|opening|ending|nc|op|ed)(?:[\W_]|\d|$)', extra_context))
    fractional = re.search(r'(?:[-–]\s*|\bS\d{1,2}E|^)\d{1,4}[._]\d+(?=\s|\[|\(|$)', stem, re.I)
    kind = 'special' if special or fractional else 'episode'
    match = re.search(r'(?<![A-Za-z0-9])S(\d{1,2})E(\d{1,4})(?:\.\d+)?(?!\d)', stem, re.I)
    if match:
        return int(match.group(1)), None if fractional else int(match.group(2)), kind
    season_context = re.sub(r'\bS\d+\s*(?:\+\s*S\d+)+\b', '', name, flags=re.I)
    season_matches = re.findall(r'\b(?:season|temporada|S)[ _.-]*(\d{1,2})\b', season_context, re.I)
    season = int(season_matches[-1]) if season_matches else None
    # Remove season labels before range detection: Season 02 - 01 is episode 1, not 02–01.
    episode_name = re.sub(r'\b(?:season|temporada|S)[ _.-]*\d{1,2}\b', '', stem, flags=re.I)
    episode = anime._parse_episode(episode_name) if not fractional else -1
    return season, episode if episode > 0 else None, kind


def _content_file(info: dict, relative_path: str) -> Path | None:
    # qBittorrent's `name` is relative to save_path and includes the torrent root
    # folder. `content_path` already points inside that root, so joining against it
    # duplicates the folder on multi-file torrents.
    raw = str(info.get('save_path') or info.get('content_path') or '').strip()
    if not raw or not relative_path:
        return None
    if anime._is_wsl() and re.match(r'^[A-Za-z]:[/\\]', raw):
        raw = anime._win_to_wsl(raw)
    base = Path(raw)
    if base.is_file():
        return base if base.name == Path(relative_path).name else None
    candidate = (base / relative_path).resolve()
    try:
        if base.resolve() not in candidate.parents and candidate != base.resolve():
            return None
    except OSError:
        return None
    return candidate


def _torrent_info(info_hash: str) -> dict | None:
    rows = anime._q('get', '/torrents/info', params={'hashes': info_hash}).json()
    return next((row for row in rows if str(row.get('hash', '')).lower() == info_hash), None)


def _raw_files(info_hash: str) -> tuple[dict | None, list]:
    info = _torrent_info(info_hash)
    if info is None:
        return None, []
    response = anime._q('get', '/torrents/files', params={'hash': info_hash})
    return info, response.json() or []


def _normalize_files(info_hash: str, info: dict, raw_files: list) -> list[dict]:
    result = []
    for raw in raw_files:
        try:
            index = int(raw.get('index'))
        except (TypeError, ValueError):
            continue
        relative_path = _safe_relative(raw.get('name', ''))
        if not relative_path:
            continue
        suffix = Path(relative_path).suffix.lower()
        is_video = suffix in _VIDEO_EXTS
        season, episode, ep_type = _season_episode(relative_path) if is_video else (None, None, 'file')
        local_path = _content_file(info, relative_path)
        declared_size = int(raw.get('size') or 0)
        progress = round(float(raw.get('progress') or 0) * 100, 1)
        already_local = bool(
            local_path and local_path.is_file()
            and progress >= 100
        )
        priority = int(raw.get('priority') or 0)
        # A local file is deliberately not selected by default: it is preserved and
        # qBittorrent's priority is left unchanged until the user confirms the batch.
        selected = bool(is_video and not already_local and priority > 0)
        result.append({
            'id': index,
            'name': relative_path,
            'relative_path': relative_path,
            'size': declared_size,
            'progress': progress,
            'priority': priority,
            'selected': selected,
            'already_local': already_local,
            'is_video': is_video,
            'season': season,
            'episode': episode,
            'source_season': season,
            'source_episode': episode,
            'source_ep_type': ep_type,
            'ep_type': ep_type,
            'group': f'Season {season:02d}' if season is not None else 'Other files',
        })
    # Extras have internal slots per season, independent of which files are selected.
    extras = {}
    for file in sorted(result, key=lambda f: f['id']):
        if file['ep_type'] == 'special':
            season = file['season']
            extras[season] = extras.get(season, 0) + 1
            file['episode'] = file['source_episode'] = extras[season]
    return result


def _files_payload(info_hash: str, info: dict, raw_files: list) -> dict:
    files = _normalize_files(info_hash, info, raw_files)
    groups = []
    seen = set()
    for item in files:
        group = item['group']
        if group not in seen:
            seen.add(group)
            groups.append(group)
    return {
        'hash': info_hash,
        'torrent_name': info.get('name', ''),
        'state': info.get('state', ''),
        'metadata_pending': not bool(files),
        'files': files,
        'groups': groups,
    }


def _match_single_work(files: list[dict], entry: dict) -> None:
    videos = [file for file in files if file['is_video']]
    single = entry.get('format') == 'MOVIE' or entry.get('total_episodes') == 1
    if single and len(videos) == 1 and (videos[0]['episode'] is None or videos[0]['ep_type'] == 'special'):
        videos[0].update(episode=1, source_episode=1, ep_type='episode', source_ep_type='episode')


@anime_batch_bp.route('/add', methods=['POST'])
@_serialized_batch
def batch_add():
    data = request.get_json(silent=True) or {}
    try:
        preparation_id = _preparation(data)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    # A .torrent exposes metadata while stopped; starting a magnet can download the whole batch.
    link = (data.get('torrent_url') or '').strip()
    anime_id = str(data.get('anime_id') or '').strip()
    if not link:
        return jsonify({'error': 'Este batch necesita el enlace .torrent para seleccionar archivos sin descargar'}), 400
    if not re.fullmatch(r'https://(?:nyaa\.si|nyaa\.land)/download/\d+\.torrent', link):
        return jsonify({'error': 'Enlace .torrent de Nyaa no válido'}), 400
    if not _hash(data.get('info_hash', '')):
        return jsonify({'error': 'info_hash required for batch selection'}), 400
    if not anime_id:
        return jsonify({'error': 'anime_id required'}), 400
    if anime_id not in anime._lib_read():
        return jsonify({'error': 'anime not found'}), 404

    info_hash = _hash(data.get('info_hash', ''))
    try:
        existing = _torrent_info(info_hash) if info_hash else None
        if existing and _foreign_preparation(existing, preparation_id):
            return jsonify(error='Este lote tiene otra preparación abierta; ciérrala antes de continuar'), 409
        owned = existing is None or (bool(preparation_id) and _preparation_tag(preparation_id) in _tags(existing))
        if preparation_id and existing and not owned and str(existing.get('state', '')).lower() not in (
                'stoppeddl', 'stoppedup', 'pauseddl', 'pausedup'):
            return jsonify(error='Este torrent ya está activo; administra su selección desde el PC'), 409
        if existing is None:
            title = anime._lib_read()[anime_id].get('title') or ''
            save_dir = anime._anime_save_dir(title)
            # `stopped` is the current WebAPI spelling; keep `paused` as the
            # compatibility alias used by older qBittorrent releases.
            form = {'urls': link, 'stopped': 'true', 'paused': 'true'}
            if preparation_id:
                form['tags'] = _preparation_tag(preparation_id)
            if save_dir:
                form['savepath'] = save_dir
            response = anime._q('post', '/torrents/add', data=form)
            body = response.text.strip()
            accepted = response.status_code in (200, 204) and body in ('', 'Ok.')
            if not accepted and response.status_code == 200:
                try:
                    payload = response.json()
                    accepted = (payload.get('success_count', 0) > 0 or payload.get('pending_count', 0) > 0) and payload.get('failure_count', 0) == 0
                except Exception:
                    accepted = False
            if not accepted:
                return jsonify({'error': body or 'qBittorrent rechazó el torrent'}), 502
        else:
            # Reusing a torrent must still honor the selector's invariant:
            # no file may continue downloading before confirmation.
            _stop(info_hash)

        # URL metadata may take a moment; the UI polls without starting the torrent.
        if info_hash:
            try:
                info = _torrent_info(info_hash)
            except Exception:
                info = None
        else:
            info = None
        return jsonify({
            'ok': True,
            'hash': info_hash,
            **({'preparation_id': preparation_id, 'owned': owned} if preparation_id else {}),
            'metadata_pending': info is None,
            'state': (info or {}).get('state', 'metadata_pending'),
        }), 202 if info is None else 200
    except Exception as exc:
        anime.record_error('anime', exc, op='batch_add')
        return jsonify({'error': str(exc) or 'qBittorrent no responde'}), 502


@anime_batch_bp.route('/files')
def batch_files():
    info_hash = _hash(request.args.get('hash', ''))
    if not info_hash:
        return jsonify({'error': 'valid info_hash required'}), 400
    try:
        info, raw_files = _raw_files(info_hash)
        if info is None:
            # qBittorrent may accept a magnet before registering its torrent
            # record. Treat that window as pending metadata, not a hard failure.
            return jsonify({'hash': info_hash, 'metadata_pending': True,
                            'files': [], 'groups': []}), 202
        if not raw_files:
            payload = _files_payload(info_hash, info, raw_files)
            payload['metadata_pending'] = True
            return jsonify(payload), 202
        payload = _files_payload(info_hash, info, raw_files)
        library = anime._lib_read()
        entry = library.get(request.args.get('anime_id', ''), {}) if request.args.get('anime_id') else {}
        _match_single_work(payload['files'], entry)
        saved = entry.get('batch_files', {}).get(info_hash, {}).get('files', {})
        for file in payload['files']:
            match = saved.get(str(file['id']), {})
            file['assigned'] = bool(match)
            for field in ('episode', 'season', 'ep_type'):
                if field in match:
                    file[field] = match[field]
            owners = [other.get('title') or key for key, other in library.items()
                      if key != request.args.get('anime_id')
                      and str(file['id']) in other.get('batch_files', {}).get(info_hash, {}).get('files', {})]
            file['other_series'] = ', '.join(owners)
        if not payload['files']:
            payload['metadata_pending'] = True
            return jsonify(payload), 202
        return jsonify(payload)
    except Exception as exc:
        anime.record_error('anime', exc, op='batch_files', hash=info_hash)
        return jsonify({'error': str(exc) or 'no se pudieron leer los archivos'}), 502


def _priority(info_hash: str, ids: list[int], value: int):
    if not ids:
        return
    response = anime._q('post', '/torrents/filePrio', data={
        'hash': info_hash,
        'id': '|'.join(str(i) for i in ids),
        'priority': str(value),
    })
    if response.status_code not in (200, 204):
        raise RuntimeError(f'qBittorrent filePrio failed ({response.status_code})')


def _episode_slot(file: dict) -> str | None:
    from api.anime_import_review import episode_slot
    return episode_slot(file)


def _persist_selection(anime_id: str, info_hash: str, info: dict, files: list[dict], selected: set[int]):
    lib = anime._lib_read()
    entry = lib.get(anime_id)
    if entry is None:
        raise LookupError('anime not found')
    now = int(time.time())
    batch = entry.setdefault('batch_files', {}).setdefault(info_hash, {
        'torrent_title': info.get('name', ''), 'files': {}, 'added_on': now,
    })
    batch['torrent_title'] = info.get('name', '') or batch.get('torrent_title', '')
    episodes = entry.setdefault('episodes', {})
    targets = {int(file['id']): _episode_slot(file) for file in files if int(file['id']) in selected and file['is_video']}
    moves = {slot: targets[int(record['file_index'])] for slot, record in episodes.items()
             if record.get('info_hash') == info_hash and record.get('file_index') is not None
             and int(record['file_index']) in targets and targets[int(record['file_index'])] != slot}
    for field in ('watched', 'positions', 'durations'):
        values = entry.get(field, {})
        transferred = {new: values[old] for old, new in moves.items() if old in values}
        for old in moves:
            values.pop(old, None)
        values.update(transferred)
    for old in moves:
        episodes.pop(old, None)
    # Reconfiguring a partial batch must not leave stale download references for
    # files the user explicitly omitted. Completed/local files remain visible.
    by_id = {int(file['id']): file for file in files}
    protected_ids = {
        int(file['id']) for file in files
        if file.get('already_local') or file.get('progress', 0) >= 100
    }
    for old_id in list(batch.get('files', {})):
        if int(old_id) not in selected and int(old_id) not in protected_ids:
            batch['files'].pop(old_id, None)
    for slot, old_record in list(episodes.items()):
        if old_record.get('info_hash') != info_hash or not old_record.get('from_batch_selection'):
            continue
        old_id = old_record.get('file_index')
        if old_id is None or int(old_id) in selected:
            continue
        current = by_id.get(int(old_id))
        if current and (current.get('already_local') or current.get('progress', 0) >= 100):
            continue
        episodes.pop(slot, None)
    for file in files:
        file_id = int(file['id'])
        if file_id not in selected:
            continue
        record = {
            'title': Path(file['relative_path']).stem,
            'info_hash': info_hash,
            'file_index': file_id,
            'relative_path': file['relative_path'],
            'added_on': now,
            'from_batch_selection': True,
            'ep_type': file.get('ep_type', 'episode'),
        }
        if file.get('season') is not None:
            record['season'] = int(file['season'])
        if file.get('episode') is not None:
            record['episode'] = int(file['episode'])
        batch['files'][str(file_id)] = record
        slot = _episode_slot(file)
        if slot:
            episodes[slot] = dict(record)
    # Keep a batch marker for administration, but never pre-fill every AniList slot.
    episodes['0'] = {
        'title': info.get('name', ''), 'info_hash': info_hash, 'added_on': now,
        'from_batch_selection': True,
    }
    anime._lib_write(lib)
    for slot in set(moves) | set(moves.values()):
        anime._borrar_thumbs(anime_id, slot)


@anime_batch_bp.route('/apply', methods=['POST'])
@_serialized_batch
def batch_apply():
    data = request.get_json(silent=True) or {}
    try:
        preparation_id = _preparation(data)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    info_hash = _hash(data.get('hash', ''))
    anime_id = str(data.get('anime_id') or '').strip()
    selected_raw = data.get('selected_file_ids')
    if not info_hash or not anime_id or not isinstance(selected_raw, list):
        return jsonify({'error': 'hash, anime_id and selected_file_ids required'}), 400
    try:
        selected = {int(value) for value in selected_raw}
    except (TypeError, ValueError):
        return jsonify({'error': 'selected_file_ids must contain integers'}), 400
    try:
        info, raw_files = _raw_files(info_hash)
        if info is None:
            return jsonify({'error': 'torrent not found'}), 404
        if _foreign_preparation(info, preparation_id):
            return jsonify(error='Este lote tiene otra preparación abierta; ciérrala antes de continuar'), 409
        files = _normalize_files(info_hash, info, raw_files)
        valid_ids = {int(file['id']) for file in files}
        if not selected <= valid_ids:
            return jsonify({'error': 'selected file id does not belong to this torrent'}), 409
        if not selected:
            return jsonify({'error': 'select at least one file'}), 400
        seasons = {file['season'] for file in files if file['id'] in selected and file['is_video']}
        if len(seasons) > 1:
            return jsonify({'error': 'Selecciona una sola temporada para esta ficha'}), 400
        from api.anime_import_review import validate_matches
        try:
            library = anime._lib_read()
            entry = library.get(anime_id)
            if entry is None:
                return jsonify({'error': 'anime not found'}), 404
            _match_single_work(files, entry)
            files = validate_matches(files, selected, data.get('matches', {}))
            for file in files:
                if file['id'] not in selected or not file['is_video']:
                    continue
                slot = _episode_slot(file)
                old = entry.get('episodes', {}).get(slot, {})
                if old and (old.get('info_hash') != info_hash or old.get('file_index') not in selected):
                    raise ValueError('Ese episodio ya está asociado a otro archivo en la biblioteca')
        except ValueError as error:
            return jsonify({'error': str(error)}), 400
        selected_ids = sorted(selected)
        # Complete/local files are preserved for seeding even when the user
        # leaves them unchecked. Priority 0 is only for files that still need
        # a download and were explicitly omitted.
        protected_ids = {
            int(file['id']) for file in files
            if file.get('already_local') or file.get('progress', 0) >= 100
        }
        other_ids = {int(file_id) for key, other in library.items() if key != anime_id
                     for file_id in other.get('batch_files', {}).get(info_hash, {}).get('files', {})}
        protected_ids.update(other_ids)
        if selected & other_ids:
            return jsonify({'error': 'Esos archivos ya están asociados a otra ficha'}), 409
        omitted_ids = sorted(valid_ids - selected - protected_ids)
        _stop(info_hash)
        stopped_info = _torrent_info(info_hash)
        if not stopped_info or str(stopped_info.get('state', '')).lower() not in ('stoppeddl', 'stoppedup', 'pauseddl', 'pausedup'):
            raise RuntimeError('qBittorrent todavía está deteniendo el torrent; vuelve a confirmar')
        _priority(info_hash, selected_ids, 1)
        _priority(info_hash, omitted_ids, 0)
        _, verified = _raw_files(info_hash)
        priorities = {int(row['index']): int(row.get('priority', 0)) for row in verified}
        if (any(priorities.get(index, 0) == 0 for index in selected_ids)
                or any(priorities.get(index) != 0 for index in omitted_ids)):
            raise RuntimeError('qBittorrent no confirmó los archivos seleccionados; el torrent sigue detenido')
        _persist_selection(anime_id, info_hash, info, files, selected)
        if preparation_id and _preparation_tag(preparation_id) in _tags(info):
            response = anime._q('post', '/torrents/removeTags', data={
                'hashes': info_hash, 'tags': _preparation_tag(preparation_id),
            })
            if response.status_code not in (200, 204):
                raise RuntimeError('La selección está guardada, pero no se pudo cerrar su preparación')
        if data.get('resume', True):
            response = anime._q('post', '/torrents/start', data={'hashes': info_hash})
            if response.status_code in (400, 404):
                response = anime._q('post', '/torrents/resume', data={'hashes': info_hash})
            if response.status_code not in (200, 204):
                raise RuntimeError('La selección está guardada, pero no se pudo iniciar el torrent')
        return jsonify({'ok': True, 'hash': info_hash, 'selected_file_ids': selected_ids,
                        'omitted_file_ids': omitted_ids})
    except LookupError as exc:
        return jsonify({'error': str(exc)}), 404
    except Exception as exc:
        anime.record_error('anime', exc, op='batch_apply', hash=info_hash)
        return jsonify({'error': str(exc) or 'no se pudieron aplicar las prioridades'}), 502


@anime_batch_bp.route('/cancel', methods=['POST'])
@_serialized_batch
def batch_cancel():
    data = request.get_json(silent=True) or {}
    try:
        preparation_id = _preparation(data)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    info_hash = _hash(data.get('hash', ''))
    if not info_hash or not preparation_id:
        return jsonify(error='hash y preparation_id requeridos'), 400
    key = (info_hash, preparation_id)
    result = {'ok': True, 'hash': info_hash, 'preparation_id': preparation_id, 'cleanup_pending': False}
    try:
        # A short tombstone makes retries idempotent without retaining every cancelled batch.
        now = time.monotonic()
        for old, at in list(_cancelled_preparations.items()):
            if now - at > 600:
                _cancelled_preparations.pop(old, None)
        if key in _cancelled_preparations:
            return jsonify(result)
        info = _torrent_info(info_hash)
        if info is None:
            return jsonify({**result, 'cleanup_pending': True}), 202
        # A hash alone is never proof of ownership, including after a late add response.
        if _preparation_tag(preparation_id) not in _tags(info):
            return jsonify(result)
        library = anime._lib_read()
        if any(any(str(record.get('info_hash') or '').lower() == info_hash for record in entry.get('episodes', {}).values())
               or any(str(key).lower() == info_hash for key in entry.get('batch_files', {})) for entry in library.values()):
            return jsonify(error='El lote ya está asociado a la biblioteca; revísalo en PC'), 409
        _stop(info_hash)
        response = anime._q('get', '/torrents/files', params={'hash': info_hash})
        if response.status_code != 200:
            raise RuntimeError('No se pudieron desmarcar los archivos del lote')
        _priority(info_hash, sorted(int(row['index']) for row in response.json() or []), 0)
        response = anime._q('post', '/torrents/delete', data={'hashes': info_hash, 'deleteFiles': 'false'})
        if response.status_code not in (200, 204):
            raise RuntimeError('No se pudo retirar el lote detenido de esta preparación')
        _cancelled_preparations[key] = now
        return jsonify(result)
    except Exception as exc:
        anime.record_error('anime', exc, op='batch_cancel', hash=info_hash)
        return jsonify(error=str(exc) or 'No se pudo limpiar la preparación detenida'), 502

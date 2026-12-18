"""Anime relocation domain: native usage handshake precedes move endpoints."""
import re
import os
import shutil
import uuid
import hashlib
import time
from contextlib import nullcontext
from threading import RLock
from pathlib import Path
from copy import deepcopy

from flask import Blueprint, jsonify, request

from api.anime_file_usage import native_usage_journal, native_usage_tokens, release_native_token
from api.anime_storage import capture_storage_context, read_document, mutate_document

_plans: dict[str, dict] = {}
_plans_lock = RLock()

anime_relocation_bp = Blueprint('anime_relocation', __name__)


def _path(raw: str) -> Path:
    from api.anime import _norm_scan_root
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError('Selecciona una ruta válida')
    return Path(_norm_scan_root(raw)).resolve()


def _overlap(first: Path, second: Path) -> bool:
    from api.anime_file_usage import _usage_path
    a, b = _usage_path(first), _usage_path(second)
    return a == b or a.is_relative_to(b) or b.is_relative_to(a)


def _inventory(folder: Path) -> list[Path]:
    if folder.resolve() != folder or not folder.is_dir():
        raise ValueError('La ubicación no está disponible')
    pending, files = [folder], []
    while pending:
        with os.scandir(pending.pop()) as entries:
            for entry in entries:
                if entry.is_symlink():
                    raise ValueError('La carpeta contiene enlaces; selecciona una ubicación sin enlaces')
                if entry.is_dir(follow_symlinks=False):
                    pending.append(Path(entry.path))
                elif entry.is_file(follow_symlinks=False):
                    files.append(Path(entry.path))
    return sorted(files)


def _signature(path: Path) -> list[int]:
    stat = path.stat(follow_symlinks=False)
    if path.is_symlink():
        raise ValueError('El archivo cambió por un enlace')
    return [stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns]


def _binding(row: dict) -> dict:
    from api.anime import _carpetas_de
    fields = ('info_hash', 'file_index', 'relative_path', 'relative_file', 'subpath', 'local_path', 'filename')
    return {'folders': _carpetas_de(row), 'episodes': {
        key: {field: value[field] for field in fields if field in value}
        for key, value in row.get('episodes', {}).items()
    }}


def _selected_files(folder: Path) -> tuple[list[Path], list[Path]]:
    from api.anime import _VIDEO_EXTS, _SUBTITLE_EXTS
    inventory = _inventory(folder)
    videos = [path for path in inventory if path.suffix.lower() in _VIDEO_EXTS]
    stems = {(path.parent, path.stem.removesuffix('.a4k')) for path in videos}
    selected, excluded = [], []
    for path in inventory:
        related = any(path.parent == parent and path.name.startswith(stem + '.')
                      for parent, stem in stems)
        if path in videos or (related and (path.suffix.lower() in _SUBTITLE_EXTS
                                          or path.name.endswith('.es_injected'))):
            selected.append(path)
        else:
            excluded.append(path)
    return selected, excluded


def list_move_sources(context: dict, anime_id: str) -> list[dict]:
    from api.anime import _carpetas_de, _VIDEO_EXTS, _video_to_win
    row = read_document(Path(context['library_path'])).get(anime_id)
    if not row:
        raise ValueError('La serie no está en esta biblioteca')
    result = []
    for raw in _carpetas_de(row):
        folder = _path(raw)
        if not folder.is_dir():
            result.append({'path': str(folder), 'win': _video_to_win(str(folder)),
                           'available': False, 'episodes': 0, 'bytes': None})
            continue
        selected, excluded = _selected_files(folder)
        result.append({'path': str(folder), 'win': _video_to_win(str(folder)), 'available': True,
                       'episodes': sum(path.suffix.lower() in _VIDEO_EXTS and not path.stem.endswith('.a4k')
                                       for path in selected),
                       'bytes': sum(path.stat().st_size for path in selected), 'excluded': len(excluded)})
    return result


def _legacy_torrent_files(library, owners, info_hash, base, rows):
    from api import anime
    if len(owners) != 1:
        return set()
    owner = library[owners[0]]
    episodes = [ep for ep in owner.get('episodes', {}).values()
                if ep.get('info_hash', '').lower() == info_hash]
    if any(ep.get('file_index') is not None or ep.get('relative_path') for ep in episodes):
        return set()
    total = owner.get('total_episodes')
    if not isinstance(total, int) or total <= 0:
        return set()
    folders = [_path(raw) for raw in anime._carpetas_de(owner)]
    videos = [file['name'] for file in rows
              if Path(str(file.get('name', '')).replace('\\', '/')).suffix.lower() in anime._VIDEO_EXTS]
    numbers = [anime._parse_episode(Path(name.replace('\\', '/')).stem) for name in videos]
    # Legacy batches stored only a hash; accept a complete, unambiguous season inside its registered folder.
    if (len(numbers) != total or set(numbers) != set(range(1, total + 1))
            or any(not any((base / name.replace('\\', '/')).resolve().is_relative_to(folder)
                           for folder in folders) for name in videos)):
        return set()
    return set(videos)


def _managed_files(library: dict, sources: list[Path]) -> tuple[dict, dict]:
    from api import anime
    from api.anime_file_usage import _usage_path
    try:
        response = anime._q('get', '/torrents/info')
        response.raise_for_status()
        torrents = response.json()
        if not isinstance(torrents, list):
            raise ValueError('Respuesta de torrents inválida')
        managed, details = {}, {}
        for torrent in torrents:
            info_hash = str(torrent.get('hash') or '').lower()
            owners = [aid for aid, row in library.items() if any(
                ep.get('info_hash', '').lower() == info_hash for ep in row.get('episodes', {}).values())]
            content = torrent.get('content_path') or torrent.get('save_path')
            if not content or not any(_overlap(_path(content), source) for source in sources):
                continue
            if not re.fullmatch(r'(?:[a-f0-9]{40}|[a-f0-9]{64})', info_hash):
                raise ValueError('Identificador de torrent inválido')
            response = anime._q('get', '/torrents/files', params={'hash': info_hash})
            response.raise_for_status()
            rows = response.json()
            if not isinstance(rows, list) or not rows:
                raise ValueError('No se pudo identificar el contenido del torrent')
            if not owners:
                raise ValueError('La carpeta contiene un torrent sin asociación verificable')
            if torrent.get('auto_tmm'):
                raise ValueError('Desactiva la gestión automática de este torrent antes de trasladarlo')
            if torrent.get('state') in ('moving', 'checkingUP', 'checkingDL', 'checkingResumeData', 'error', 'missingFiles'):
                raise ValueError('El torrent está ocupado o tiene archivos ausentes; espera antes de trasladarlo')
            base = _path(torrent.get('save_path', ''))
            legacy_files = _legacy_torrent_files(library, owners, info_hash, base, rows)
            for file in rows:
                relative = Path(str(file.get('name', '')).replace('\\', '/'))
                if (not relative.parts or relative.is_absolute() or '..' in relative.parts
                        or ':' in str(relative) or (base / relative).resolve() != base / relative):
                    raise ValueError('El torrent contiene una ruta no segura')
                if relative.suffix.lower() in anime._VIDEO_EXTS and file['name'] not in legacy_files and not any(
                        ep.get('info_hash', '').lower() == info_hash and (
                            (isinstance(file.get('index'), int) and ep.get('file_index') == file['index'])
                            or ep.get('relative_path') == file['name'])
                        for aid in owners for ep in library[aid].get('episodes', {}).values()):
                    raise ValueError('El torrent contiene episodios sin asociación verificable')
                if file.get('priority', 1) and file.get('progress', 0) < 1:
                    raise ValueError('Espera a que termine la descarga de este torrent antes de trasladarlo')
                path = anime._qbt_file_path(torrent, file.get('name', ''))
                if path:
                    original = anime.original_de(path) or path
                    key = str(_usage_path(Path(original)))
                    if key in managed and managed[key] != info_hash:
                        raise ValueError('Un archivo pertenece a más de un torrent')
                    managed[key] = info_hash
            details[info_hash] = {'hash': info_hash, 'save_path': torrent.get('save_path', ''),
                                  'state': torrent.get('state', ''), 'auto_tmm': bool(torrent.get('auto_tmm')),
                                  'series': [{'id': aid, 'title': library[aid].get('title', aid)} for aid in owners],
                                  'content_path': str(_path(content)), 'files': deepcopy(rows)}
        return managed, details
    except ValueError:
        raise
    except Exception as error:
        raise OSError('No se pudo consultar qBittorrent; no se ha movido ningún archivo') from error


def _free_destination(parent: Path, name: str, reserved: set[str]) -> Path:
    # Compare without case even on a Linux test filesystem: the destination may be Windows.
    existing = {path.name.casefold() for path in parent.iterdir()} if parent.exists() else set()
    index, candidate = 1, name
    while candidate.casefold() in existing or str(parent / candidate).casefold() in reserved:
        index += 1
        candidate = f'{name} ({index})'
    final = parent / candidate
    reserved.add(str(final).casefold())
    return final


def _folder_component(raw: str) -> str:
    from api.anime import _sanitize_folder
    name = re.sub(r'[\x00-\x1f]', '', _sanitize_folder(raw)).rstrip('. ') or 'Anime'
    reserved = {'CON', 'PRN', 'AUX', 'NUL', *(f'COM{i}' for i in range(1, 10)), *(f'LPT{i}' for i in range(1, 10))}
    return '_' + name if name.split('.')[0].upper() in reserved else name


def build_move_plan(context: dict, anime_id: str, sources: list[str], destination: str) -> dict:
    from api import anime
    from api.anime_file_usage import _usage_path
    library = read_document(Path(context['library_path']))
    row = library.get(anime_id)
    if not row:
        raise ValueError('La serie no está en esta biblioteca')
    if not isinstance(sources, list) or not sources:
        raise ValueError('Selecciona al menos una ubicación')
    registered = {_path(raw) for raw in anime._carpetas_de(row)}
    selected = list(dict.fromkeys(_path(raw) for raw in sources))
    if any(source not in registered for source in selected):
        raise ValueError('El origen no está registrado en esta serie')
    target = _path(destination)
    if not target.is_dir() or not os.access(target, os.W_OK):
        raise ValueError('El destino no es una carpeta disponible con permiso de escritura')
    if any(_overlap(source, target) for source in selected):
        raise ValueError('Origen y destino no pueden coincidir ni estar uno dentro del otro')
    from api.anime_relocation_qbt import expand_sources, configure_plan
    managed, torrents = _managed_files(library, selected)
    selected = expand_sources(library, selected, torrents)
    if any(_overlap(source, target) for source in selected):
        raise ValueError('El destino se superpone con otra ubicación del torrent')
    for aid, other in library.items():
        for raw in anime._carpetas_de(other):
            folder = _path(raw)
            if any(_overlap(folder, source) for source in selected):
                shared = any(aid in {series['id'] for series in torrent['series']}
                             and folder.is_relative_to(_path(torrent['content_path']))
                             for torrent in torrents.values())
                if (aid != anime_id or folder not in selected) and not shared:
                    raise ValueError('Ubicación compartida o superpuesta; elige una carpeta exclusiva')
    if any(_overlap(a, b) for i, a in enumerate(selected) for b in selected[i + 1:]):
        raise ValueError('Las ubicaciones seleccionadas se superponen')
    managed, torrents = _managed_files(library, selected)
    title_folder = _folder_component(str(row.get('title') or anime_id))
    parent = target / title_folder
    if parent.exists() and (not parent.is_dir() or parent.is_symlink()):
        raise ValueError('La carpeta destino de la serie no está disponible')
    reserved, files, excluded, locations, inventories = set(), [], [], [], {}
    for source in selected:
        final = _free_destination(parent, _folder_component(source.name), reserved)
        owned, unowned = _selected_files(source)
        if not owned:
            raise ValueError('La ubicación no tiene vídeos atribuibles a la serie')
        excluded.extend(str(path) for path in unowned)
        inventories[str(source)] = sorted(str(path) for path in owned + unowned)
        locations.append({'source': str(source), 'destination': str(final)})
        for path in owned:
            files.append({'source': str(path), 'destination': str(final / path.relative_to(source)),
                          'signature': _signature(path), 'hash': managed.get(str(_usage_path(path)), '')})
    needed = sum(file['signature'][2] for file in files)
    if shutil.disk_usage(target).free < needed:
        raise ValueError('El destino no tiene espacio suficiente')
    active_hashes = {file['hash'] for file in files if file['hash']}
    torrents = {key: value for key, value in torrents.items() if key in active_hashes}
    affected = {anime_id} | {series['id'] for torrent in torrents.values() for series in torrent['series']}
    captured = {key: str(value) if isinstance(value, Path) else value for key, value in context.items()}
    plan = {'plan_id': uuid.uuid4().hex, 'context': captured, 'anime_id': anime_id, 'title': row.get('title', anime_id),
            'sources': [str(source) for source in selected], 'destination': str(target),
            'locations': locations, 'files': files, 'excluded': sorted(excluded), 'bytes': needed, 'inventories': inventories,
            'torrents': torrents, 'bindings': {aid: _binding(library[aid]) for aid in affected},
            'mappings': deepcopy(read_document(Path(context['scanpaths_path'])).get('mappings', {}))}
    configure_plan(plan, library)
    return plan


def validate_move_plan(plan: dict) -> None:
    library = read_document(Path(plan['context']['library_path']))
    if any(aid not in library or _binding(library[aid]) != binding for aid, binding in plan['bindings'].items()):
        raise ValueError('Las ubicaciones o episodios cambiaron; prepara el traslado de nuevo')
    mappings = read_document(Path(plan['context']['scanpaths_path'])).get('mappings', {})
    if mappings != plan['mappings']:
        raise ValueError('Las asociaciones cambiaron; prepara el traslado de nuevo')
    managed, torrents = _managed_files(library, [Path(source) for source in plan['sources']])
    from api.anime_file_usage import _usage_path
    if (set(torrents) != set(plan['torrents']) or any(
            managed.get(str(_usage_path(Path(file['source']))), '') != file['hash']
            for file in plan['files'])):
        raise ValueError('La asociación con qBittorrent cambió; prepara el traslado de nuevo')
    for key, current in torrents.items():
        before = plan['torrents'][key]
        if any(current[field] != before[field] for field in ('save_path', 'content_path', 'files', 'series', 'auto_tmm')):
            raise ValueError('El contenido de qBittorrent cambió; prepara el traslado de nuevo')
    target = Path(plan['destination'])
    if target.resolve() != target or not target.is_dir():
        raise ValueError('El destino cambió; prepara el traslado de nuevo')
    for source, inventory in plan['inventories'].items():
        if [str(path) for path in _inventory(Path(source))] != inventory:
            raise ValueError('El contenido del origen cambió; prepara el traslado de nuevo')
    for file in plan['files']:
        destination = Path(file['destination'])
        if (destination.resolve() != destination or not destination.is_relative_to(target)
                or _signature(Path(file['source'])) != file['signature'] or destination.exists()):
            raise ValueError('El origen o destino cambió; prepara el traslado de nuevo')
    if shutil.disk_usage(plan['destination']).free < plan['bytes']:
        raise ValueError('El destino ya no tiene espacio suficiente')


def _digest(path: Path) -> str:
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def _sync_destination(directory: Path, root: Path) -> None:
    while True:
        descriptor = os.open(directory, os.O_RDONLY | getattr(os, 'O_DIRECTORY', 0))
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)
        if directory == root:
            return
        if not directory.is_relative_to(root):
            raise ValueError('La copia salió del destino previsto')
        directory = directory.parent


def _save_job(job: dict) -> None:
    if job['state'] in ('done', 'cancelled', 'error'):
        job['ended_at'] = time.time()
    else:
        job.pop('ended_at', None)
    journal = Path(job['context']['library_path']).parent / '_anime_moves' / (job['job_id'] + '.json')
    def snapshot(current):
        current.clear()
        current.update(deepcopy(job))
    mutate_document(journal, snapshot, sync_dir=True)
    _sync_destination(journal.parent, Path(job['context']['library_path']).parent)


def prepare_local_copy(plan: dict, *, job: dict | None = None, reserved: bool = False) -> dict:
    """Copy and independently verify; never publish references or remove originals here."""
    from api.anime_file_usage import reserve_paths
    if plan['torrents'] and not reserved:
        raise ValueError('Este traslado necesita el protocolo de qBittorrent')
    if job is None:
        job = deepcopy(plan)
        job.update(job_id=uuid.uuid4().hex, state='queued', copied_bytes=0)
    paths = job['sources'] + [location['destination'] for location in job['locations']]
    with nullcontext() if reserved else reserve_paths('anime_move', paths, exclusive=True):
        if not any(torrent.get('stop_requested') for torrent in job['torrents'].values()):
            validate_move_plan(job)
        _save_job(job)
        try:
            for file in job['files']:
                if file['hash'] or file.get('verified'):
                    continue
                if job.get('cancel_requested'):
                    job['state'] = 'cancelled'
                    _save_job(job)
                    return job
                source, destination = Path(file['source']), Path(file['destination'])
                if source.resolve() != source or _signature(source) != file['signature']:
                    raise ValueError('El origen cambió durante el traslado')
                destination.parent.mkdir(parents=True, exist_ok=True)
                if destination.resolve() != destination:
                    raise ValueError('El destino cambió por un enlace')
                job['state'] = 'copying'
                # Persist ownership intent before exclusive creation; recovery never deletes blindly.
                file['copy_started'] = True
                staging = destination.with_name('.animanga-move-' + job['job_id'] + '-' + uuid.uuid4().hex + '.tmp')
                file['staging'] = str(staging)
                _save_job(job)
                digest = hashlib.sha256()
                descriptor = os.open(source, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0))
                with os.fdopen(descriptor, 'rb') as incoming, staging.open('xb') as outgoing:
                    opened = os.fstat(incoming.fileno())
                    if [opened.st_dev, opened.st_ino, opened.st_size, opened.st_mtime_ns] != file['signature']:
                        raise ValueError('El origen cambió antes de abrirse')
                    stat = os.fstat(outgoing.fileno())
                    file['staging_identity'] = [stat.st_dev, stat.st_ino]
                    _save_job(job)
                    while chunk := incoming.read(1024 * 1024):
                        if job.get('cancel_requested'):
                            job['state'] = 'cancelled'
                            _save_job(job)
                            return job
                        outgoing.write(chunk)
                        digest.update(chunk)
                    outgoing.flush()
                    os.fsync(outgoing.fileno())
                if _signature(source) != file['signature']:
                    raise ValueError('El origen cambió durante la copia')
                file['sha256'] = digest.hexdigest()
                job['state'] = 'verifying'
                if _digest(staging) != file['sha256']:
                    raise ValueError('Falló la verificación de la copia; se conserva el original')
                if destination.resolve() != destination:
                    raise ValueError('El destino cambió por un enlace')
                # Hard-link promotion cannot overwrite. Filesystems without links use exclusive copy.
                try:
                    os.link(staging, destination)
                except FileExistsError:
                    raise
                except OSError:
                    with staging.open('rb') as incoming, destination.open('xb') as outgoing:
                        shutil.copyfileobj(incoming, outgoing, 1024 * 1024)
                        outgoing.flush()
                        os.fsync(outgoing.fileno())
                if _digest(destination) != file['sha256']:
                    raise ValueError('Falló la verificación del destino; se conserva el original')
                _sync_destination(destination.parent, Path(job['destination']))
                file['destination_identity'] = _signature(destination)[:2]
                file['verified'] = True
                job['copied_bytes'] += file['signature'][2]
                _save_job(job)
                staging.unlink()
            return job
        except Exception as error:
            job.update(state='error', error=str(error))
            _save_job(job)
            raise


def discard_partial_copy(job: dict) -> None:
    """Remove only job-owned copies before publication; ambiguity requires manual review."""
    if job.get('library_published') or job.get('mappings_published'):
        raise ValueError('Las copias publicadas no se pueden descartar')
    library = read_document(Path(job['context']['library_path']))
    if any(aid not in library or _binding(library[aid]) != baseline
           for aid, baseline in job['bindings'].items()):
        raise ValueError('La biblioteca cambió; conserva las copias para revisión')
    # Validate every original before the first deletion: a destination may be the last copy.
    for file in job['files']:
        if file['hash']:
            continue
        source = Path(file['source'])
        if (source.resolve() != source or _signature(source) != file['signature']
                or (file.get('sha256') and _digest(source) != file['sha256'])):
            raise ValueError('El original ya no está íntegro; se conservan las copias')
    candidates = []
    for file in job['files']:
        if file['hash']:
            continue
        for field, identity_field in (('staging', 'staging_identity'), ('destination', 'destination_identity')):
            if not file.get(field):
                continue
            path = Path(file[field])
            if not path.exists() and not path.is_symlink():
                continue
            if (path.resolve() != path or _signature(path)[:2] != file.get(identity_field)
                    or (field == 'destination' and _digest(path) != file.get('sha256'))):
                raise ValueError('Una copia no tiene propiedad verificable; no se eliminará')
            candidates.append(path)
    for path in candidates:
        path.unlink()
    for file in job['files']:
        if file['hash']:
            continue
        for key in ('copy_started', 'staging', 'staging_identity', 'destination_identity', 'sha256', 'verified'):
            file.pop(key, None)
    job['copied_bytes'] = 0
    _save_job(job)


def _relocated_path(raw: str, job: dict) -> str:
    if not isinstance(raw, str) or not raw:
        return raw
    from api.anime import _norm_scan_root
    path = Path(_norm_scan_root(raw))
    if not path.is_absolute():
        return raw
    for location in job['locations']:
        source = Path(location['source'])
        if path == source or path.is_relative_to(source):
            return str(Path(location['destination']) / path.relative_to(source))
    return raw


def _relocated_row(row: dict, job: dict) -> dict:
    result = deepcopy(row)
    for field in ('local_path', 'filename'):
        if field in result:
            result[field] = _relocated_path(result[field], job)
    if 'local_paths' in result:
        result['local_paths'] = [_relocated_path(path, job) for path in result['local_paths']]
    if 'episode_overrides' in result:
        result['episode_overrides'] = {_relocated_path(path, job): match for path, match in result['episode_overrides'].items()}
    for episode in result.get('episodes', {}).values():
        for field in ('local_path', 'filename', 'original_path'):
            if field in episode:
                episode[field] = _relocated_path(episode[field], job)
    return result


def _verify_copies(job: dict) -> None:
    for file in job['files']:
        destination = Path(file['destination'])
        if (not file.get('verified') or destination.resolve() != destination
                or not destination.is_file() or _digest(destination) != file.get('sha256')):
            raise ValueError('Falló la verificación del destino; se conserva el original')


def publish_local_copy(job: dict) -> None:
    """Idempotent two-document publication; a journal bridges the non-atomic pair."""
    _verify_copies(job)
    for file in job['files']:
        source = Path(file['source'])
        if file['hash']:
            if not job['torrents'][file['hash']].get('completed'):
                raise ValueError('qBittorrent aún no confirmó el destino')
            continue
        if not file.get('delete_started') and (source.resolve() != source
                or _signature(source) != file['signature'] or _digest(source) != file['sha256']):
            raise ValueError('El origen cambió antes de publicar; se conserva el original')
    job['state'] = 'publishing'
    _save_job(job)

    def update_library(library):
        for aid, baseline in job['bindings'].items():
            row = library.get(aid)
            if row is None:
                raise ValueError('La serie ya no está en la biblioteca')
            # Construct expected relocated identity without overwriting viewing/art metadata.
            expected = deepcopy(baseline)
            expected['folders'] = [_relocated_path(path, job) for path in baseline['folders']]
            for episode in expected['episodes'].values():
                for field in ('local_path', 'filename'):
                    if field in episode:
                        episode[field] = _relocated_path(episode[field], job)
            if _binding(row) not in (baseline, expected):
                raise ValueError('Las ubicaciones cambiaron; no se eliminará el origen')
            library[aid] = _relocated_row(row, job)

    mutate_document(Path(job['context']['library_path']), update_library, sync_dir=True)
    job['library_published'] = True
    _save_job(job)

    def update_mappings(data):
        mappings = data.setdefault('mappings', {})
        before = job['mappings']
        for raw, aid in before.items():
            final = _relocated_path(raw, job)
            if final == raw:
                continue
            if mappings.get(raw) not in (None, aid) or mappings.get(final) not in (None, aid):
                raise ValueError('Las asociaciones cambiaron; no se eliminará el origen')
            if raw not in mappings and mappings.get(final) != aid:
                raise ValueError('La asociación del origen desapareció')
            mappings.pop(raw, None)
            mappings[final] = aid

    mutate_document(Path(job['context']['scanpaths_path']), update_mappings, sync_dir=True)
    job.update(mappings_published=True, state='cleaning')
    _save_job(job)


def clean_local_sources(job: dict) -> None:
    """Delete only manifest originals after both persisted documents point to verified copies."""
    if not job.get('library_published') or not job.get('mappings_published'):
        raise ValueError('Las nuevas ubicaciones aún no están registradas')
    _verify_copies(job)
    library = read_document(Path(job['context']['library_path']))
    mappings = read_document(Path(job['context']['scanpaths_path'])).get('mappings', {})
    for aid, baseline in job['bindings'].items():
        expected = deepcopy(baseline)
        expected['folders'] = [_relocated_path(path, job) for path in baseline['folders']]
        for episode in expected['episodes'].values():
            for field in ('local_path', 'filename'):
                if field in episode:
                    episode[field] = _relocated_path(episode[field], job)
        if aid not in library or _binding(library[aid]) != expected:
            raise ValueError('La biblioteca no apunta al destino; se conserva el original')
    for raw, aid in job['mappings'].items():
        final = _relocated_path(raw, job)
        if final != raw and (raw in mappings or mappings.get(final) != aid):
            raise ValueError('Las asociaciones no apuntan al destino; se conserva el original')
    failures, remaining = [], 0
    for file in job['files']:
        source = Path(file['source'])
        if file['hash']:
            # qBittorrent owns this data: never unlink it ourselves.
            if not job['torrents'][file['hash']].get('completed') or source.exists():
                failures.append({'source': str(source), 'error': 'qBittorrent no confirmó la retirada del origen'})
                remaining += file['signature'][2]
            continue
        try:
            if not source.exists() and file.get('delete_started'):
                file['removed'] = True
                continue
            if (source.resolve() != source or _signature(source) != file['signature']
                    or _digest(source) != file['sha256']):
                raise ValueError('El original cambió; no se eliminará')
            file['delete_started'] = True
            _save_job(job)
            source.unlink()
            _sync_destination(source.parent, source.parent)
            file['removed'] = True
            _save_job(job)
        except (OSError, ValueError) as error:
            failures.append({'source': str(source), 'error': str(error)})
            remaining += file['signature'][2]
    # Never recursively delete: excluded or newly added files keep their source folder.
    for raw in job['sources']:
        try:
            Path(raw).rmdir()
        except OSError:
            pass
    job.update(state='cleanup_pending' if failures else ('restoring' if job['torrents'] else 'done'), cleanup_errors=failures,
               remaining_bytes=remaining, freed_bytes=job['bytes'] - remaining)
    _save_job(job)


@anime_relocation_bp.get('/sources/<anime_id>')
def move_sources(anime_id):
    try:
        return jsonify(list_move_sources(capture_storage_context(), anime_id))
    except (ValueError, OSError) as error:
        return jsonify(error=str(error)), 400 if isinstance(error, ValueError) else 503


@anime_relocation_bp.get('/jobs')
def list_jobs():
    from api.anime_relocation_jobs import recover_moves
    try:
        return jsonify(recover_moves(capture_storage_context()))
    except (ValueError, OSError) as error:
        return jsonify(error=str(error)), 503


@anime_relocation_bp.post('/plans')
def create_move_plan():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return jsonify(error='Datos de traslado inválidos'), 400
    try:
        plan = build_move_plan(capture_storage_context(), str(body.get('anime_id') or ''),
                               body.get('sources'), body.get('destination'))
        # ponytail: 64 in-memory preflight plans; expired plans are recreated, not persisted.
        with _plans_lock:
            if len(_plans) >= 64:
                _plans.pop(next(iter(_plans)))
            _plans[plan['plan_id']] = plan
        return jsonify({key: value for key, value in plan.items() if key not in ('context', 'bindings', 'mappings')})
    except (ValueError, OSError) as error:
        return jsonify(error=str(error)), 400 if isinstance(error, ValueError) else 503


@anime_relocation_bp.post('/plans/<plan_id>/start')
def start_plan(plan_id):
    from api.anime_relocation_jobs import start_move
    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict) or not isinstance(body.get('confirmed_hashes', []), list):
        return jsonify(error='Confirmación inválida'), 400
    try:
        with _plans_lock:
            plan = _plans.get(plan_id)
            context = capture_storage_context()
            if not plan or Path(plan['context']['library_path']) != context['library_path']:
                return jsonify(error='El plan no existe en esta biblioteca; prepáralo de nuevo'), 404
            job = start_move(plan, body.get('confirmed_hashes', []))
            _plans.pop(plan_id)
        return jsonify(job), 202
    except (ValueError, OSError) as error:
        return jsonify(error=str(error)), 409 if isinstance(error, ValueError) else 503


@anime_relocation_bp.get('/jobs/<job_id>')
def relocation_job(job_id):
    from api.anime_relocation_jobs import get_job, _public
    try:
        return jsonify(_public(get_job(capture_storage_context(), job_id)))
    except (ValueError, OSError) as error:
        return jsonify(error=str(error)), 404 if isinstance(error, ValueError) else 503


@anime_relocation_bp.post('/jobs/<job_id>/<action>')
def relocation_job_action(job_id, action):
    from api.anime_relocation_jobs import cancel_move, retry_move
    if action not in ('cancel', 'retry'):
        return jsonify(error='Acción inválida'), 404
    try:
        function = cancel_move if action == 'cancel' else retry_move
        return jsonify(function(capture_storage_context(), job_id))
    except (ValueError, OSError) as error:
        return jsonify(error=str(error)), 409 if isinstance(error, ValueError) else 503


@anime_relocation_bp.get('/usage/native')
def native_usage():
    return jsonify(tokens=native_usage_tokens(native_usage_journal()))


@anime_relocation_bp.post('/usage/release')
def release_native_usage():
    body = request.get_json(silent=True) or {}
    token = body.get('token') if isinstance(body, dict) else None
    if not isinstance(token, str) or not re.fullmatch(r'[a-f0-9]{32}', token):
        return jsonify(error='Reserva inválida'), 400
    if not release_native_token(token, native_usage_journal()):
        return jsonify(error='No se encontró la reserva nativa'), 404
    return jsonify(ok=True)

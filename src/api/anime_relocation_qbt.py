"""Whole-torrent relocation through the existing authenticated qBittorrent client."""
from pathlib import Path
import time

from api import anime

# ponytail: bounded supervision; unresolved moves retain their journal for an explicit retry.
MOVE_TIMEOUT = 1800
_BUSY = {'moving', 'checkingUP', 'checkingDL', 'checkingResumeData'}
_STOPPED = {'stoppedUP', 'stoppedDL', 'pausedUP', 'pausedDL'}


def _request(method, endpoint, **kwargs):
    response = anime._q(method, endpoint, **kwargs)
    response.raise_for_status()
    return response


def _torrent(info_hash):
    rows = _request('get', '/torrents/info', params={'hashes': info_hash}).json()
    if not isinstance(rows, list) or len(rows) != 1 or rows[0].get('hash', '').lower() != info_hash:
        raise ValueError('No se pudo confirmar el torrent; revisa qBittorrent')
    row = rows[0]
    if row.get('auto_tmm') or row.get('state') in ('error', 'missingFiles'):
        raise ValueError('qBittorrent requiere revisión antes de continuar el traslado')
    return row


def expand_sources(library, selected, torrents):
    from api.anime_relocation import _path
    selected = list(selected)
    for torrent in torrents.values():
        content = _path(torrent['content_path'])
        if not content.is_dir():
            continue
        owner_ids = {row['id'] for row in torrent['series']}
        registered = [_path(raw) for aid in owner_ids for raw in anime._carpetas_de(library[aid])]
        # The whole pack must be registered; do not move arbitrary sibling content.
        if not any(content.is_relative_to(folder) for folder in registered):
            raise ValueError('Registra la carpeta raíz del torrent completo antes de trasladarlo')
        selected.append(content)
    return [folder for folder in dict.fromkeys(selected)
            if not any(folder != other and folder.is_relative_to(other) for other in selected)]


def configure_plan(plan, library):
    from api import anime_relocation as moves
    target = Path(plan['destination'])
    destinations = set()
    for info_hash, torrent in plan['torrents'].items():
        base = moves._path(torrent['save_path'])
        final = moves._free_destination(target / moves._folder_component(plan['title']),
                                        'Torrent-' + info_hash[:8], destinations)
        torrent['destination'] = str(final)
        for location in plan['locations']:
            source = Path(location['source'])
            if any((base / row['name']).is_relative_to(source) for row in torrent['files']):
                if not source.is_relative_to(base):
                    raise ValueError('La carpeta contiene datos ajenos a la raíz del torrent')
                if location.get('hash') and location['hash'] != info_hash:
                    raise ValueError('La carpeta mezcla torrents; separa sus raíces antes de trasladarlos')
                location.update(destination=str(final / source.relative_to(base)), hash=info_hash)
                for file in plan['files']:
                    original = Path(file['source'])
                    if original.is_relative_to(source):
                        file['destination'] = str(Path(location['destination']) / original.relative_to(source))
        for row in torrent['files']:
            original = base / row['name']
            if not original.exists():
                if row.get('priority', 1):
                    raise ValueError('Faltan archivos del torrent; compruébalo antes de trasladarlo')
                continue
            if not any(original.is_relative_to(Path(source)) for source in plan['sources']):
                raise ValueError('El torrent tiene archivos fuera de las ubicaciones registradas')
            existing = next((file for file in plan['files'] if file['source'] == str(original)), None)
            if existing is None:
                existing = {'source': str(original), 'signature': moves._signature(original)}
                plan['files'].append(existing)
            existing.update(hash=info_hash, destination=str(final / row['name']))
            if str(original) in plan['excluded']:
                plan['excluded'].remove(str(original))
    plan['bytes'] = sum(file['signature'][2] for file in plan['files'])
    if moves.shutil.disk_usage(target).free < plan['bytes']:
        raise ValueError('El destino no tiene espacio suficiente para el torrent completo')


def run_torrent_move(job, info_hash):
    from api import anime_relocation as moves
    torrent = job['torrents'][info_hash]
    current = _torrent(info_hash)
    initial, destination = moves._path(torrent['save_path']), Path(torrent['destination'])
    actual = moves._path(current['save_path'])
    if actual not in (initial, destination):
        raise ValueError('El torrent cambió de ubicación; se requiere revisión manual')
    version = _request('get', '/app/webapiVersion').text.strip()
    if not version.startswith('2.') or int(version.split('.')[1]) < 11:
        raise ValueError('Este traslado requiere qBittorrent 5 o posterior')
    files = [file for file in job['files'] if file['hash'] == info_hash]
    if not torrent.get('pause_recorded'):
        if actual != initial:
            raise ValueError('La ubicación cambió antes de registrar el traslado')
        torrent.update(pause_recorded=True, initially_stopped=current['state'] in _STOPPED)
        moves._save_job(job)
    job['state'] = 'moving_torrent'
    moves._save_job(job)
    # This flag also guards against a timeout after stop was accepted remotely.
    torrent['stop_requested'] = True
    moves._save_job(job)
    _request('post', '/torrents/stop', data={'hashes': info_hash})
    deadline = time.monotonic() + MOVE_TIMEOUT
    while True:
        current = _torrent(info_hash)
        if current['state'] in _STOPPED:
            break
        if time.monotonic() >= deadline:
            raise TimeoutError('qBittorrent no confirmó la pausa; el traslado requiere revisión')
        time.sleep(1)
    if not torrent.get('move_requested'):
        for file in files:
            source = Path(file['source'])
            if moves._signature(source) != file['signature']:
                raise ValueError('El contenido cambió antes de mover el torrent')
            file['sha256'] = moves._digest(source)
        destination.mkdir(parents=True, exist_ok=True)
        local_copies = {Path(file['destination']) for file in job['files']
                        if not file['hash'] and file.get('verified')}
        if (destination.resolve() != destination
                or any(path not in local_copies for path in moves._inventory(destination))):
            raise ValueError('La carpeta destino del torrent no está vacía o cambió')
        torrent['move_requested'] = True
        moves._save_job(job)
    current = _torrent(info_hash)
    if moves._path(current['save_path']) == initial:
        _request('post', '/torrents/setLocation', data={
            'hashes': info_hash, 'location': anime._video_to_win(str(destination))})
    while True:
        current = _torrent(info_hash)
        if moves._path(current['save_path']) == destination and current['state'] not in _BUSY:
            if current['state'] not in _STOPPED:
                raise ValueError('El torrent se reanudó antes de verificarlo')
            for file in files:
                final = Path(file['destination'])
                if (final.resolve() != final or not final.is_file()
                        or moves._digest(final) != file.get('sha256') or Path(file['source']).exists()):
                    raise ValueError('No se pudo verificar el traslado de qBittorrent')
                file['verified'] = True
            torrent['completed'] = True
            job['copied_bytes'] = sum(file['signature'][2] for file in job['files'] if file.get('verified'))
            moves._save_job(job)
            return
        if time.monotonic() >= deadline:
            raise TimeoutError('qBittorrent aceptó el traslado pero aún no confirmó su finalización')
        time.sleep(1)


def restore_torrents(job):
    from api import anime_relocation as moves
    for info_hash, torrent in job['torrents'].items():
        current = _torrent(info_hash)
        if moves._path(current['save_path']) != Path(torrent['destination']) or not torrent.get('completed'):
            raise ValueError('No se reanudará un torrent con destino incierto')
        if not torrent['initially_stopped']:
            _request('post', '/torrents/start', data={'hashes': info_hash})
        torrent['restored'] = True
        moves._save_job(job)

"""Free an anime's disk content without removing its library identity or history."""
from pathlib import Path
import re
import shutil
import time


def _path(value):
    from api import anime
    value = str(value or '')
    if re.match(r'^[A-Za-z]:[/\\]', value):
        value = anime._win_to_wsl(value)
    path = Path(value).expanduser()
    if not value or not path.is_absolute():
        raise ValueError('La carpeta no tiene una ruta absoluta verificable.')
    if any(parent.is_symlink() for parent in (path, *path.parents)):
        raise ValueError('La carpeta usa un enlace simbólico; no se borrará automáticamente.')
    return path.resolve()


def _overlap(left, right):
    return left == right or left in right.parents or right in left.parents


def release_files(anime_id, library, remove_from_qbt):
    from api import anime
    from api.anime_batch import _safe_relative, _content_file
    entry = library[anime_id]
    hashes = {str(row.get('info_hash')).lower() for row in entry.get('episodes', {}).values() if row.get('info_hash')}
    hashes.update(str(value).lower() for value in entry.get('batch_files', {}))
    for key, other in library.items():
        if key == anime_id:
            continue
        other_hashes = {str(row.get('info_hash')).lower() for row in other.get('episodes', {}).values() if row.get('info_hash')}
        other_hashes.update(str(value).lower() for value in other.get('batch_files', {}))
        if hashes & other_hashes:
            raise ValueError('El torrent está compartido con otra ficha. No se borrará contenido de otras series.')
    if hashes and not remove_from_qbt:
        raise ValueError('Hay que retirar los torrents antes de borrar sus archivos.')
    if any(not re.fullmatch(r'[0-9a-f]{40}', value) for value in hashes):
        raise ValueError('La ficha contiene un identificador de torrent no verificable.')

    folders = {_path(value) for value in anime._carpetas_de(entry)}
    expected = anime._anime_save_dir(entry.get('title') or '')
    if expected and anime._sanitize_folder(entry.get('title') or ''):
        expected_path = _path(expected)
        if expected_path.name == anime._sanitize_folder(entry['title']):
            folders.add(expected_path)
    scanpaths = anime._scanpaths_read()
    protected = {Path('/'), Path('/mnt'), Path('/tmp'), Path('/home'), Path('/media'), Path('/srv'), Path('/opt'), Path.home().resolve(), Path(__file__).resolve().parents[2]}
    protected.update(Path.home() / name for name in ('Downloads', 'Desktop', 'Documents', 'Pictures', 'Videos', 'Music'))
    system = {Path(value) for value in ('/bin', '/boot', '/dev', '/etc', '/lib', '/lib64', '/proc', '/run', '/sbin', '/sys', '/usr', '/var')}
    roots = [*scanpaths.get('paths', []), anime._anime_settings_read().get('download_path')]
    protected.update(_path(value) for value in roots if isinstance(value, str) and value)
    others = []
    for key, other in library.items():
        if key == anime_id:
            continue
        others.extend(_path(value) for value in anime._carpetas_de(other))
        others.extend(_path(row['local_path']) for row in other.get('episodes', {}).values() if row.get('local_path'))
    for folder in folders:
        parts = folder.parts
        if len(parts) >= 3 and parts[1] == 'mnt':
            drive = Path(*parts[:3])
            system.update(drive / name for name in ('Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', '$Recycle.Bin', 'System Volume Information'))
            if len(parts) >= 4 and parts[3].casefold() == 'users' and (len(parts) <= 5 or (len(parts) == 6 and folder.name.casefold() in {'downloads', 'desktop', 'documents', 'pictures', 'videos', 'music', 'appdata', 'onedrive'})):
                raise ValueError('La ruta es una carpeta personal de Windows, no una carpeta exclusiva de anime.')
        if any(root == folder or root in folder.parents for root in system):
            raise ValueError('La ruta pertenece al sistema; no se borrará.')
        if folder.parent in {Path('/mnt'), Path('/home')} or folder.is_mount() or any(folder == root or folder in root.parents for root in protected):
            raise ValueError('La ruta es una raíz de biblioteca o del sistema; no se puede borrar como carpeta de un anime.')
        if any(_overlap(folder, other) for other in others):
            raise ValueError('La carpeta está compartida con otra ficha; no se borrará automáticamente.')

    files = {_path(row['local_path']) for row in entry.get('episodes', {}).values() if row.get('local_path')}
    if remove_from_qbt and (hashes or folders):
        response = anime._q('get', '/torrents/info')
        response.raise_for_status()
        torrents = response.json()
        for torrent in torrents:
            info_hash = str(torrent.get('hash') or '').lower()
            if info_hash not in hashes:
                raw = torrent.get('content_path') or torrent.get('save_path')
                if raw and any(_path(raw) == folder or folder in _path(raw).parents for folder in folders):
                    raise ValueError('La carpeta contiene otro torrent; no se borrará automáticamente.')
                continue
            response = anime._q('get', '/torrents/files', params={'hash': info_hash})
            response.raise_for_status()
            selected = entry.get('batch_files', {}).get(info_hash, {}).get('files') or {}
            for row in response.json() or []:
                relative = _safe_relative(row.get('name'))
                if not relative:
                    raise ValueError('El torrent contiene una ruta no verificable.')
                base = _path(torrent.get('save_path') or torrent.get('content_path'))
                _path((base.parent if base.is_file() else base) / relative)
                path = _content_file(torrent, relative)
                if path is None:
                    raise ValueError('No se pudo verificar el destino de un archivo del torrent.')
                path = _path(path)
                if selected and str(row.get('index')) not in selected:
                    if float(row.get('progress') or 0) > 0 and any(folder in path.parents for folder in folders):
                        raise ValueError('La carpeta contiene archivos del lote sin asociación a esta ficha.')
                    continue
                files.add(path)
    if any(any(_overlap(path, other) for other in others) for path in files):
        raise ValueError('Un archivo está compartido con otra ficha; no se borrará automáticamente.')

    # Detach without deleteFiles: qBittorrent does not own app-created subtitle sidecars.
    for info_hash in hashes:
        response = anime._q('post', '/torrents/delete', data={'hashes': info_hash, 'deleteFiles': 'false'})
        response.raise_for_status()
    if hashes:
        for attempt in range(5):
            response = anime._q('get', '/torrents/info')
            response.raise_for_status()
            if not any(str(row.get('hash') or '').lower() in hashes for row in response.json()):
                break
            if attempt < 4:
                time.sleep(0.1)
        else:
            raise ValueError('qBittorrent todavía está retirando el torrent. Reintenta; los archivos no se han borrado.')

    for path in files:
        if any(folder == path or folder in path.parents for folder in folders):
            continue
        if path.exists():
            path.unlink()
        # Single-file torrents may live in a shared download directory.
        if path.parent.is_dir():
            for companion in path.parent.iterdir():
                if companion.name.startswith(path.stem + '.') and companion.suffix.lower() in {'.ass', '.ssa', '.srt', '.vtt', '.sub', '.idx', '.sup', '.es_injected'}:
                    companion.unlink()
    # Remove nested roots only once, after validating every target before any deletion.
    for folder in sorted(folders, key=lambda path: len(path.parts)):
        if folder.exists():
            shutil.rmtree(folder)
        anime.invalidar_escaneo(str(folder))
    return len(folders)

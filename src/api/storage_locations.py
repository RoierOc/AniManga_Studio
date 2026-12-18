"""Storage metadata from registered locations, without querying torrent services."""
from pathlib import Path
import re


def disk_for_path(raw):
    match = re.match(r'^(?:([a-z]):[/\\]|/mnt/([a-z])(?:/|$))', str(raw), re.I)
    if match:
        letter = (match[1] or match[2]).lower()
        return {'id': letter, 'label': letter.upper() + ':'}
    from api.anime import _is_wsl
    return {'id': 'local', 'label': 'WSL · disco virtual' if _is_wsl() else 'Sistema local'}


def disk_labels(paths):
    return sorted({disk_for_path(path)['label'] for path in paths if path})


def anime_summary(namespace):
    from api import storage as S
    from api.anime import _carpetas_de, _norm_scan_root
    from api.anime_storage import capture_storage_context, read_document
    library = read_document(capture_storage_context()['library_path'])
    folders, paths, hashes = {}, {}, {}
    for anime_id, anime in library.items():
        paths[anime_id] = []
        for raw in _carpetas_de(anime):
            path = Path(_norm_scan_root(raw)).resolve()
            key = str(path).casefold() if disk_for_path(raw)['id'] != 'local' else str(path)
            if key not in paths[anime_id]:
                paths[anime_id].append(key)
                folders.setdefault(key, {'path': path, 'raw': raw, 'owners': []})['owners'].append(anime_id)
        for episode in (anime.get('episodes') or {}).values():
            if episode.get('info_hash'):
                hashes.setdefault(episode['info_hash'].lower(), set()).add(anime_id)
    for key, folder in folders.items():
        available = folder['path'].is_dir()
        try:
            size, _, extra = S.cached_measure(namespace, key, str(folder['path']),
                lambda p: (lambda result: (result[0], 0, {'episodes': result[1]}))(S._measure_anime(Path(p)))) if available else (0, 0, {})
        except OSError:
            available, size, extra = False, 0, {}
        folder.update(bytes=size if available else None, episodes=extra.get('episodes', 0), available=available)
    rows = []
    for anime_id, keys in paths.items():
        if not keys:
            continue
        locations = []
        for key in keys:
            folder = folders[key]
            # ponytail: pairwise registered-folder overlaps; use a path trie only for very large libraries.
            owners = {owner for other in folders.values()
                      if folder['path'] == other['path'] or folder['path'] in other['path'].parents or other['path'] in folder['path'].parents
                      for owner in other['owners']} - {anime_id}
            locations.append({'path': str(folder['path']), 'drive': disk_for_path(folder['raw']),
                'bytes': folder['bytes'], 'episodes': folder['episodes'], 'available': folder['available'],
                'shared_with': [{'id': owner, 'title': library[owner].get('title') or owner} for owner in sorted(owners)]})
        unique = [folders[key] for key in keys if not any(folders[parent]['available'] and folders[parent]['path'] in folders[key]['path'].parents for parent in keys)]
        rows.append({'anime_id': anime_id, 'name': library[anime_id].get('title') or anime_id, 'kind': 'anime',
            'original_bytes': sum(folder['bytes'] or 0 for folder in unique), 'upscaled_bytes': 0,
            'original_chapters': 0, 'upscaled_chapters': 0, 'translated_chapters': 0,
            'episodes': sum(folder['episodes'] for folder in unique), 'locations': locations,
            'shared_torrents': [{'hash': hash_, 'series': [{'id': owner, 'title': library[owner].get('title') or owner} for owner in sorted(owners)]}
                                for hash_, owners in hashes.items() if anime_id in owners and len(owners) > 1]})
    total = sum(folder['bytes'] or 0 for folder in folders.values()
                if not any(other['available'] and other['path'] in folder['path'].parents for other in folders.values()))
    return rows, total, list(folders)

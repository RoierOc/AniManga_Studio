"""Preparación sin descarga y confirmación de paquetes de series."""
import threading
import math
import time
import uuid
import re
from pathlib import Path

from flask import Blueprint, jsonify, request

from api import anime, anime_batch, media
from api.anime_space import _free_space
from api.observability import record_error

media_batch_bp = Blueprint('media_batch', __name__)
_offers = {}
_lock = threading.RLock()


def offer_release(release, kind, ident, season):
    if kind == 'movie' or not release.get('download_url'):
        return
    with _lock:
        now = time.monotonic()
        for key, value in list(_offers.items()):
            if now - value['at'] > 1800:
                del _offers[key]
        if len(_offers) >= 256:
            del _offers[next(iter(_offers))]
        token = uuid.uuid4().hex
        _offers[token] = {'source': release['download_url'], 'title': release['title'],
                          'kind': kind, 'id': int(ident), 'season': int(season or 1), 'at': now}
        release['selection_token'] = token


def _offer(token):
    value = _offers.get(token)
    if not value or time.monotonic() - value['at'] > 1800:
        raise ValueError('La búsqueda caducó. Busca de nuevo el torrent.')
    return value


def _response(response):
    response.raise_for_status()
    return response


def _metadata(offer):
    response = _response(anime._q('post', '/torrents/fetchMetadata', data={'source': offer['source']}))
    result = response.json() if response.content else {}
    if response.status_code == 202 or not result or not result.get('info'):
        return None
    info_hash = anime_batch._hash(result.get('infohash_v1') or result.get('hash'))
    if not info_hash:
        raise ValueError('Este paquete no proporciona un hash v1 compatible.')
    return result, info_hash


def _target(offer):
    if offer['kind'] == 'episode':
        episode = media._get('sonarr', f"episode/{offer['id']}")
        return episode['seriesId'], episode['seasonNumber']
    return offer['id'], offer['season']


def _inventory(metadata, season):
    files = []
    for index, file in enumerate(metadata['info'].get('files') or []):
        name = anime_batch._safe_relative(file.get('path'))
        if not name:
            raise ValueError('El paquete contiene una ruta no válida.')
        video = name.lower().endswith(tuple(anime_batch._VIDEO_EXTS))
        source_season, episode, kind = anime_batch._season_episode(name) if video else (None, None, None)
        eligible = video and kind == 'episode' and source_season == season and episode is not None
        files.append({'id': index, 'name': name, 'relative_path': name, 'size': int(file['length']),
                      'is_video': video, 'season': source_season, 'episode': episode,
                      'selected': eligible, 'other_series': '' if eligible else 'Fuera de esta temporada o sin numeración verificable'})
    if not files:
        raise ValueError('No se encontraron archivos en el paquete.')
    return files


@media_batch_bp.route('/<token>', methods=['POST'])
def prepare(token):
    try:
        with _lock:
            offer = _offer(token)
            result = _metadata(offer)
            if result is None:
                return jsonify(metadata_pending=True), 202
            metadata, info_hash = result
            series_id, season = _target(offer)
            files = _inventory(metadata, season)
            existing_numbers = {e['episodeNumber'] for e in media._get('sonarr', 'episode', seriesId=series_id)
                                if e['seasonNumber'] == season and e.get('hasFile')}
            for file in files:
                if file['selected'] and file['episode'] in existing_numbers:
                    file.update(selected=False, already_local=True, other_series='Ya descargado en tu biblioteca')
            offer.update(metadata=metadata, hash=info_hash, series_id=series_id, season=season)
            return jsonify(metadata_pending=False, files=files, hash=info_hash, season=season)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    except Exception as exc:
        record_error('media', exc, op='batch_prepare')
        return jsonify(error='No se pudieron obtener los archivos del paquete. Reintenta.'), 502


def _matches(offer, selected):
    episodes = media._get('sonarr', 'episode', seriesId=offer['series_id'])
    by_num = {e['episodeNumber']: e for e in episodes if e['seasonNumber'] == offer['season']}
    used, matches = set(), []
    for file in selected:
        parsed = media._get('sonarr', 'parse', title=file['name'].split('/')[-1]).get('parsedEpisodeInfo') or {}
        numbers = parsed.get('episodeNumbers') or [file['episode']]
        if parsed.get('seasonNumber', offer['season']) != offer['season']:
            raise ValueError('La numeración del archivo no coincide con la temporada seleccionada.')
        if not numbers or any(n not in by_num or n in used for n in numbers):
            raise ValueError('Hay episodios duplicados o sin asociación verificable en Sonarr.')
        if any(by_num[n].get('hasFile') for n in numbers):
            raise ValueError('Algún episodio ya está descargado. Desmárcalo para conservar su versión actual.')
        used.update(numbers)
        matches.append({**file, 'episode_ids': [by_num[n]['id'] for n in numbers]})
    return matches


def _download_destination(preferences):
    clients = [c for c in media._get('sonarr', 'downloadclient')
               if c.get('enable') and c.get('implementation') == 'QBittorrent']
    if len(clients) > 1:
        raise ValueError('Hay varios clientes qBittorrent en Sonarr. Configura un único destino para la selección.')
    category = next((f.get('value') for c in clients for f in c.get('fields', [])
                     if f.get('name') == 'tvCategory'), '')
    if category:
        categories = _response(anime._q('get', '/torrents/categories')).json()
        if category not in categories:
            raise ValueError('La categoría de Sonarr no existe en qBittorrent. Revisa su configuración.')
        return categories[category].get('savePath') or preferences.get('save_path')
    return preferences.get('save_path')


def _volume(path):
    if anime._is_wsl() and re.match(r'^[A-Za-z]:[/\\]', path):
        path = anime._win_to_wsl(path)
    existing = Path(path)
    while not existing.exists():
        existing = existing.parent
    return existing.stat().st_dev


def _check_space(preferences, library_path, size, download_size=None):
    downloads = [preferences.get('save_path')]
    if preferences.get('temp_path_enabled'):
        downloads.append(preferences.get('temp_path'))
    volumes, free_by_volume = {}, {}
    for path in [*downloads, library_path]:
        free = _free_space(path)
        if free is None:
            raise ValueError('No se pudo verificar el espacio en uno de los discos de descarga/importación.')
        volume = _volume(path)
        free_by_volume[volume] = min(free, free_by_volume.get(volume, free))
        if path in downloads:
            volumes[volume] = size if download_size is None else download_size
    # Una copia adicional en biblioteca; un temporal en el mismo disco no duplica la descarga.
    library_volume = _volume(library_path)
    volumes[library_volume] = volumes.get(library_volume, 0) + size
    if any(free_by_volume[v] < required for v, required in volumes.items()):
        raise ValueError('Espacio insuficiente para descargar e importar la selección conservando el torrent.')


@media_batch_bp.route('/<token>/apply', methods=['POST'])
def apply(token):
    from api import media_batch_jobs as jobs
    try:
        with _lock, jobs.lock:
            offer = _offer(token)
            if 'metadata' not in offer:
                raise ValueError('Espera a que termine de cargar el contenido del paquete.')
            ids = (request.get_json(silent=True) or {}).get('selected_file_ids')
            if not isinstance(ids, list) or not ids or any(type(i) is not int for i in ids):
                raise ValueError('Selecciona al menos un episodio válido.')
            files = _inventory(offer['metadata'], offer['season'])
            selected = [f for f in files if f['id'] in set(ids)]
            if len(selected) != len(set(ids)) or any(f['other_series'] for f in selected):
                raise ValueError('Selecciona únicamente episodios identificables de esta temporada.')
            matches = _matches(offer, selected)
            info_hash = offer['hash']
            tag = 'animanga-cine-' + token
            existing = anime_batch._torrent_info(info_hash)
            if existing and tag not in anime_batch._tags(existing):
                previous = jobs._read().get(info_hash) or {}
                previous_tag = previous.get('tag', '')
                if not previous_tag.startswith('animanga-cine-') or previous_tag not in anime_batch._tags(existing):
                    raise ValueError('Este torrent ya existe en qBittorrent y no pertenece a una selección de Cine. No se modificará.')
                if previous.get('series_id') != offer['series_id']:
                    raise ValueError('El paquete está asociado a otra serie. No se modificará.')
                if previous.get('status') != 'imported' or previous.get('import_command'):
                    raise ValueError('El paquete tiene una selección pendiente. Termina o resuelve su importación en Descargas antes de elegir otra temporada.')
                tag = previous_tag
            preferences = _response(anime._q('get', '/app/preferences')).json()
            destination = existing.get('save_path') if existing else _download_destination(preferences)
            preferences = {**preferences, 'save_path': destination}
            series = media._get('sonarr', f"series/{offer['series_id']}")
            size = sum(f['size'] for f in selected)
            remaining = size
            if existing:
                _, current_files = anime_batch._raw_files(info_hash)
                if {int(f['index']): f['name'] for f in current_files} != {f['id']: f['name'] for f in files}:
                    raise ValueError('El inventario del torrent existente no coincide con el paquete. No se modificará.')
                remaining = sum(math.ceil(int(f['size']) * (1 - max(0, min(1, float(f.get('progress') or 0)))))
                                for f in current_files if int(f['index']) in ids)
            _check_space(preferences, series.get('path'), size, download_size=remaining)
            raw = _response(anime._q('post', '/torrents/saveMetadata', data={'source': offer['source']})).content
            from api.anime_torrent_content import read_torrent
            read_torrent(raw, info_hash)
            category = anime._q('post', '/torrents/createCategory', data={'category': 'animanga-cine', 'savePath': destination})
            if category.status_code not in (200, 204, 409):
                categories = _response(anime._q('get', '/torrents/categories')).json()
                if 'animanga-cine' not in categories:
                    raise RuntimeError('No se pudo preparar la categoría de descarga selectiva.')
            if not existing:
                _response(anime._q('post', '/torrents/add', data={
                    'stopped': 'true', 'paused': 'true', 'category': 'animanga-cine', 'tags': tag,
                    'savepath': destination, 'autoTMM': 'false',
                }, files={'torrents': ('selection.torrent', raw, 'application/x-bittorrent')}))
            # La API puede aceptar el alta antes de que su lista se actualice.
            for _ in range(20):
                info, actual = anime_batch._raw_files(info_hash)
                if info and actual:
                    break
                time.sleep(.1)
            else:
                raise RuntimeError('El alta sigue pendiente. El torrent no se iniciará.')
            if tag not in anime_batch._tags(info):
                raise RuntimeError('El torrent pertenece a otra operación; no se cambiará.')
            if str(info.get('state', '')).lower() not in ('stoppeddl', 'stoppedup', 'pauseddl', 'pausedup'):
                anime_batch._stop(info_hash)
                for _ in range(20):
                    info = anime_batch._torrent_info(info_hash)
                    if info and str(info.get('state', '')).lower() in ('stoppeddl', 'stoppedup', 'pauseddl', 'pausedup'):
                        break
                    time.sleep(.1)
                else:
                    raise RuntimeError('No se confirmó el estado detenido. El torrent no se iniciará.')
            names = {int(f['index']): f['name'] for f in actual}
            if names != {f['id']: f['name'] for f in files}:
                raise RuntimeError('El inventario cambió; se mantiene detenido.')
            all_ids, selected_ids = set(names), set(ids)
            anime_batch._priority(info_hash, sorted(all_ids - selected_ids), 0)
            anime_batch._priority(info_hash, sorted(selected_ids), 1)
            _, verified = anime_batch._raw_files(info_hash)
            priorities = {int(f['index']): int(f['priority']) for f in verified}
            if set(priorities) != all_ids or any((priorities[i] > 0) != (i in selected_ids) for i in all_ids):
                raise RuntimeError('No se confirmaron las prioridades; el torrent sigue detenido.')
            jobs.save_job(info_hash, {'series_id': offer['series_id'], 'season': offer['season'],
                'title': series['title'], 'release': offer['title'], 'files': matches, 'tag': tag,
                'status': 'downloading', 'size': size})
            jobs.start_worker()
            _response(anime._q('post', '/torrents/start', data={'hashes': info_hash}))
            del _offers[token]
            return jsonify(ok=True, hash=info_hash, selected_file_ids=sorted(selected_ids))
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    except Exception as exc:
        record_error('media', exc, op='batch_apply')
        return jsonify(error='No se pudo confirmar la selección. Cualquier torrent preparado queda detenido; revisa qBittorrent antes de reintentar.'), 502


@media_batch_bp.route('/jobs/<info_hash>/<action>', methods=['POST'])
def job_action(info_hash, action):
    from api import media_batch_jobs as jobs
    if not anime_batch._hash(info_hash) or action not in ('retry', 'cancel'):
        return jsonify(error='Acción no válida'), 400
    try:
        with jobs.lock:
            job = jobs._read().get(info_hash)
            if not job:
                return jsonify(error='Trabajo no encontrado'), 404
            if action == 'retry':
                if job['status'] != 'error':
                    return jsonify(error='El trabajo no necesita reintentarse'), 409
                job.update(status='downloading', error='')
                jobs.save_job(info_hash, job)
                jobs.start_worker()
            else:
                if jobs.import_is_running(job):
                    return jsonify(error='Sonarr todavía está copiando un episodio. Espera a que termine antes de cancelar.'), 409
                info = anime_batch._torrent_info(info_hash)
                if info and job['tag'] not in anime_batch._tags(info):
                    return jsonify(error='El torrent ya no pertenece a este trabajo'), 409
                job['status'] = 'cancelled'
                jobs.save_job(info_hash, job)
                if info:
                    _response(anime._q('post', '/torrents/delete', data={'hashes': info_hash, 'deleteFiles': 'true'}))
        return jsonify(ok=True)
    except Exception as exc:
        record_error('media', exc, op='batch_job_action')
        if action == 'cancel' and 'job' in locals() and job and job.get('status') == 'cancelled':
            job.update(status='cancel_error', error='La importación está detenida, pero no se pudo quitar el torrent. Reintenta cancelar.')
            jobs.save_job(info_hash, job)
        return jsonify(error='No se pudo completar la acción. Revisa el torrent en qBittorrent.'), 502

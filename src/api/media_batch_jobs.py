"""Importación persistida de selecciones de Cine; nunca mueve los originales sembrados."""
import threading
import time
from pathlib import Path

from api import anime_batch, media
from api.observability import record_error, thread_guard
from api.runtime import DATA_ROOT, read_json_safe, write_json_atomic

PATH = DATA_ROOT / 'media-batches.json'
lock = threading.RLock()
_worker = None
_ACTIVE = {'downloading', 'importing'}


def _read():
    return read_json_safe(PATH, {}, component='media')


def save_job(info_hash, job):
    with lock:
        jobs = _read()
        jobs[info_hash] = job
        write_json_atomic(PATH, jobs, keep_backup=True)


def queue_items():
    return [{'id': 'batch:' + h, 'app': 'sonarr', 'kind': 'series', 'title': j['title'],
                 'detail': f"Temporada {j['season']} · {len(j['files'])} archivos seleccionados" +
                           (f" · {j.get('imported_files', 0)}/{len(j['files'])} importados" if j['status'] == 'importing' else ''),
                 'release': j['release'], 'size': j['size'], 'pct': j.get('pct'),
                 'status': j['status'], 'state': j['status'], 'warning': j.get('error', ''), 'poster': '',
                 'tracked_state': j['status'], 'messages': [j['error']] if j.get('error') else [],
                 'download_id': h, 'series_id': j['series_id']}
                for h, j in _read().items() if j['status'] not in ('imported', 'cancelled')]


def import_is_running(job):
    pending = job.get('import_command')
    return bool(pending and media._get('sonarr', f"command/{pending['id']}").get('status')
                not in ('completed', 'failed', 'aborted', 'cancelled', 'orphaned'))


def cancel_for(series_id, season=None):
    with lock:
        jobs = _read()
        hashes = set()
        for h, job in jobs.items():
            if job['series_id'] == series_id and (season is None or job['season'] == season):
                if import_is_running(job):
                    raise RuntimeError('Sonarr todavía está copiando un episodio; espera a que termine antes de borrar archivos.')
                info = anime_batch._torrent_info(h)
                if info and job['tag'] not in anime_batch._tags(info):
                    raise RuntimeError('El torrent cambió de propietario; no se borrarán sus archivos.')
                job['status'] = 'cancelled'
                hashes.add(h)
        if hashes:
            write_json_atomic(PATH, jobs, keep_backup=True)
        return hashes


def _verify_import(job, file):
    episodes = {e['id']: e for e in media._get('sonarr', 'episode', seriesId=job['series_id'])}
    complete = True
    for eid in file['episode_ids']:
        episode = episodes.get(eid) or {}
        if not episode.get('hasFile'):
            complete = False
            continue
        details = media._get('sonarr', f"episodefile/{episode['episodeFileId']}")
        if details.get('size') != file['size'] or (details.get('sceneName') or '').casefold() != Path(file['name']).stem.casefold():
            raise RuntimeError('El episodio ya tiene otro archivo. No se reemplazará automáticamente.')
    return complete


def _tick(info_hash, job):
    info, raw = anime_batch._raw_files(info_hash)
    if not info:
        raise RuntimeError('El torrent ya no está en qBittorrent. No se importó ningún archivo pendiente.')
    if job['tag'] not in anime_batch._tags(info):
        raise RuntimeError('Cambió la asociación del torrent. No se importará automáticamente.')
    rows = {int(f['index']): f for f in raw}
    selected = {f['id'] for f in job['files']}
    if any(int(f.get('priority', 0)) > 0 and i not in selected for i, f in rows.items()):
        anime_batch._stop(info_hash)
        raise RuntimeError('La selección cambió fuera de la app; el torrent se detuvo para evitar otras temporadas.')
    for file in job['files']:
        row = rows.get(file['id']) or {}
        if row.get('name') != file['name'] or row.get('size') != file['size']:
            raise RuntimeError('El inventario del torrent cambió. No se importarán archivos distintos.')
    downloaded = sum(f['size'] * float(rows[f['id']].get('progress', 0)) for f in job['files'])
    job['pct'] = round(100 * downloaded / max(1, job['size']), 1)
    if any(float(rows[f['id']].get('progress', 0)) < 1 for f in job['files']):
        return
    job['status'] = 'importing'
    media._get('sonarr', f"series/{job['series_id']}")  # No resucitar una ficha eliminada.
    pending = job.get('import_command')
    if pending:
        pending_file = next(f for f in job['files'] if f['id'] == pending['file_id'])
        if not _verify_import(job, pending_file):
            state = media._get('sonarr', f"command/{pending['id']}")
            if state.get('status') not in ('completed', 'failed', 'aborted', 'cancelled', 'orphaned'):
                return
            if state.get('status') != 'completed' or not _verify_import(job, pending_file):
                raise RuntimeError('Sonarr no confirmó la importación del episodio. Los originales se conservan.')
        del job['import_command']
        save_job(info_hash, job)
    imported = 0
    for file in job['files']:
        if _verify_import(job, file):
            imported += 1
            job['imported_files'] = imported
            continue
        path = anime_batch._content_file(info, file['name'])
        if not path or not path.is_file() or path.stat().st_size != file['size']:
            raise RuntimeError('El archivo seleccionado no es accesible desde Sonarr o no tiene el tamaño esperado.')
        candidates = media._get('sonarr', 'manualimport', folder=str(path), filterExistingFiles='false')
        candidate = next((c for c in candidates if Path(c.get('path', '')).resolve() == path.resolve()), None)
        if not candidate:
            raise RuntimeError('Sonarr no pudo analizar el vídeo seleccionado. La descarga permanece intacta.')
        # Reprocesar la asociación explícita sin saltarse validaciones de Sonarr.
        processed = media._post('sonarr', 'manualimport', [{**candidate, 'seriesId': job['series_id'],
            'seasonNumber': job['season'], 'episodeIds': file['episode_ids']}])
        candidate = next((c for c in processed if c.get('path') == str(path)), None)
        if not candidate or candidate.get('rejections'):
            raise RuntimeError('Sonarr rechazó la importación del archivo seleccionado. Revisa su calidad y espacio disponible.')
        # También recuperar el estrecho intervalo entre aceptar el comando y guardar su ID.
        command = next((c for c in media._get('sonarr', 'command')
            if c.get('name') == 'ManualImport' and c.get('status') in ('queued', 'started', 'running')
            and any(f.get('path') == str(path) and f.get('episodeIds') == file['episode_ids']
                    for f in (c.get('body') or {}).get('files', []))), None)
        if not command:
            command = media._post('sonarr', 'command', {'name': 'ManualImport', 'importMode': 'copy', 'files': [{
                'path': str(path), 'folderName': path.parent.name, 'seriesId': job['series_id'],
                'episodeIds': file['episode_ids'], 'quality': candidate['quality'],
                'languages': candidate.get('languages') or [], 'releaseGroup': candidate.get('releaseGroup') or '',
            }]})
        job['import_command'] = {'id': command['id'], 'file_id': file['id']}
        save_job(info_hash, job)
        return
    job['status'] = 'imported'


def _run():
    global _worker
    while True:
        with lock:
            jobs = _read()
            active = [(h, j) for h, j in jobs.items() if j['status'] in _ACTIVE]
            if not active:
                # Bajo el mismo lock que start_worker: un alta concurrente arrancará otro hilo.
                _worker = None
                return
            for info_hash, job in active:
                previous = dict(job)
                try:
                    _tick(info_hash, job)
                except Exception as exc:
                    record_error('media', exc, op='batch_import', hash=info_hash)
                    job.update(status='error', error=str(exc))
                if previous != job:
                    write_json_atomic(PATH, jobs, keep_backup=True)
        time.sleep(15)


def start_worker():
    global _worker
    with lock:
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=thread_guard('media')(_run), name='cinema-batch-import', daemon=True)
            _worker.start()


def resume_jobs():
    with lock:
        if any(j['status'] in _ACTIVE for j in _read().values()):
            start_worker()

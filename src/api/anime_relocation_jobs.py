"""Single-worker relocation queue and restart recovery, scoped to the captured library."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
from threading import RLock
import re
import uuid
import time

from api.anime_file_usage import acquire_usage, release_usage, load_native_usage
from api.anime_storage import read_document, mutate_document

_lock = RLock()
_worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix='anime-move')
_jobs: dict[str, dict] = {}
_reservations: dict[str, str] = {}
_loaded: set[str] = set()


def _paths(job):
    return job['sources'] + [location['destination'] for location in job['locations']]


def _root(context):
    return Path(context['library_path']).resolve().parent / '_anime_moves'


def _cancelable(job):
    return (job['state'] in ('queued', 'copying', 'verifying') and not job.get('cancel_requested')
            and not any(torrent.get('stop_requested') for torrent in job['torrents'].values()))


def _public(job):
    # The worker owns mutable file manifests; public snapshots only read stable structure.
    fields = ('job_id', 'plan_id', 'anime_id', 'title', 'state', 'bytes', 'copied_bytes',
              'cancel_requested', 'error', 'remaining_bytes', 'freed_bytes', 'ended_at', 'created_at')
    result = {key: job[key] for key in fields if key in job}
    result.update(sources=list(job['sources']), destination=job['destination'],
                  can_cancel=_cancelable(job),
                  locations=[dict(location) for location in job['locations']],
                  files_total=len(job['files']), files_verified=sum(bool(file.get('verified')) for file in job['files']))
    return result


def recover_moves(context: dict, *, finished_since=None) -> list[dict]:
    from api import anime_relocation as moves
    root = _root(context)
    with _lock:
        if str(root) not in _loaded:
            if root.exists():
                ids = {match[1] for path in root.iterdir()
                       if (match := re.fullmatch(r'([a-f0-9]{32})\.json(?:\.bak)?', path.name))}
                for job_id in sorted(ids):
                    path = root / (job_id + '.json')
                    job = read_document(path if path.exists() else path.with_name(path.name + '.bak'))
                    if (job.get('job_id') != job_id or not isinstance(job.get('context'), dict)
                            or Path(job['context']['library_path']).resolve() != Path(context['library_path']).resolve()):
                        raise ValueError('El diario de traslado no pertenece a esta biblioteca')
                    if job['state'] not in ('done', 'cancelled', 'error'):
                        job['state'] = 'recovery_required'
                        # Reserve before exposing an unresolved publication; never resume deletion at startup.
                        _reservations[job['job_id']] = acquire_usage('anime_move', _paths(job), exclusive=True)
                        moves._save_job(job)
                    _jobs[job['job_id']] = job
            _loaded.add(str(root))
        return sorted([_public(job) for job in _jobs.values()
                       if (finished_since is None or job['state'] not in ('done', 'cancelled', 'error')
                           or job.get('ended_at', 0) > finished_since)
                       and _root(job['context']) == root], key=lambda job: job.get('created_at', 0))


def get_job(context: dict, job_id: str) -> dict:
    recover_moves(context)
    with _lock:
        job = _jobs.get(job_id)
        if not job or _root(job['context']) != _root(context):
            raise ValueError('No se encontró el traslado en esta biblioteca')
        return job


def start_move(plan: dict, confirmed_hashes: list[str]) -> dict:
    from api import anime_relocation as moves
    from api.runtime import MANGA_DIR, HIDDEN_MANGA_DIR
    shared = {key for key, torrent in plan['torrents'].items() if len(torrent['series']) > 1}
    if (any(not isinstance(key, str) for key in confirmed_hashes)
            or set(confirmed_hashes) != shared):
        raise ValueError('Se requiere confirmación explícita de todas las series del torrent compartido')
    with _lock:
        # Cross-library paths can coincide physically, so unknown native sessions always block.
        for root in {Path(MANGA_DIR), Path(HIDDEN_MANGA_DIR), Path(plan['context']['library_path']).parent}:
            load_native_usage(root / '_anime_moves' / '_native_usage.json')
        recover_moves(plan['context'])
        job = deepcopy(plan)
        job.update(job_id=uuid.uuid4().hex, state='queued', copied_bytes=0, cancel_requested=False, created_at=time.time())
        token = acquire_usage('anime_move', _paths(job), exclusive=True)
        try:
            moves.validate_move_plan(job)
            moves._save_job(job)
            _jobs[job['job_id']] = job
            _reservations[job['job_id']] = token
            _worker.submit(run_local_move, job)
        except Exception as error:
            _jobs.pop(job['job_id'], None)
            _reservations.pop(job['job_id'], None)
            release_usage(token)
            job.update(state='error', error=str(error))
            moves._save_job(job)
            raise
        return _public(job)


def run_local_move(job: dict) -> None:
    from api import anime_relocation as moves
    job.pop('error', None)
    try:
        if not all(file.get('verified') for file in job['files']):
            moves.prepare_local_copy(job, job=job, reserved=True)
        with _lock:
            if job.get('cancel_requested') or job['state'] == 'cancelled':
                if any(torrent.get('stop_requested') for torrent in job['torrents'].values()):
                    raise ValueError('No se puede cancelar un torrent cuya recuperación ya comenzó')
                job['state'] = 'cancelled'
                moves.discard_partial_copy(job)
                moves._save_job(job)
                return
            if job['torrents']:
                job['state'] = 'moving_torrent'
                moves._save_job(job)
        if job['torrents']:
            from api.anime_relocation_qbt import run_torrent_move
            for info_hash in job['torrents']:
                run_torrent_move(job, info_hash)
        with _lock:
            job['state'] = 'publishing'
            moves._save_job(job)
        moves.publish_local_copy(job)
        moves.clean_local_sources(job)
        if job['torrents']:
            from api.anime_relocation_qbt import restore_torrents
            restore_torrents(job)
            job['state'] = 'cleanup_pending' if job.get('cleanup_errors') else 'done'
        job['ended_at'] = time.time()
        moves._save_job(job)
    except Exception as error:
        # A library write may have succeeded before its journal acknowledgement.
        uncertain = any(torrent.get('stop_requested') for torrent in job['torrents'].values())
        state = 'recovery_required' if uncertain or job['state'] in ('publishing', 'cleaning') else 'error'
        job.update(state=state, error=str(error))
        moves._save_job(job)
    finally:
        with _lock:
            if job['state'] in ('done', 'cancelled', 'error', 'cleanup_pending'):
                token = _reservations.pop(job['job_id'], None)
                if token:
                    release_usage(token)


def cancel_move(context, job_id):
    with _lock:
        job = get_job(context, job_id)
        if not _cancelable(job):
            raise ValueError('El traslado está finalizando o ya terminó; no se puede cancelar')
        job['cancel_requested'] = True
        # Update only the cancellation field: do not race the worker's per-file journal.
        journal = _root(context) / (job_id + '.json')
        mutate_document(journal, lambda data: data.update(cancel_requested=True), sync_dir=True)
        return _public(job)


def retry_move(context, job_id):
    from api import anime_relocation as moves
    with _lock:
        job = get_job(context, job_id)
        if job['state'] not in ('error', 'cleanup_pending', 'recovery_required'):
            raise ValueError('Este traslado no necesita reintento')
        previous = job['state']
        cancel_requested = job.get('cancel_requested', False)
        had_reservation = job_id in _reservations
        if job_id not in _reservations:
            _reservations[job_id] = acquire_usage('anime_move', _paths(job), exclusive=True)
        try:
            if not all(file.get('verified') for file in job['files']):
                if not any(torrent.get('stop_requested') for torrent in job['torrents'].values()):
                    moves.discard_partial_copy(job)
                    moves.validate_move_plan(job)
            else:
                moves._verify_copies(job)
            uncertain = any(torrent.get('stop_requested') for torrent in job['torrents'].values())
            job.update(state='moving_torrent' if uncertain else 'queued', cancel_requested=False)
            moves._save_job(job)
            _worker.submit(run_local_move, job)
        except Exception as error:
            job.update(state=previous, cancel_requested=cancel_requested, error=str(error))
            try:
                moves._save_job(job)
            finally:
                if previous != 'recovery_required' and not had_reservation:
                    release_usage(_reservations.pop(job_id))
            raise
        return _public(job)


def get_anime_move_tasks(context, *, finished_since=None):
    return {job['job_id']: job for job in recover_moves(context, finished_since=finished_since)}


def recover_all_moves() -> None:
    """Restore normal/hidden file protection before the server accepts its first request."""
    from api.runtime import MANGA_DIR, HIDDEN_MANGA_DIR
    for mode, root in (('normal', MANGA_DIR), ('hidden', HIDDEN_MANGA_DIR)):
        root = Path(root).resolve()
        load_native_usage(root / '_anime_moves' / '_native_usage.json')
        recover_moves({'mode': mode, 'library_path': root / 'anime_library.json'})

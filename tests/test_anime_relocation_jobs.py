"""Real queue, filesystem and JSON integration; only external qBT discovery is stubbed."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from types import SimpleNamespace

import pytest

from api import anime, anime_relocation as moves, anime_relocation_jobs as jobs
from api import anime_file_usage as usage, runtime
from api.anime_storage import capture_storage_context, read_document
from api.runtime import write_json_atomic


@pytest.fixture
def queued_library(tmp_path, monkeypatch):
    source, other, destination = [tmp_path / name for name in ('source', 'other', 'destination')]
    for folder in (source, other, destination):
        folder.mkdir()
    (source / '1.mkv').write_bytes(b'episode-one')
    (source / '1.spa.ass').write_bytes(b'subtitles')
    (other / '2.mkv').write_bytes(b'episode-two')
    library, scanpaths = tmp_path / 'library.json', tmp_path / 'scanpaths.json'
    write_json_atomic(library, {'42': {'title': 'Test', 'local_path': str(source),
                                     'local_paths': [str(other)], 'positions': {'1': 100}}})
    write_json_atomic(scanpaths, {'paths': [], 'mappings': {str(source): '42', str(other): '42'}})
    monkeypatch.setattr(anime, '_lib_path', lambda: library)
    monkeypatch.setattr(anime, '_scanpaths_path', lambda: scanpaths)
    monkeypatch.setattr(anime, '_q', lambda *a, **kw: SimpleNamespace(json=lambda: [], raise_for_status=lambda: None))
    monkeypatch.setattr(runtime, 'MANGA_DIR', tmp_path / 'normal')
    monkeypatch.setattr(runtime, 'HIDDEN_MANGA_DIR', tmp_path / 'hidden')
    for name, value in (('_jobs', {}), ('_reservations', {}), ('_loaded', set())):
        monkeypatch.setattr(jobs, name, value)
    monkeypatch.setattr(usage, '_entries', {})
    futures = []
    class ObservedWorker(ThreadPoolExecutor):
        def submit(self, function, *args, **kwargs):
            future = super().submit(function, *args, **kwargs)
            futures.append(future)
            return future
    with ObservedWorker(max_workers=1) as worker:
        monkeypatch.setattr(jobs, '_worker', worker)
        yield capture_storage_context(), source, other, destination, futures, worker


def test_real_queue_moves_selected_disk_and_releases_reservation(queued_library):
    context, source, other, destination, futures, worker = queued_library
    plan = moves.build_move_plan(context, '42', [str(source)], str(destination))
    started = jobs.start_move(plan, [])
    futures[-1].result(timeout=10)
    job = jobs.get_job(context, started['job_id'])
    assert job['state'] == 'done'
    row = read_document(context['library_path'])['42']
    assert row['positions'] == {'1': 100}
    assert row['local_paths'] == [str(other)]
    assert (Path(row['local_path']) / '1.mkv').read_bytes() == b'episode-one'
    assert (Path(row['local_path']) / '1.spa.ass').read_bytes() == b'subtitles'
    assert not source.exists()
    assert (other / '2.mkv').read_bytes() == b'episode-two'
    assert jobs.get_anime_move_tasks(context)[job['job_id']]['state'] == 'done'
    assert jobs.get_anime_move_tasks(context, finished_since=job['ended_at'] + 1) == {}
    assert jobs.get_job(context, job['job_id'])['state'] == 'done'
    assert not usage._entries


def test_queued_cancel_protects_source_and_never_publishes(queued_library):
    context, source, other, destination, futures, worker = queued_library
    gate = Event()
    worker.submit(gate.wait, 10)
    try:
        started = jobs.start_move(moves.build_move_plan(context, '42', [str(source)], str(destination)), [])
        with pytest.raises(ValueError, match='ocupados'):
            usage.acquire_usage('player', [source / '1.mkv'])
        jobs.cancel_move(context, started['job_id'])
    finally:
        gate.set()
    futures[-1].result(timeout=10)
    assert jobs.get_job(context, started['job_id'])['state'] == 'cancelled'
    assert (source / '1.mkv').read_bytes() == b'episode-one'
    assert read_document(context['library_path'])['42']['local_path'] == str(source)
    assert not usage._entries


def test_partial_publication_keeps_reservation_until_retry(queued_library, monkeypatch):
    context, source, other, destination, futures, worker = queued_library
    original = moves.mutate_document
    def interrupt(path, change, **kwargs):
        if Path(path) == context['scanpaths_path']:
            raise OSError('interrupted publication')
        return original(path, change, **kwargs)
    monkeypatch.setattr(moves, 'mutate_document', interrupt)
    started = jobs.start_move(moves.build_move_plan(context, '42', [str(source)], str(destination)), [])
    futures[-1].result(timeout=10)
    assert jobs.get_job(context, started['job_id'])['state'] == 'recovery_required'
    assert (source / '1.mkv').exists()
    with pytest.raises(ValueError, match='ocupados'):
        usage.acquire_usage('player', [source / '1.mkv'])
    monkeypatch.setattr(moves, 'mutate_document', original)
    jobs.retry_move(context, started['job_id'])
    futures[-1].result(timeout=10)
    assert jobs.get_job(context, started['job_id'])['state'] == 'done'
    assert not usage._entries


def test_cleanup_pending_can_retry_without_copying_again(queued_library, monkeypatch):
    context, source, other, destination, futures, worker = queued_library
    original = Path.unlink
    def locked(path, *args, **kwargs):
        if path == source / '1.mkv':
            raise PermissionError('locked original')
        return original(path, *args, **kwargs)
    monkeypatch.setattr(Path, 'unlink', locked)
    started = jobs.start_move(moves.build_move_plan(context, '42', [str(source)], str(destination)), [])
    futures[-1].result(timeout=10)
    job = jobs.get_job(context, started['job_id'])
    assert job['state'] == 'cleanup_pending'
    assert job['remaining_bytes'] == len(b'episode-one')
    final = Path(job['files'][0]['destination'])
    before = final.stat().st_ino
    monkeypatch.setattr(Path, 'unlink', original)
    jobs.retry_move(context, started['job_id'])
    futures[-1].result(timeout=10)
    assert jobs.get_job(context, started['job_id'])['state'] == 'done'
    assert final.stat().st_ino == before
    assert not source.exists()


def test_failed_submission_does_not_leave_a_queued_journal(queued_library):
    context, source, other, destination, futures, worker = queued_library
    worker.shutdown(wait=True)
    with pytest.raises(RuntimeError):
        jobs.start_move(moves.build_move_plan(context, '42', [str(source)], str(destination)), [])
    journals = list((context['library_path'].parent / '_anime_moves').glob('*.json'))
    assert len(journals) == 1
    assert read_document(journals[0])['state'] == 'error'
    assert not usage._entries
    assert (source / '1.mkv').exists()


def test_cancel_request_survives_a_backend_restart(queued_library):
    context, source, other, destination, futures, worker = queued_library
    gate = Event()
    worker.submit(gate.wait, 10)
    try:
        started = jobs.start_move(moves.build_move_plan(context, '42', [str(source)], str(destination)), [])
        jobs.cancel_move(context, started['job_id'])
        path = context['library_path'].parent / '_anime_moves' / (started['job_id'] + '.json')
        assert read_document(path)['cancel_requested'] is True
    finally:
        gate.set()


def test_discard_never_removes_the_only_remaining_copy(queued_library):
    context, source, other, destination, futures, worker = queued_library
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(source)], str(destination)))
    (source / '1.mkv').unlink()
    final = Path(job['files'][0]['destination'])
    with pytest.raises((ValueError, OSError)):
        moves.discard_partial_copy(job)
    assert final.read_bytes() == b'episode-one'


def test_backup_only_journal_is_recovered_and_reserved(queued_library):
    context, source, other, destination, futures, worker = queued_library
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(source)], str(destination)))
    job['state'] = 'publishing'
    moves._save_job(job)
    path = context['library_path'].parent / '_anime_moves' / (job['job_id'] + '.json')
    path.rename(path.with_name(path.name + '.bak'))
    tasks = jobs.recover_moves(context)
    assert tasks[0]['state'] == 'recovery_required'
    with pytest.raises(ValueError, match='ocupados'):
        usage.acquire_usage('player', [source / '1.mkv'])


def test_startup_recovers_both_library_roots_before_file_access(queued_library, monkeypatch):
    context, source, other, destination, futures, worker = queued_library
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(source)], str(destination)))
    library = context['library_path'].with_name('anime_library.json')
    context['library_path'].rename(library)
    job['context']['library_path'] = str(library)
    job['state'] = 'publishing'
    moves._save_job(job)
    monkeypatch.setattr(runtime, 'HIDDEN_MANGA_DIR', library.parent)
    jobs.recover_all_moves()
    with pytest.raises(ValueError, match='ocupados'):
        usage.acquire_usage('first-request-player', [source / '1.mkv'])
    assert not jobs.get_anime_move_tasks({'library_path': runtime.MANGA_DIR / 'anime_library.json'})


def test_public_snapshot_does_not_iterate_mutating_file_metadata(queued_library):
    context, source, other, destination, futures, worker = queued_library
    job = moves.build_move_plan(context, '42', [str(source)], str(destination))
    job.update(job_id='a' * 32, state='copying', copied_bytes=0)
    class ConcurrentMetadata(dict):
        def items(self):
            for key, value in super().items():
                yield key, value
                self['verified'] = True  # reproduces a worker adding a key during deepcopy
    job['files'][0] = ConcurrentMetadata(job['files'][0])
    snapshot = jobs._public(job)
    assert snapshot['state'] == 'copying'
    assert snapshot['files_total'] == 2
    assert 'files' not in snapshot


def test_retry_submission_failure_keeps_recoverable_state(queued_library):
    context, source, other, destination, futures, worker = queued_library
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(source)], str(destination)))
    job['state'] = 'error'
    moves._save_job(job)
    jobs._jobs[job['job_id']] = job
    jobs._loaded.add(str(context['library_path'].parent / '_anime_moves'))
    worker.shutdown(wait=True)
    with pytest.raises(RuntimeError):
        jobs.retry_move(context, job['job_id'])
    assert job['state'] == 'error'
    assert not usage._entries
    assert (source / '1.mkv').exists()


def test_http_flow_moves_files_and_rejects_late_cancel(queued_library):
    from flask import Flask
    context, source, other, destination, futures, worker = queued_library
    app = Flask(__name__)
    app.register_blueprint(moves.anime_relocation_bp, url_prefix='/api/anime/relocation')
    client = app.test_client()
    response = client.post('/api/anime/relocation/plans', json={
        'anime_id': '42', 'sources': [str(source)], 'destination': str(destination)})
    assert response.status_code == 200
    assert (source / '1.mkv').exists()
    plan_id = response.json['plan_id']
    started = client.post(f'/api/anime/relocation/plans/{plan_id}/start', json={})
    assert started.status_code == 202
    job_id = started.json['job_id']
    futures[-1].result(timeout=10)
    assert client.get(f'/api/anime/relocation/jobs/{job_id}').json['state'] == 'done'
    assert client.post(f'/api/anime/relocation/jobs/{job_id}/cancel', json={}).status_code == 409
    assert client.post(f'/api/anime/relocation/plans/{plan_id}/start', json={}).status_code == 404
    assert (other / '2.mkv').exists()


def test_http_plan_cannot_start_in_another_library(queued_library, monkeypatch):
    from flask import Flask
    context, source, other, destination, futures, worker = queued_library
    app = Flask(__name__)
    app.register_blueprint(moves.anime_relocation_bp, url_prefix='/api/anime/relocation')
    client = app.test_client()
    planned = client.post('/api/anime/relocation/plans', json={
        'anime_id': '42', 'sources': [str(source)], 'destination': str(destination)}).json
    hidden = destination / 'hidden' / 'anime_library.json'
    monkeypatch.setattr(anime, '_lib_path', lambda: hidden)
    assert client.post(f"/api/anime/relocation/plans/{planned['plan_id']}/start", json={}).status_code == 404
    assert not hidden.exists()
    assert not futures
    assert (source / '1.mkv').exists()


def test_failed_mapping_directory_sync_prevents_original_cleanup(queued_library, monkeypatch):
    import os
    import stat
    context, source, other, destination, futures, worker = queued_library
    config = destination / 'config'
    config.mkdir()
    mapped = config / 'scanpaths.json'
    context['scanpaths_path'].rename(mapped)
    context['scanpaths_path'] = mapped
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(source)], str(destination)))
    original = os.fsync
    def failed_sync(descriptor):
        if (stat.S_ISDIR(os.fstat(descriptor).st_mode)
                and Path(os.readlink(f'/proc/self/fd/{descriptor}')) == config):
            raise OSError('mapping directory persistence failed')
        return original(descriptor)
    monkeypatch.setattr(os, 'fsync', failed_sync)
    with pytest.raises(OSError, match='persistence'):
        moves.publish_local_copy(job)
    assert job.get('library_published')
    assert not job.get('mappings_published')
    assert (source / '1.mkv').read_bytes() == b'episode-one'
    assert (source / '1.spa.ass').read_bytes() == b'subtitles'


def test_worker_journal_obeys_the_cancellation_write_lock(queued_library):
    from api.anime_storage import _document_lock
    context, source, other, destination, futures, worker = queued_library
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(source)], str(destination)))
    journal = context['library_path'].parent / '_anime_moves' / (job['job_id'] + '.json')
    job['state'] = 'copying'
    started, finished = Event(), Event()
    def write():
        started.set()
        try:
            moves._save_job(job)
        finally:
            finished.set()
    with ThreadPoolExecutor(max_workers=1) as thread:
        with _document_lock(journal):
            result = thread.submit(write)
            assert started.wait(2)
            assert not finished.wait(.1), 'worker bypassed the cancellation journal lock'
            assert read_document(journal)['state'] == 'verifying'
        result.result(timeout=10)
    assert read_document(journal)['state'] == 'copying'

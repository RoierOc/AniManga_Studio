"""Preflight must describe an exact move without changing the user's files."""
from pathlib import Path
from types import SimpleNamespace

import pytest

from api import anime, anime_relocation as moves
from api.anime_storage import capture_storage_context, read_document
from api.runtime import write_json_atomic


def test_verified_copy_preserves_originals_until_publication(folders):
    context, first, second, destination = folders
    plan = moves.build_move_plan(context, '42', [str(first)], str(destination))
    job = moves.prepare_local_copy(plan)
    assert job['state'] == 'verifying'
    assert all(Path(file['source']).exists() for file in job['files'])
    assert all(Path(file['destination']).read_bytes() == Path(file['source']).read_bytes()
               for file in job['files'])
    assert read_document(context['library_path'])['42']['local_path'] == str(first)


def test_copy_failure_preserves_originals(folders, monkeypatch):
    context, first, second, destination = folders
    plan = moves.build_move_plan(context, '42', [str(first)], str(destination))
    monkeypatch.setattr(moves, '_digest', lambda path: 'invalid-destination')
    with pytest.raises(ValueError, match='verificación'):
        moves.prepare_local_copy(plan)
    assert (first / '1.mkv').read_bytes() == b'original-one'
    assert read_document(context['library_path'])['42']['local_path'] == str(first)


def test_publication_preserves_other_disk_and_new_progress(folders):
    context, first, second, destination = folders
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(first)], str(destination)))
    data = read_document(context['library_path'])
    data['42']['positions']['1'] = 500
    write_json_atomic(context['library_path'], data)
    moves.publish_local_copy(job)
    row = read_document(context['library_path'])['42']
    assert row['local_path'] == job['locations'][0]['destination']
    assert row['local_paths'] == [str(second)]
    assert row['positions']['1'] == 500
    assert read_document(context['scanpaths_path'])['mappings'][row['local_path']] == '42'
    assert (first / '1.mkv').exists()


def test_interrupted_publication_can_resume_without_losing_original(folders, monkeypatch):
    context, first, second, destination = folders
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(first)], str(destination)))
    original = moves.mutate_document
    def fail_scanpaths(path, change, **kwargs):
        if Path(path) == context['scanpaths_path']:
            raise OSError('interrupted write')
        return original(path, change, **kwargs)
    monkeypatch.setattr(moves, 'mutate_document', fail_scanpaths)
    with pytest.raises(OSError):
        moves.publish_local_copy(job)
    assert (first / '1.mkv').exists()
    monkeypatch.setattr(moves, 'mutate_document', original)
    moves.publish_local_copy(job)
    moves.publish_local_copy(job)
    assert job['state'] == 'cleaning'
    assert read_document(context['library_path'])['42']['local_paths'] == [str(second)]


def test_cleanup_removes_only_verified_manifest_files(folders):
    context, first, second, destination = folders
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(first)], str(destination)))
    moves.publish_local_copy(job)
    moves.clean_local_sources(job)
    assert job['state'] == 'done'
    assert (first / 'unrelated.txt').read_bytes() == b'keep'
    assert (second / '2.mkv').exists()
    assert all(not Path(file['source']).exists() for file in job['files'])
    moves.clean_local_sources(job)
    assert job['state'] == 'done'


def test_cleanup_failure_never_claims_freed_space(folders, monkeypatch):
    context, first, second, destination = folders
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(first)], str(destination)))
    moves.publish_local_copy(job)
    original = Path.unlink
    def refuse(path, *args, **kwargs):
        if path == first / '1.mkv':
            raise PermissionError('file locked')
        return original(path, *args, **kwargs)
    monkeypatch.setattr(Path, 'unlink', refuse)
    moves.clean_local_sources(job)
    assert job['state'] == 'cleanup_pending'
    assert (first / '1.mkv').exists()
    assert job['remaining_bytes'] == len(b'original-one')


def test_cancel_before_copy_keeps_library_and_sources(folders):
    context, first, second, destination = folders
    plan = moves.build_move_plan(context, '42', [str(first)], str(destination))
    job = dict(plan, job_id='a' * 32, state='queued', copied_bytes=0, cancel_requested=True)
    moves.prepare_local_copy(plan, job=job)
    assert job['state'] == 'cancelled'
    assert (first / '1.mkv').exists()
    assert read_document(context['library_path'])['42']['local_path'] == str(first)


def test_cancel_after_copy_discards_only_owned_copies(folders):
    from api.anime_relocation_jobs import run_local_move
    context, first, second, destination = folders
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(first)], str(destination)))
    job['cancel_requested'] = True
    run_local_move(job)
    assert job['state'] == 'cancelled'
    assert all(not Path(file['destination']).exists() for file in job['files'])
    assert all(Path(file['source']).exists() for file in job['files'])


def test_changed_source_before_publication_is_preserved(folders):
    context, first, second, destination = folders
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(first)], str(destination)))
    (first / '1.mkv').write_bytes(b'new-original')
    with pytest.raises(ValueError, match='origen cambió'):
        moves.publish_local_copy(job)
    assert read_document(context['library_path'])['42']['local_path'] == str(first)
    assert (first / '1.mkv').read_bytes() == b'new-original'


def test_destination_created_during_copy_is_never_overwritten(folders, monkeypatch):
    context, first, second, destination = folders
    plan = moves.build_move_plan(context, '42', [str(first)], str(destination))
    original = moves._digest
    final = Path(plan['files'][0]['destination'])
    def competing_writer(path):
        result = original(path)
        if path.name.endswith('.tmp') and not final.exists():
            final.write_bytes(b'third-party-file')
        return result
    monkeypatch.setattr(moves, '_digest', competing_writer)
    with pytest.raises(FileExistsError):
        moves.prepare_local_copy(plan)
    assert final.read_bytes() == b'third-party-file'
    assert all(Path(file['source']).exists() for file in plan['files'])


def test_recovery_is_scoped_idempotent_and_never_deletes(folders):
    from api import anime_relocation_jobs as jobs
    from api.anime_file_usage import release_usage
    context, first, second, destination = folders
    job = moves.prepare_local_copy(moves.build_move_plan(context, '42', [str(first)], str(destination)))
    job['state'] = 'publishing'
    moves._save_job(job)
    try:
        result = jobs.recover_moves(context)
        again = jobs.recover_moves(context)
        assert result[0]['state'] == 'recovery_required'
        assert result == again
        assert len([key for key in jobs._reservations if key == job['job_id']]) == 1
        other = dict(context, library_path=destination / 'hidden' / 'library.json')
        assert jobs.recover_moves(other) == []
        assert (first / '1.mkv').exists()
    finally:
        token = jobs._reservations.pop(job['job_id'], None)
        if token:
            release_usage(token)
        jobs._jobs.pop(job['job_id'], None)


@pytest.fixture
def folders(tmp_path, monkeypatch):
    first, second, destination = [tmp_path / name for name in ('disk-a/show', 'disk-b/show', 'target')]
    for folder in (first, second, destination):
        folder.mkdir(parents=True)
    (first / '1.mkv').write_bytes(b'original-one')
    (first / '1.a4k.mkv').write_bytes(b'baked-one')
    (first / '1.spa.ass').write_bytes(b'subtitle')
    (first / 'unrelated.txt').write_bytes(b'keep')
    (second / '2.mkv').write_bytes(b'original-two')
    library = tmp_path / 'library.json'
    scanpaths = tmp_path / 'scanpaths.json'
    write_json_atomic(library, {'42': {'title': 'Test', 'local_path': str(first),
                                     'local_paths': [str(second)], 'positions': {'1': 100}}})
    write_json_atomic(scanpaths, {'paths': [], 'mappings': {str(first): '42', str(second): '42'}})
    monkeypatch.setattr(anime, '_lib_path', lambda: library)
    monkeypatch.setattr(anime, '_scanpaths_path', lambda: scanpaths)
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: SimpleNamespace(json=lambda: [], raise_for_status=lambda: None))
    return capture_storage_context(), first, second, destination


def test_plan_keeps_unselected_location(folders):
    context, first, second, destination = folders
    plan = moves.build_move_plan(context, '42', [str(first)], str(destination))
    assert set(Path(file['source']).name for file in plan['files']) == {'1.mkv', '1.a4k.mkv', '1.spa.ass'}
    assert plan['excluded'] == [str(first / 'unrelated.txt')]
    assert plan['sources'] == [str(first)]
    assert read_document(context['library_path'])['42']['local_paths'] == [str(second)]
    assert not list(destination.iterdir())


def test_windows_names_and_collision(folders):
    context, first, second, destination = folders
    (destination / 'Test' / 'SHOW').mkdir(parents=True)
    plan = moves.build_move_plan(context, '42', [str(first), str(second)], str(destination))
    roots = [row['destination'] for row in plan['locations']]
    assert len(set(path.casefold() for path in roots)) == 2
    assert all(Path(path).name.casefold() != 'show' for path in roots)
    assert all(Path(path).is_relative_to(destination) for path in roots)


def test_shared_folder_preserves_unowned_files(folders):
    context, first, second, destination = folders
    data = read_document(context['library_path'])
    data['7'] = {'title': 'Other', 'local_path': str(first)}
    write_json_atomic(context['library_path'], data)
    with pytest.raises(ValueError, match='compartida'):
        moves.build_move_plan(context, '42', [str(first)], str(destination))
    assert (first / 'unrelated.txt').read_bytes() == b'keep'


def test_escape_and_nested_destination_rejected(folders, tmp_path):
    context, first, second, destination = folders
    nested = first / 'nested'
    nested.mkdir()
    with pytest.raises(ValueError):
        moves.build_move_plan(context, '42', [str(first)], str(nested))
    outside = tmp_path / 'outside.mkv'
    outside.write_bytes(b'outside')
    (first / 'escaped.mkv').symlink_to(outside)
    with pytest.raises(ValueError):
        moves.build_move_plan(context, '42', [str(first)], str(destination))


def test_qbt_failure_never_becomes_local(folders, monkeypatch):
    context, first, second, destination = folders
    def fail(*args, **kwargs):
        raise ConnectionError('qbt unavailable')
    monkeypatch.setattr(anime, '_q', fail)
    with pytest.raises(OSError):
        moves.build_move_plan(context, '42', [str(first)], str(destination))
    assert (first / '1.mkv').read_bytes() == b'original-one'


def test_plan_revalidation_rejects_changed_original(folders):
    context, first, second, destination = folders
    plan = moves.build_move_plan(context, '42', [str(first)], str(destination))
    (first / '1.mkv').write_bytes(b'changed')
    with pytest.raises(ValueError):
        moves.validate_move_plan(plan)


def test_plan_revalidation_rejects_new_files_and_destination_symlink(folders, tmp_path):
    context, first, second, destination = folders
    plan = moves.build_move_plan(context, '42', [str(first)], str(destination))
    (first / 'new.mkv').write_bytes(b'new')
    with pytest.raises(ValueError):
        moves.validate_move_plan(plan)
    (first / 'new.mkv').unlink()
    outside = tmp_path / 'outside'
    outside.mkdir()
    (destination / 'Test').symlink_to(outside, target_is_directory=True)
    with pytest.raises(ValueError):
        moves.validate_move_plan(plan)

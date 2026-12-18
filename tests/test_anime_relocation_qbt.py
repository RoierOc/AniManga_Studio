"""Only qBittorrent may move its data; HTTP acceptance is not completion."""
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace

import pytest

from api import anime, anime_relocation as moves, anime_relocation_jobs as jobs
from api.anime_storage import read_document
from api.runtime import write_json_atomic


@pytest.fixture
def torrent(tmp_path, monkeypatch):
    root, target = tmp_path / 'old' / 'Pack', tmp_path / 'new'
    root.mkdir(parents=True)
    target.mkdir()
    (root / '1.mkv').write_bytes(b'episode-one')
    (root / '1.spa.ass').write_bytes(b'local-subtitle')
    (root / 'readme.txt').write_bytes(b'torrent-text')
    info_hash = 'a' * 40
    library, scanpaths = tmp_path / 'library.json', tmp_path / 'scanpaths.json'
    write_json_atomic(library, {'42': {'title': 'Show', 'local_path': str(root),
        'episodes': {'1': {'info_hash': info_hash, 'file_index': 0, 'relative_path': 'Pack/1.mkv'}},
        'positions': {'1': 80}}})
    write_json_atomic(scanpaths, {'mappings': {str(root): '42'}})
    rows = [{'index': 0, 'name': 'Pack/1.mkv', 'size': 11, 'progress': 1, 'priority': 1},
            {'index': 1, 'name': 'Pack/readme.txt', 'size': 12, 'progress': 1, 'priority': 1}]
    state = {'hash': info_hash, 'save_path': str(root.parent), 'content_path': str(root),
             'state': 'stoppedUP', 'auto_tmm': False}
    calls = []
    def request(method, endpoint, **kwargs):
        calls.append((method, endpoint, kwargs))
        if endpoint == '/torrents/info':
            value = [deepcopy(state)]
        elif endpoint == '/torrents/files':
            value = deepcopy(rows)
        elif endpoint == '/app/webapiVersion':
            value = '2.15.1'
        elif endpoint == '/torrents/stop':
            state['state'] = 'stoppedUP'
            value = None
        elif endpoint == '/torrents/start':
            state['state'] = 'uploading'
            value = None
        elif endpoint == '/torrents/setLocation':
            dest = Path(kwargs['data']['location'])
            if not state.get('stall'):
                for row in rows:
                    old = Path(state['save_path']) / row['name']
                    new = dest / row['name']
                    new.parent.mkdir(parents=True, exist_ok=True)
                    old.rename(new)
                state.update(save_path=str(dest), content_path=str(dest / 'Pack'))
            value = None
        else:
            raise AssertionError(endpoint)
        return SimpleNamespace(json=lambda: value, text=str(value), raise_for_status=lambda: None)
    monkeypatch.setattr(anime, '_q', request)
    monkeypatch.setattr(anime, '_video_to_win', lambda path: path)
    return {'library_path': str(library), 'scanpaths_path': str(scanpaths), 'mode': 'normal'}, root, target, state, calls


def test_paused_torrent_and_local_sidecar_move_separately(torrent):
    context, root, target, state, calls = torrent
    plan = moves.build_move_plan(context, '42', [str(root)], str(target))
    job = dict(plan, job_id='b' * 32, state='queued', copied_bytes=0, cancel_requested=False)
    jobs.run_local_move(job)
    assert job['state'] == 'done', job.get('error')
    final = Path(read_document(Path(context['library_path']))['42']['local_path'])
    assert (final / '1.mkv').read_bytes() == b'episode-one'
    assert (final / '1.spa.ass').read_bytes() == b'local-subtitle'
    assert (final / 'readme.txt').read_bytes() == b'torrent-text'
    assert not (root / '1.mkv').exists()
    assert not (root / '1.spa.ass').exists()
    assert state['state'] == 'stoppedUP'
    assert not any(endpoint == '/torrents/start' for _, endpoint, _ in calls)


def test_http_acceptance_is_not_completion(torrent, monkeypatch):
    from api import anime_relocation_qbt as qbt
    context, root, target, state, calls = torrent
    plan = moves.build_move_plan(context, '42', [str(root)], str(target))
    state['stall'] = True
    monkeypatch.setattr(qbt, 'MOVE_TIMEOUT', 0)
    job = dict(plan, job_id='c' * 32, state='queued', copied_bytes=0, cancel_requested=False)
    jobs.run_local_move(job)
    assert job['state'] == 'recovery_required'
    assert (root / '1.mkv').exists()
    assert read_document(Path(context['library_path']))['42']['local_path'] == str(root)


def test_auto_management_blocks_move(torrent):
    context, root, target, state, _ = torrent
    state['auto_tmm'] = True
    with pytest.raises(ValueError, match='automática'):
        moves.build_move_plan(context, '42', [str(root)], str(target))


def test_unknown_video_ownership_blocks_whole_torrent(torrent):
    context, root, target, state, _ = torrent
    data = read_document(Path(context['library_path']))
    data['42']['episodes'] = {}
    write_json_atomic(context['library_path'], data)
    with pytest.raises(ValueError):
        moves.build_move_plan(context, '42', [str(root)], str(target))


def test_legacy_torrent_registered_at_parent_can_move(torrent):
    context, root, target, state, calls = torrent
    data = read_document(Path(context['library_path']))
    data['42'].update(local_path=str(root.parent), total_episodes=1,
                      episodes={'1': {'info_hash': state['hash']}})
    write_json_atomic(context['library_path'], data)
    plan = moves.build_move_plan(context, '42', [str(root.parent)], str(target))
    assert plan['torrents'][state['hash']]['series'][0]['id'] == '42'
    assert any(file.get('hash') == state['hash'] for file in plan['files'])
    assert all(method == 'get' for method, _, _ in calls)
    job = dict(plan, job_id='9' * 32, state='queued', copied_bytes=0, cancel_requested=False)
    jobs.run_local_move(job)
    assert job['state'] == 'done', job.get('error')
    final = Path(read_document(Path(context['library_path']))['42']['local_path'])
    assert (final / 'Pack' / '1.mkv').read_bytes() == b'episode-one'
    assert (final / 'Pack' / '1.spa.ass').read_bytes() == b'local-subtitle'


def test_granular_torrent_does_not_use_legacy_fallback(torrent):
    context, root, target, state, _ = torrent
    data = read_document(Path(context['library_path']))
    data['42'].update(total_episodes=1,
                      episodes={'1': {'info_hash': state['hash'], 'file_index': 99}})
    write_json_atomic(context['library_path'], data)
    with pytest.raises(ValueError, match='asociación verificable'):
        moves.build_move_plan(context, '42', [str(root)], str(target))


@pytest.mark.parametrize('filename', ['unknown.mkv', '02.mkv'])
def test_legacy_torrent_rejects_unverified_episode(torrent, filename):
    context, root, target, state, _ = torrent
    (root / '1.mkv').rename(root / filename)
    data = read_document(Path(context['library_path']))
    data['42'].update(total_episodes=1, episodes={'1': {'info_hash': state['hash']}})
    write_json_atomic(context['library_path'], data)
    request = anime._q
    def files(method, endpoint, **kwargs):
        response = request(method, endpoint, **kwargs)
        if endpoint == '/torrents/files':
            rows = response.json()
            rows[0]['name'] = 'Pack/' + filename
            return SimpleNamespace(json=lambda: rows, raise_for_status=lambda: None)
        return response
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(anime, '_q', files)
        with pytest.raises(ValueError, match='asociación verificable'):
            moves.build_move_plan(context, '42', [str(root)], str(target))


def test_shared_torrent_requires_explicit_confirmation(torrent):
    context, root, target, state, _ = torrent
    data = read_document(Path(context['library_path']))
    data['7'] = {'title': 'Other season', 'local_path': str(root), 'episodes': deepcopy(data['42']['episodes'])}
    write_json_atomic(context['library_path'], data)
    plan = moves.build_move_plan(context, '42', [str(root)], str(target))
    assert set(plan['bindings']) == {'42', '7'}
    with pytest.raises(ValueError, match='confirmación'):
        jobs.start_move(plan, [])


def test_resume_after_publication_only_for_previously_running_torrent(torrent):
    context, root, target, state, _ = torrent
    state['state'] = 'uploading'
    plan = moves.build_move_plan(context, '42', [str(root)], str(target))
    job = dict(plan, job_id='d' * 32, state='queued', copied_bytes=0, cancel_requested=False)
    jobs.run_local_move(job)
    assert job['state'] == 'done', job.get('error')
    assert state['state'] == 'uploading'


def test_retry_after_stop_timeout_reuses_verified_local_sidecar(torrent, monkeypatch):
    context, root, target, state, _ = torrent
    plan = moves.build_move_plan(context, '42', [str(root)], str(target))
    job = dict(plan, job_id='e' * 32, state='queued', copied_bytes=0, cancel_requested=False)
    request = anime._q
    def timeout(method, endpoint, **kwargs):
        if endpoint == '/torrents/stop':
            raise TimeoutError('remote pause timeout')
        return request(method, endpoint, **kwargs)
    monkeypatch.setattr(anime, '_q', timeout)
    jobs.run_local_move(job)
    assert job['state'] == 'recovery_required'
    monkeypatch.setattr(anime, '_q', request)
    jobs.run_local_move(job)
    assert job['state'] == 'done', job.get('error')
    assert (Path(job['locations'][0]['destination']) / '1.spa.ass').read_bytes() == b'local-subtitle'


def test_queued_recovery_cannot_abandon_already_moved_torrent(torrent, monkeypatch):
    context, root, target, state, _ = torrent
    plan = moves.build_move_plan(context, '42', [str(root)], str(target))
    job = dict(plan, job_id='f' * 32, state='queued', copied_bytes=0, cancel_requested=False)
    publish = moves.publish_local_copy
    monkeypatch.setattr(moves, 'publish_local_copy', lambda job: (_ for _ in ()).throw(OSError('publish failed')))
    jobs.run_local_move(job)
    assert job['state'] == 'recovery_required'
    job.update(state='queued')
    monkeypatch.setattr(jobs, 'get_job', lambda *_: job)
    with pytest.raises(ValueError, match='cancelar'):
        jobs.cancel_move(context, job['job_id'])
    monkeypatch.setattr(moves, 'publish_local_copy', publish)
    jobs.run_local_move(job)
    assert job['state'] == 'done', job.get('error')

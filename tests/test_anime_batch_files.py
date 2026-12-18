import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))

from flask import Flask
import pytest
from api import anime, anime_batch


class Reply:
    def __init__(self, payload=None, text='Ok.', status=200):
        self._payload = payload
        self.text = text
        self.status_code = status

    def json(self):
        return self._payload


def client():
    app = Flask(__name__)
    app.register_blueprint(anime_batch.anime_batch_bp, url_prefix='/api/anime/batch')
    return app.test_client()


def anime_client():
    app = Flask(__name__)
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    return app.test_client()


@pytest.mark.parametrize('format_,names,expected', [
    ('MOVIE', ['[MTBB] Liz and the Blue Bird [3A13936D].mkv'], [1]),
    ('TV', ['Unnumbered.mkv'], [None]),
    ('MOVIE', ['Movie.mkv', 'Extra.mkv'], [None, None]),
])
def test_movie_without_episode_number(monkeypatch, format_, names, expected):
    info = {'hash': 'a' * 40, 'name': 'Movie', 'state': 'stoppedDL'}
    raw = [{'index': i, 'name': name, 'size': 100} for i, name in enumerate(names)]
    monkeypatch.setattr(anime_batch, '_raw_files', lambda _: (info, raw))
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'format': format_}})
    response = client().get('/api/anime/batch/files?hash=' + 'a' * 40 + '&anime_id=42')
    assert response.status_code == 200
    assert [file['episode'] for file in response.json['files']] == expected


@pytest.mark.parametrize('format_,total', [('MOVIE', None), ('OVA', 1), ('SPECIAL', 1)])
def test_apply_single_movie_without_number(monkeypatch, format_, total):
    info_hash = 'a' * 40
    lib = {'42': {'format': format_, 'total_episodes': total, 'episodes': {}}}
    info = {'hash': info_hash, 'name': 'Movie', 'state': 'stoppedDL', 'category': ''}
    raw = [{'index': 0, 'name': '[MTBB] Liz and the Blue Bird [3A13936D].mkv',
            'size': 100, 'priority': 1}]
    calls = []
    monkeypatch.setattr(anime_batch, '_raw_files', lambda _: (info, raw))
    monkeypatch.setattr(anime, '_lib_read', lambda: lib)
    monkeypatch.setattr(anime, '_lib_write', lambda value: None)

    def fake_q(method, path, **kwargs):
        calls.append(path)
        if path == '/torrents/info':
            return Reply([info])
        if path in ('/torrents/stop', '/torrents/start', '/torrents/filePrio'):
            return Reply()
        raise AssertionError(path)

    monkeypatch.setattr(anime, '_q', fake_q)
    response = client().post('/api/anime/batch/apply', json={
        'hash': info_hash, 'anime_id': '42', 'selected_file_ids': [0],
    })
    assert response.status_code == 200
    assert lib['42']['episodes']['1']['file_index'] == 0
    assert calls[-1] == '/torrents/start'


def test_files_metadata_pending_is_not_empty_success(monkeypatch):
    calls = []

    def fake_q(method, path, **kwargs):
        if path == '/torrents/info':
            return Reply([{'hash': 'a' * 40, 'name': 'Batch', 'state': 'metaDL'}])
        if path == '/torrents/files':
            return Reply([])
        if path == '/torrents/start':
            calls.append((path, kwargs['data']))
            return Reply(status=200)
        raise AssertionError(path)

    monkeypatch.setattr(anime_batch.anime, '_q', fake_q)
    response = client().get('/api/anime/batch/files?hash=' + 'a' * 40)

    assert response.status_code == 202
    assert response.get_json()['metadata_pending'] is True
    assert response.get_json()['files'] == []
    assert calls == []


def test_add_prefers_torrent_metadata_without_starting_download(monkeypatch):
    forms = []
    def fake_q(method, path, **kwargs):
        if path == '/torrents/info':
            return Reply([])
        if path == '/torrents/add':
            forms.append(kwargs['data'])
            return Reply()
        raise AssertionError(path)
    monkeypatch.setattr(anime, '_q', fake_q)
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'title': 'Show'}})
    monkeypatch.setattr(anime, '_anime_save_dir', lambda title: '')
    response = client().post('/api/anime/batch/add', json={
        'anime_id': '42', 'info_hash': 'a' * 40,
        'magnet': 'magnet:?xt=urn:btih:' + 'a' * 40,
        'torrent_url': 'https://nyaa.si/download/1505931.torrent',
    })
    assert response.status_code == 202
    assert forms[0]['urls'] == 'https://nyaa.si/download/1505931.torrent'
    assert forms[0]['stopped'] == 'true'


@pytest.mark.parametrize('payload, expected', [
    ({'added_torrent_ids': [], 'failure_count': 0, 'pending_count': 1, 'success_count': 0}, 202),
    ({'failure_count': 1, 'pending_count': 1, 'success_count': 0}, 502),
    ({'failure_count': 0, 'pending_count': 0, 'success_count': 0}, 502),
])
def test_add_pending_response_waits_for_metadata_without_false_error(monkeypatch, payload, expected):
    import json
    def fake_q(method, path, **kwargs):
        if path == '/torrents/info':
            return Reply([])
        if path == '/torrents/add':
            assert kwargs['data']['stopped'] == 'true'
            return Reply(payload, text=json.dumps(payload))
        raise AssertionError('No debe arrancar el torrent: ' + path)
    monkeypatch.setattr(anime, '_q', fake_q)
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'title': 'Show'}})
    monkeypatch.setattr(anime, '_anime_save_dir', lambda title: '')
    response = client().post('/api/anime/batch/add', json={
        'anime_id': '42', 'info_hash': 'a' * 40,
        'torrent_url': 'https://nyaa.si/download/1505931.torrent',
    })
    assert response.status_code == expected
    if expected == 202:
        assert response.get_json()['metadata_pending'] is True
        assert response.get_json()['ok'] is True


def test_files_keep_season_and_index_and_mark_local(monkeypatch, tmp_path):
    content = tmp_path / 'Batch'
    (content / 'Season 01').mkdir(parents=True)
    (content / 'Season 02').mkdir()
    (content / 'Season 01' / 'show - S01E01.mkv').write_bytes(b'local')
    info_hash = 'b' * 40
    raw = [
        {'index': 4, 'name': 'Batch/Season 01/show - S01E01.mkv', 'size': 100, 'progress': 1, 'priority': 1},
        {'index': 8, 'name': 'Batch/Season 02/show - S02E01.mkv', 'size': 200, 'progress': 0, 'priority': 1},
    ]

    def fake_q(method, path, **kwargs):
        if path == '/torrents/info':
            return Reply([{'hash': info_hash, 'name': 'Batch', 'save_path': str(tmp_path),
                           'content_path': str(content)}])
        if path == '/torrents/files':
            return Reply(raw)
        raise AssertionError(path)

    monkeypatch.setattr(anime_batch.anime, '_q', fake_q)
    files = client().get('/api/anime/batch/files?hash=' + info_hash).get_json()['files']

    assert files[0]['id'] == 4
    assert files[0]['season'] == 1 and files[0]['episode'] == 1
    assert files[0]['already_local'] is True
    assert files[0]['selected'] is False
    assert files[1]['season'] == 2 and files[1]['episode'] == 1
    assert files[1]['selected'] is True


def test_apply_validates_ids_sets_priorities_and_persists_only_selected(monkeypatch):
    info_hash = 'c' * 40
    lib = {'42': {'title': 'Show', 'total_episodes': 12, 'episodes': {}}}
    calls = []
    raw = [
        {'index': 7, 'name': 'Season 01/Show - S01E01.mkv', 'size': 10, 'progress': 0, 'priority': 1},
        {'index': 9, 'name': 'Season 02/Show - S02E01.mkv', 'size': 20, 'progress': 0, 'priority': 1},
    ]

    def fake_q(method, path, **kwargs):
        if path == '/torrents/info':
            return Reply([{'hash': info_hash, 'name': 'Batch', 'state': 'pausedDL'}])
        if path == '/torrents/files':
            return Reply(raw)
        if path == '/torrents/filePrio':
            calls.append((path, kwargs['data']))
            for row in raw:
                if str(row['index']) in kwargs['data']['id'].split('|'):
                    row['priority'] = int(kwargs['data']['priority'])
            return Reply(status=200)
        if path == '/torrents/stop':
            return Reply()
        if path == '/torrents/start':
            calls.append((path, kwargs['data']))
            return Reply(status=200)
        raise AssertionError(path)

    monkeypatch.setattr(anime_batch.anime, '_q', fake_q)
    monkeypatch.setattr(anime_batch.anime, '_lib_read', lambda: lib)
    monkeypatch.setattr(anime_batch.anime, '_lib_write', lambda value: None)

    response = client().post('/api/anime/batch/apply', json={
        'hash': info_hash, 'anime_id': '42', 'selected_file_ids': [9],
    })

    assert response.status_code == 200
    assert calls[0] == ('/torrents/filePrio', {'hash': info_hash, 'id': '9', 'priority': '1'})
    assert calls[1] == ('/torrents/filePrio', {'hash': info_hash, 'id': '7', 'priority': '0'})
    assert calls[2] == ('/torrents/start', {'hashes': info_hash})
    assert 's02e001' in lib['42']['episodes']
    assert 's01e001' not in lib['42']['episodes']



def test_apply_joins_ids_with_pipe_and_preserves_complete_files(monkeypatch):
    info_hash = '1' * 40
    lib = {'42': {'title': 'Show', 'episodes': {}}}
    calls = []
    raw = [
        {'index': 1, 'name': 'Batch/S01E01.mkv', 'size': 10, 'progress': 1, 'priority': 1},
        {'index': 2, 'name': 'Batch/S01E02.mkv', 'size': 10, 'progress': 0, 'priority': 1},
        {'index': 3, 'name': 'Batch/S01E03.mkv', 'size': 10, 'progress': 0, 'priority': 1},
    ]

    def fake_q(method, path, **kwargs):
        if path == '/torrents/info': return Reply([{'hash': info_hash, 'name': 'Batch', 'state': 'stoppedDL'}])
        if path == '/torrents/files': return Reply(raw)
        if path == '/torrents/stop': return Reply()
        if path == '/torrents/filePrio':
            calls.append(kwargs['data'])
            for row in raw:
                if str(row['index']) in kwargs['data']['id'].split('|'):
                    row['priority'] = int(kwargs['data']['priority'])
            return Reply()
        if path == '/torrents/start': return Reply(status=200)
        raise AssertionError(path)

    monkeypatch.setattr(anime_batch.anime, '_q', fake_q)
    monkeypatch.setattr(anime_batch.anime, '_lib_read', lambda: lib)
    monkeypatch.setattr(anime_batch.anime, '_lib_write', lambda value: None)
    response = client().post('/api/anime/batch/apply', json={
        'hash': info_hash, 'anime_id': '42', 'selected_file_ids': [2],
    })
    assert response.status_code == 200
    assert calls == [
        {'hash': info_hash, 'id': '2', 'priority': '1'},
        {'hash': info_hash, 'id': '3', 'priority': '0'},
    ]

def test_apply_rejects_file_from_another_torrent(monkeypatch):
    info_hash = 'd' * 40
    lib = {'42': {'title': 'Show', 'episodes': {}}}

    def fake_q(method, path, **kwargs):
        if path == '/torrents/info':
            return Reply([{'hash': info_hash, 'name': 'Batch'}])
        if path == '/torrents/files':
            return Reply([{'index': 1, 'name': 'Show - 01.mkv', 'progress': 0, 'priority': 1}])
        raise AssertionError(path)

    monkeypatch.setattr(anime_batch.anime, '_q', fake_q)
    monkeypatch.setattr(anime_batch.anime, '_lib_read', lambda: lib)
    response = client().post('/api/anime/batch/apply', json={
        'hash': info_hash, 'anime_id': '42', 'selected_file_ids': [99],
    })

    assert response.status_code == 409


def test_ignored_priorities_never_resume_download(monkeypatch):
    info_hash = 'a' * 40
    calls = []
    raw = [{'index': 0, 'name': 'Show - 01.mkv', 'priority': 1},
           {'index': 1, 'name': 'Show - 02.mkv', 'priority': 1}]
    def fake_q(method, path, **kwargs):
        if path == '/torrents/info': return Reply([{'hash': info_hash, 'state': 'stoppedDL'}])
        if path == '/torrents/files': return Reply(raw)
        calls.append(path)
        return Reply()
    monkeypatch.setattr(anime, '_q', fake_q)
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'episodes': {}}})
    response = client().post('/api/anime/batch/apply', json={
        'hash': info_hash, 'anime_id': '42', 'selected_file_ids': [0]})
    assert response.status_code == 502
    assert '/torrents/start' not in calls


def test_other_series_selection_is_preserved(monkeypatch):
    info_hash = 'a' * 40
    lib = {'42': {'episodes': {}}, '43': {'batch_files': {info_hash: {'files': {'0': {}}}}}}
    raw = [{'index': 0, 'name': 'S01E01.mkv', 'priority': 1},
           {'index': 1, 'name': 'S02E01.mkv', 'priority': 0},
           {'index': 2, 'name': 'S03E01.mkv', 'priority': 1}]
    def fake_q(method, path, **kwargs):
        if path == '/torrents/info': return Reply([{'hash': info_hash, 'state': 'stoppedDL'}])
        if path == '/torrents/files': return Reply(raw)
        if path == '/torrents/filePrio':
            for row in raw:
                if str(row['index']) in kwargs['data']['id'].split('|'):
                    row['priority'] = int(kwargs['data']['priority'])
        return Reply()
    monkeypatch.setattr(anime, '_q', fake_q)
    monkeypatch.setattr(anime, '_lib_read', lambda: lib)
    monkeypatch.setattr(anime, '_lib_write', lambda value: None)
    response = client().post('/api/anime/batch/apply', json={
        'hash': info_hash, 'anime_id': '42', 'selected_file_ids': [1]})
    assert response.status_code == 200
    assert [row['priority'] for row in raw] == [1, 1, 0]


def test_season_folder_wins_over_multi_season_torrent_name():
    assert anime_batch._season_episode('Show (S1+S2+S3)/Season 2/02.mkv') == (2, 2, 'episode')


def test_library_uses_file_progress_and_does_not_propagate_batch(monkeypatch, tmp_path):
    from api import anime as anime_api

    info_hash = 'e' * 40
    content = tmp_path / 'Batch'
    (content / 'Season 01').mkdir(parents=True)
    (content / 'Season 02').mkdir()
    (content / 'Season 02' / 'show - S02E01.mkv').write_bytes(b'video')
    raw = [
        {'index': 4, 'name': 'Batch/Season 01/show - S01E01.mkv', 'size': 100, 'progress': .25, 'priority': 0},
        {'index': 8, 'name': 'Batch/Season 02/show - S02E01.mkv', 'size': 200, 'progress': 1, 'priority': 1},
    ]

    def fake_q(method, path, **kwargs):
        if path == '/torrents/info':
            return Reply([{'hash': info_hash, 'name': 'Batch', 'progress': 1,
                           'state': 'stalledUP', 'save_path': str(tmp_path),
                           'content_path': str(content)}])
        if path == '/torrents/files':
            return Reply(raw)
        raise AssertionError(path)

    monkeypatch.setattr(anime_api, '_backfill_done', True)
    monkeypatch.setattr(anime_api, '_q', fake_q)
    monkeypatch.setattr(anime_api, '_lib_read', lambda: {
        '42': {'title': 'Show', 'total_episodes': 12, 'episodes': {
            '0': {'info_hash': info_hash, 'from_batch_selection': True},
            's01e001': {'info_hash': info_hash, 'file_index': 4,
                        'relative_path': 'Batch/Season 01/show - S01E01.mkv',
                        'season': 1, 'episode': 1, 'from_batch_selection': True},
            's02e001': {'info_hash': info_hash, 'file_index': 8,
                        'relative_path': 'Batch/Season 02/show - S02E01.mkv',
                        'season': 2, 'episode': 1, 'from_batch_selection': True},
        }, 'watched': {}, 'positions': {}, 'durations': {}},
    })
    monkeypatch.setattr(anime_api, '_lib_write', lambda value: None)
    anime_api._qbt_files_cache.clear()
    anime_api._qbt_file_details_cache.clear()
    anime_api._scan_cache.clear()
    anime_api._folder_checked_at.clear()

    response = anime_client().get('/api/anime/library')
    assert response.status_code == 200
    episodes = response.get_json()[0]['episodes']
    ep1 = next(ep for ep in episodes if ep.get('episode_key') == 's01e001')
    ep2 = next(ep for ep in episodes if ep.get('episode_key') == 's02e001')
    assert ep1['progress'] == 25.0 and ep1['in_local'] is False
    assert ep2['progress'] == 100.0 and ep2['in_local'] is True
    assert ep1['in_qbt'] is True and ep2['in_qbt'] is True


def test_resolve_selected_slot_uses_relative_path(monkeypatch, tmp_path):
    from api import anime as anime_api

    info_hash = 'f' * 40
    content = tmp_path / 'Batch'
    (content / 'Season 02').mkdir(parents=True)
    selected = content / 'Season 02' / 'show - S02E01.mkv'
    selected.write_bytes(b'video')
    monkeypatch.setattr(anime_api, '_q', lambda method, path, **kwargs: Reply([
        {'hash': info_hash, 'save_path': str(tmp_path), 'content_path': str(content)}
    ]))
    video, error = anime_api.resolve_episode_video({
        'anime_id': '42', 'episode': 1, 'info_hash': info_hash,
        'relative_path': 'Batch/Season 02/show - S02E01.mkv',
    })
    assert error is None
    assert video == str(selected)


def test_existing_partial_file_is_not_treated_as_local(monkeypatch, tmp_path):
    info_hash = '2' * 40
    root = tmp_path / 'Batch'
    root.mkdir()
    (root / 'Show - S01E01.mkv').write_bytes(b'short')
    raw = [{'index': 5, 'name': 'Batch/Show - S01E01.mkv', 'size': 100, 'progress': 0, 'priority': 1}]

    def fake_q(method, path, **kwargs):
        if path == '/torrents/info':
            return Reply([{'hash': info_hash, 'name': 'Batch', 'save_path': str(tmp_path),
                           'content_path': str(root)}])
        if path == '/torrents/files':
            return Reply(raw)
        raise AssertionError(path)

    monkeypatch.setattr(anime_batch.anime, '_q', fake_q)
    files = client().get('/api/anime/batch/files?hash=' + info_hash).get_json()['files']
    assert files[0]['already_local'] is False
    assert files[0]['selected'] is True


def test_delete_granular_episode_keeps_shared_torrent(monkeypatch, tmp_path):
    from api import anime as anime_api
    info_hash = '3' * 40
    root = tmp_path / 'Batch'
    root.mkdir()
    victim = root / 'Show - S01E01.mkv'
    victim.write_bytes(b'video')
    lib = {'42': {'episodes': {
        '0': {'info_hash': info_hash, 'from_batch_selection': True},
        's01e001': {'info_hash': info_hash, 'file_index': 4,
                    'relative_path': 'Batch/Show - S01E01.mkv',
                    'from_batch_selection': True},
        's01e002': {'info_hash': info_hash, 'file_index': 5,
                    'relative_path': 'Batch/Show - S01E02.mkv',
                    'from_batch_selection': True},
    }, 'batch_files': {info_hash: {'files': {'4': {}, '5': {}}}},
    'local_path': str(tmp_path)}}
    calls = []

    def fake_q(method, path, **kwargs):
        calls.append((method, path, kwargs.get('data')))
        if path == '/torrents/info':
            return Reply([{'hash': info_hash, 'save_path': str(tmp_path)}])
        return Reply(status=200)

    monkeypatch.setattr(anime_api, '_lib_read', lambda: lib)
    monkeypatch.setattr(anime_api, '_lib_write', lambda value: None)
    monkeypatch.setattr(anime_api, '_q', fake_q)
    response = anime_client().delete('/api/anime/library/42/episode/s01e001',
                                      json={'delete_files': True})
    assert response.status_code == 200
    assert not victim.exists()
    assert ('post', '/torrents/delete', {'hashes': info_hash, 'deleteFiles': 'true'}) not in calls
    assert ('post', '/torrents/filePrio', {'hash': info_hash, 'id': '4', 'priority': '0'}) in calls
    assert 's01e002' in lib['42']['episodes']


@pytest.mark.parametrize('name,expected', [
    ('Show Season 02/Show Season 02 - 01 (26).mkv', (2, 1, 'episode')),
    ('Show Season 03/Show Season 03 - 25 (75).mkv', (3, 25, 'episode')),
    ('Show Season 02/Show Season 02 - 16.5 (41.5).mkv', (2, None, 'special')),
    ('Show Season 02/NCED EP 18.mkv', (2, 18, 'special')),
    ('Show Season 03/NC/OP 01.mkv', (3, 1, 'special')),
    ('Show (S01+S02+Movies+OVAs)/Season 02/Show - 02.mkv', (2, 2, 'episode')),
    ('Show Season 02/Show Season 02 - 01-12.mkv', (2, None, 'episode')),
])
def test_batch_distingue_temporada_episodio_local_y_extras(name, expected):
    assert anime_batch._season_episode(name) == expected


def test_batch_carpeta_completa_con_extras_tiene_asociaciones_unicas(monkeypatch):
    from api.anime_import_review import validate_matches
    names = [f'Show Season 02/Show Season 02 - {n:02d} ({n + 25}).mkv' for n in range(1, 26)]
    names += ['Show Season 02/Show Season 02 - 16.5 (41.5).mkv',
              'Show Season 02/NCED EP 18.mkv', 'Show Season 02/NCED EP 25.mkv']
    raw = [{'index': i, 'name': name, 'size': 100} for i, name in enumerate(names)]
    monkeypatch.setattr(anime_batch, '_content_file', lambda *args: None)
    files = anime_batch._normalize_files('a' * 40, {}, raw)
    assert [f['episode'] for f in files if f['ep_type'] == 'episode'] == list(range(1, 26))
    assert len([f for f in files if f['ep_type'] == 'special']) == 3
    validated = validate_matches(files, set(range(28)), {})
    assert len({anime_batch._episode_slot(f) for f in validated}) == 28
    # Mapping never depends on the currently selected subset or inventory order.
    reversed_files = anime_batch._normalize_files('a' * 40, {}, raw[::-1])
    assert {f['id']: f['episode'] for f in files} == {f['id']: f['episode'] for f in reversed_files}


def test_confirmar_carpeta_con_25_episodios_y_3_extras_sin_perder_asociaciones(monkeypatch):
    info_hash = 'a' * 40
    info = {'hash': info_hash, 'state': 'stoppedDL', 'save_path': '/fixture', 'name': 'Show'}
    names = [f'Show Season 02/Show Season 02 - {n:02d} ({n + 25}).mkv' for n in range(1, 26)]
    names += ['Show Season 02/Show Season 02 - 16.5 (41.5).mkv', 'Show Season 02/NCED EP 18.mkv', 'Show Season 02/NCED EP 25.mkv', 'Season 01/Show - 01.mkv']
    raw = [{'index': i, 'name': name, 'size': 100, 'priority': 0} for i, name in enumerate(names)]
    lib = {'42': {'episodes': {}, 'total_episodes': 25}}
    calls = []
    monkeypatch.setattr(anime_batch, '_raw_files', lambda _: (info, raw))
    monkeypatch.setattr(anime_batch, '_torrent_info', lambda _: info)
    monkeypatch.setattr(anime_batch, '_content_file', lambda *a: None)
    monkeypatch.setattr(anime, '_lib_read', lambda: lib)
    monkeypatch.setattr(anime, '_lib_write', lambda _: None)
    def q(method, path, **kwargs):
        calls.append(path)
        if path == '/torrents/filePrio':
            for index in kwargs['data']['id'].split('|'):
                raw[int(index)]['priority'] = int(kwargs['data']['priority'])
        return Reply()
    monkeypatch.setattr(anime, '_q', q)
    files = client().get('/api/anime/batch/files?hash=' + info_hash + '&anime_id=42').get_json()['files']
    matches = {str(f['id']): {'episode': f['episode'], 'ep_type': f['ep_type'], 'season': None} for f in files[:28]}
    result = client().post('/api/anime/batch/apply', json={
        'hash': info_hash, 'anime_id': '42', 'selected_file_ids': list(range(28)), 'matches': matches})
    assert result.status_code == 200, result.get_json()
    assert len(lib['42']['batch_files'][info_hash]['files']) == 28
    assert len([k for k in lib['42']['episodes'] if k.startswith('sp')]) == 3
    assert all(f['priority'] == 1 for f in raw[:28]) and raw[28]['priority'] == 0
    assert calls[-1] == '/torrents/start'


@pytest.mark.parametrize('name', ['Show - 11_5 [1080p].mkv', 'Show - 11.5 [1080p].mkv', '11_5.mkv', 'S02E11_5.mkv'])
def test_fractional_notations_are_specials_not_duplicate_regular_episodes(name):
    season, episode, kind = anime_batch._season_episode('Season 02/' + name)
    assert (season, episode, kind) == (2, None, 'special')


def test_confirmed_mapping_is_distinguishable_from_source_number(monkeypatch):
    raw = [{'index': 1, 'name': 'Season 4/Show - 76.mkv', 'size': 100}]
    monkeypatch.setattr(anime_batch, '_raw_files', lambda _: ({'state': 'stoppedDL'}, raw))
    monkeypatch.setattr(anime_batch, '_content_file', lambda *args: None)
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'batch_files': {'a' * 40: {'files': {
        '1': {'episode': 1, 'season': None, 'ep_type': 'episode'},
    }}}}})
    row = client().get('/api/anime/batch/files?hash=' + 'a' * 40 + '&anime_id=42').get_json()['files'][0]
    assert row['assigned'] and row['episode'] == 1 and row['source_episode'] == 76


def test_underscore_special_does_not_block_a_complete_erai_style_batch(monkeypatch):
    from api.anime_import_review import validate_matches
    names = [f'[Group] Show - {n:02d} [1080p][ABCDEF12].mkv' for n in range(1, 23)]
    names.insert(11, '[Group] Show - 11_5 [1080p][1234ABCD].mkv')
    raw = [{'index': i, 'name': 'Pack/' + name, 'size': 100} for i, name in enumerate(names)]
    monkeypatch.setattr(anime_batch, '_content_file', lambda *args: None)
    files = anime_batch._normalize_files('a' * 40, {}, raw)
    validate_matches(files, set(range(23)), {})
    assert [f['episode'] for f in files if f['ep_type'] == 'episode'] == list(range(1, 23))
    assert sum(f['ep_type'] == 'special' for f in files) == 1


@pytest.mark.parametrize('format_,total,names,expected', [
    ('OVA', 1, ['[Group] Unnumbered OVA (2023) [1080p][F67CD190].mkv'], [(1, 'episode')]),
    ('SPECIAL', 1, ['[Group] Unnumbered (2023) [1080p][F67CD190].mkv'], [(1, 'episode')]),
    ('TV_SPECIAL', 1, ['Unnumbered.mkv'], [(1, 'episode')]),
    ('ONA', 1, ['Unnumbered.mkv'], [(1, 'episode')]),
    ('TV', 1, ['Unnumbered.mkv'], [(1, 'episode')]),
    ('OVA', 2, ['Unnumbered.mkv'], [(None, 'episode')]),
    ('OVA', None, ['Unnumbered.mkv'], [(None, 'episode')]),
    ('OVA', 1, ['Part A.mkv', 'Part B.mkv'], [(None, 'episode'), (None, 'episode')]),
])
def test_single_work_metadata_not_movie_name_decides_unnumbered_episode(monkeypatch, format_, total, names, expected):
    info = {'hash': 'a' * 40, 'state': 'stoppedDL'}
    raw = [{'index': i, 'name': name, 'size': 100} for i, name in enumerate(names)]
    monkeypatch.setattr(anime_batch, '_raw_files', lambda _: (info, raw))
    monkeypatch.setattr(anime_batch, '_content_file', lambda *args: None)
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'format': format_, 'total_episodes': total}})
    result = client().get('/api/anime/batch/files?hash=' + 'a' * 40 + '&anime_id=42')
    assert [(f['episode'], f['ep_type']) for f in result.get_json()['files']] == expected

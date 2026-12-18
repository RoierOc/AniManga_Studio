"""El contrato local no se pierde en la rama de qBittorrent."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'src'))


class _Reply:
    def __init__(self, payload):
        self._payload = payload

    def json(self):
        return self._payload


def _app():
    from flask import Flask
    from api import anime

    app = Flask(__name__)
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    return app


def test_freeing_files_keeps_watch_state_in_the_library_response(monkeypatch, tmp_path):
    from api import anime
    entry = {'title': 'Test', 'total_episodes': 2, 'episodes': {'1': {'title': 'Episode 1'}},
             'watched': {'1': True}, 'positions': {'2': 180}, 'durations': {'1': 1200, '2': 1200}}
    library = {'42': entry}
    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_lib_read', lambda: library)
    monkeypatch.setattr(anime, '_lib_write', lambda data: None)
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: _Reply([]))
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda entry: [])
    monkeypatch.setattr(anime, '_anime_save_dir', lambda title: '')
    monkeypatch.setattr(anime, '_anime_settings_read', lambda: {})
    monkeypatch.setattr(anime, '_scanpaths_read', lambda: {'paths': [], 'mappings': {}})
    monkeypatch.setattr(anime, '_THUMBS_DIR', tmp_path / 'thumbs')
    c = _app().test_client()
    assert c.post('/api/anime/library/42/clear_episodes', json={'delete_files': True, 'remove_from_qbt': True}).status_code == 200
    assert entry['watched'] == {'1': True} and entry['positions'] == {'2': 180}
    episodes = c.get('/api/anime/library').get_json()[0]['episodes']
    assert episodes[0]['state'] == 'missing' and episodes[0]['watched'] is True
    assert episodes[1]['resume_pos'] == 180 and episodes[1]['duration'] == 1200


def test_missing_local_episode_keeps_its_watch_state(monkeypatch, tmp_path):
    from api import anime
    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: _Reply([]))
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'title': 'Test', 'total_episodes': 2,
        'local_path': str(tmp_path), 'episodes': {}, 'watched': {'1': True}, 'positions': {'1': 180}, 'durations': {'1': 1200}}})
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda entry: [{'num': 2, 'path': str(tmp_path / '2.mkv'), 'ep_type': 'episode'}])
    episodes = _app().test_client().get('/api/anime/library').get_json()[0]['episodes']
    assert episodes[0]['state'] == 'missing' and episodes[0]['watched'] is True
    assert episodes[0]['resume_pos'] == 180 and episodes[0]['duration'] == 1200


def test_unknown_total_is_not_replaced_with_downloaded_episode_count(monkeypatch, tmp_path):
    from api import anime
    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: _Reply([]))
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda entry: [
        {'num': 1, 'path': str(tmp_path / '01.mkv'), 'ep_type': 'episode', 'size': 10}])
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {
        'title': 'Serie en emisión', 'local_path': str(tmp_path), 'total_episodes': None,
        'episodes': {}, 'status': 'watching'}})
    series = _app().test_client().get('/api/anime/library').get_json()[0]
    assert series['downloaded_count'] == 1
    assert series['total_episodes'] == 0


def test_multi_season_bundle_is_a_batch_not_an_unknown_episode():
    from api.anime import _parse_episode
    assert _parse_episode('[Valenciano] Oregairu (S1+S2+S3+OVAs) [1080p][Multi-Sub]') == 0
    assert _parse_episode('Serie S02E02 [1080p][Multi-Sub]') == 2


def test_reviewed_local_file_stays_playable_in_a_mixed_batch_library(monkeypatch, tmp_path):
    from api import anime
    video = str(tmp_path / '76.mkv')
    row = {'num': 1, 'path': video, 'filename': '76.mkv', 'reviewed': True, 'ep_type': 'episode', 'size': 10}
    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: _Reply([]))
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda entry: [row])
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'title': 'Part 2', 'total_episodes': 12, 'episodes': {
        '1': {'episode': 1, 'local_path': video, 'from_import_review': True},
        's04e090': {'episode': 90, 'info_hash': 'hash-a', 'relative_path': 'other.mkv', 'from_batch_selection': True}}, 'positions': {'1': 667}}})
    response = _app().test_client().get('/api/anime/library')
    assert response.status_code == 200
    first = next(row for row in response.get_json()[0]['episodes'] if row['episode_key'] == '1')
    assert first['in_local'] is True and first['local_path'] == video
    assert first['resume_pos'] == 667


def test_torrent_completado_expone_ruta_local_y_reutiliza_un_escaneo(monkeypatch, tmp_path):
    from api import anime

    content = tmp_path / 'content'
    content.mkdir()
    (content / 'Serie - 01.mkv').write_bytes(b'video-1')
    (content / 'Serie - 01.a4k.mkv').write_bytes(b'video-1-a4k')
    (content / 'Serie - 02.mkv').write_bytes(b'video-2')
    missing_save_path = tmp_path / 'otro-destino'
    calls = []

    def fake_q(method, path, **kwargs):
        if path == '/torrents/info':
            return _Reply([{
                'hash': 'HASH-A',
                'progress': 1.0,
                'state': 'stalledUP',
                'size': 123,
                'content_path': str(content),
                'save_path': str(missing_save_path),
            }])
        if path == '/torrents/files':
            return _Reply([
                {'name': 'Serie - 01.mkv'},
                {'name': 'Serie - 02.mkv'},
            ])
        raise AssertionError(f'petición qBittorrent inesperada: {path}')

    original_scan = anime._scan_local_episodes

    def tracked_scan(*args, **kwargs):
        calls.append(args[0])
        return original_scan(*args, **kwargs)

    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_q', fake_q)
    monkeypatch.setattr(anime, '_video_duration', lambda _path: 1400)
    monkeypatch.setattr(anime, '_scan_local_episodes', tracked_scan)
    monkeypatch.setattr(anime, '_lib_read', lambda: {
        '1': {
            'title': 'Serie',
            'total_episodes': 2,
            'episodes': {
                '0': {'info_hash': 'hash-a', 'from_batch': True},
            },
            'watched': {},
            'positions': {},
            'durations': {},
        },
    })
    anime._qbt_files_cache.clear()
    anime._scan_cache.clear()
    anime._folder_checked_at.clear()

    response = _app().test_client().get('/api/anime/library')

    assert response.status_code == 200
    episodes = response.get_json()[0]['episodes']
    ep1 = next(ep for ep in episodes if ep['num'] == 1)
    ep2 = next(ep for ep in episodes if ep['num'] == 2)
    assert ep1['in_qbt'] is True and ep1['in_local'] is True
    assert ep1['a4k'] is True
    assert ep1['local_path'].endswith('Serie - 01.a4k.mkv')
    assert ep1['original_path'].endswith('Serie - 01.mkv')
    assert ep1['filename'] == 'Serie - 01.mkv'
    assert ep2['in_qbt'] is True and ep2['in_local'] is True
    assert ep2['local_path'].endswith('Serie - 02.mkv')
    assert calls == [str(content)]


def test_torrent_de_un_solo_fichero_casa_el_episodio_1(monkeypatch, tmp_path):
    from api import anime

    video = tmp_path / 'Pelicula.mkv'
    video.write_bytes(b'video')

    def fake_q(method, path, **kwargs):
        if path == '/torrents/info':
            return _Reply([{
                'hash': 'HASH-SINGLE',
                'progress': 1.0,
                'state': 'stoppedUP',
                'content_path': str(video),
                'save_path': str(tmp_path / 'otro-destino'),
            }])
        if path == '/torrents/files':
            return _Reply([{'name': video.name}])
        raise AssertionError(f'petición qBittorrent inesperada: {path}')

    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_q', fake_q)
    monkeypatch.setattr(anime, '_lib_read', lambda: {
        'movie': {
            'title': 'Película',
            'format': 'MOVIE',
            'total_episodes': 1,
            'episodes': {'-1': {'info_hash': 'hash-single'}},
            'watched': {},
            'positions': {},
            'durations': {},
        },
    })
    anime._qbt_files_cache.clear()
    anime._scan_cache.clear()
    anime._folder_checked_at.clear()

    response = _app().test_client().get('/api/anime/library')

    assert response.status_code == 200
    episode = response.get_json()[0]['episodes'][0]
    assert episode['num'] == 1
    assert episode['in_qbt'] is True and episode['in_local'] is True
    assert episode['local_path'].endswith('Pelicula.mkv')


def test_shared_batch_scan_does_not_mix_seasons_or_add_unselected_extras(monkeypatch, tmp_path):
    from api import anime
    root = tmp_path / 'shared' / 'Pack'
    selected = root / 'Season 02' / 'Show Season 02 - 01 (26).mkv'
    foreign = root / 'Season 01' / 'Show - 01.mkv'
    extra = root / 'Season 02' / 'NCED EP 25.mkv'
    unrelated = tmp_path / 'other' / '02.mkv'
    for path in (selected, foreign, extra, unrelated):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'video')
    entry = {'title': 'Season 2', 'total_episodes': 2, 'local_path': str(tmp_path / 'shared'),
        'episodes': {'1': {'info_hash': 'hash-a', 'file_index': 35, 'episode': 1,
                         'relative_path': 'Pack/Season 02/Show Season 02 - 01 (26).mkv', 'from_batch_selection': True},
                     '0': {'info_hash': 'hash-a', 'from_batch_selection': True}},
        'watched': {'1': True}, 'positions': {'2': 123}}
    library = {'42': entry}
    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_lib_read', lambda: library)
    monkeypatch.setattr(anime, '_lib_write', lambda _: None)
    monkeypatch.setattr(anime, '_q', lambda *a, **kw: _Reply([]))
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda _: [
        {'num': 26, 'path': str(selected), 'ep_type': 'episode'},
        {'num': 1, 'path': str(foreign), 'season': 1, 'ep_type': 'episode'},
        {'num': 25, 'path': str(extra), 'ep_type': 'episode'},
        {'num': 2, 'path': str(unrelated), 'ep_type': 'episode'},
    ])
    result = _app().test_client().get('/api/anime/library').get_json()[0]
    regular = [e for e in result['episodes'] if e['num'] > 0]
    assert [(e['episode_key'], e['local_path']) for e in regular] == [('1', str(selected)), ('2', str(unrelated))]
    assert regular[0]['watched'] is True and regular[1]['resume_pos'] == 123


def test_granular_batch_never_registers_shared_save_path_as_series_folder(monkeypatch, tmp_path):
    from api import anime
    entry = {'title': 'Season 2', 'total_episodes': 1, 'episodes': {
        '1': {'info_hash': 'hash-a', 'relative_path': 'Pack/Season 2/01.mkv', 'file_index': 35, 'from_batch_selection': True},
        '0': {'info_hash': 'hash-a', 'from_batch_selection': True}}}
    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': entry})
    monkeypatch.setattr(anime, '_lib_write', lambda _: None)
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda _: [])
    monkeypatch.setattr(anime, '_q', lambda method, path, **kw: _Reply([
        {'hash': 'hash-a', 'progress': 1, 'state': 'stoppedUP', 'save_path': str(tmp_path)}] if path == '/torrents/info' else []))
    _app().test_client().get('/api/anime/library')
    assert anime._carpetas_de(entry) == []


def test_single_work_uses_selected_video_identity_instead_of_batch_marker(monkeypatch):
    from api import anime
    library = {'42': {'title': 'Single OVA', 'format': 'OVA', 'total_episodes': 1,
        'episodes': {'0': {'info_hash': 'hash-a', 'from_batch_selection': True},
                     '1': {'info_hash': 'hash-a', 'file_index': 0, 'relative_path': 'Film.mkv',
                           'episode': 1, 'ep_type': 'episode', 'from_batch_selection': True}}}}
    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_lib_read', lambda: library)
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda _: [])
    monkeypatch.setattr(anime, '_q', lambda *a, **kw: _Reply([]))
    episode, = _app().test_client().get('/api/anime/library').get_json()[0]['episodes']
    assert episode['num'] == 1 and episode['episode_key'] == '1'
    assert episode['file_index'] == 0 and episode['relative_path'] == 'Film.mkv'


def test_selected_batch_file_progress_refreshes_on_completion_and_expires(monkeypatch):
    from api import anime
    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_qbt_files_cache', {})
    monkeypatch.setattr(anime, '_qbt_file_details_cache', {})
    monkeypatch.setattr(anime, '_qbt_file_details_at', {}, raising=False)
    clock = [100.0]
    monkeypatch.setattr(anime.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda _: [])
    monkeypatch.setattr(anime, '_qbt_file_path', lambda *a: '')
    monkeypatch.setattr(anime, '_local_relative_file', lambda *a: '')
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'title':'Selected season', 'episodes': {
        '1': {'info_hash':'batch-hash', 'file_index':35, 'relative_path':'S02/01.mkv', 'from_batch_selection':True}}}})
    torrent = {'hash':'batch-hash', 'progress':.5, 'state':'downloading', 'size':100}
    file_progress = [0.0]; calls = []
    def q(method, path, **kwargs):
        if path == '/torrents/info': return _Reply([dict(torrent)])
        if path == '/torrents/files':
            calls.append(1)
            return _Reply([{'index':35,'name':'S02/01.mkv','progress':file_progress[0],'size':100}])
        raise AssertionError(path)
    monkeypatch.setattr(anime, '_q', q)
    client = _app().test_client()
    def episode(): return client.get('/api/anime/library').get_json()[0]['episodes'][0]
    assert episode()['progress'] == 0
    assert episode()['progress'] == 0
    assert len(calls) == 1
    torrent.update(progress=1.0, state='uploading')
    file_progress[0] = 1.0
    assert episode()['progress'] == 100
    assert len(calls) == 2
    # A selected file can finish while the remainder of the package is still downloading.
    torrent.update(progress=.5, state='downloading')
    file_progress[0] = .4
    assert episode()['progress'] == 40
    file_progress[0] = 1.0
    clock[0] += 16
    assert episode()['progress'] == 100
    assert len(calls) == 4


def test_local_series_keeps_live_download_until_ready(monkeypatch, tmp_path):
    from api import anime
    library = {'42': {'title': 'Serie', 'total_episodes': 2, 'episodes': {
        '2': {'info_hash': 'active', 'title': 'Serie - 02'},
    }}}
    torrent = {'hash': 'active', 'progress': .42, 'state': 'downloading', 'save_path': str(tmp_path)}
    library['42']['local_path'] = str(tmp_path)
    monkeypatch.setattr(anime, '_win_to_wsl', lambda path: path)
    scanned = [{'num': 1, 'path': str(tmp_path / '01.mkv')}]
    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_lib_read', lambda: library)
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda entry: scanned)
    monkeypatch.setattr(anime, '_q', lambda *a, **kw: _Reply([torrent]))
    monkeypatch.setattr(anime, '_qbt_file_snapshot', lambda *a: ({}, {0: {'name': '02.mkv', 'progress': torrent['progress']}}))
    client = _app().test_client()

    def serie():
        return client.get('/api/anime/library?id=42').get_json()[0]

    first, second = serie()['episodes']
    assert first['in_local'] and not first['in_qbt']
    assert second['in_qbt'] and second['info_hash'] == 'active' and second['progress'] == 42
    library['42']['total_episodes'] = None
    torrent['progress'] = .99999
    scanned.append({'num': 2, 'path': str(tmp_path / '02.mkv')})
    assert serie()['episodes'][1]['progress'] == 99.9
    torrent['progress'] = 1
    done = serie()
    assert done['downloaded_count'] == 2 and len(done['episodes']) == 2
    assert done['episodes'][1]['in_local'] and done['episodes'][1]['progress'] == 100

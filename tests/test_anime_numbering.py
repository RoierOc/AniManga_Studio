from flask import Flask
from api import anime
from api.anime_numbering import anime_numbering_bp


def test_versioned_episode_names_do_not_shift_other_local_files(monkeypatch, tmp_path):
    names = ['Show.S01E05v3.Title.mkv', '[Group] Show - 01.mkv']
    for name in names:
        (tmp_path / name).write_bytes(b'video')
    monkeypatch.setattr(anime, '_video_duration', lambda path: 1400)
    rows = anime._scan_local_episodes_sync(str(tmp_path), {})
    assert {row['filename']: row['num'] for row in rows} == {names[0]: 5, names[1]: 1}


def test_legacy_torrents_use_real_files_and_sizes_without_duplicate_rows(monkeypatch, tmp_path):
    entry = {'episodes': {'5': {'info_hash': 'a' * 40, 'title': '[Group] Show S01E05v3'}},
             'positions': {'5': 120}, 'local_path': str(tmp_path)}
    c, lib = client(monkeypatch, tmp_path, entry)
    path = str(tmp_path / 'Show.S01E05v3.Title.mkv')
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda entry: [
        {'num': 5, 'path': path, 'filename': 'Show.S01E05v3.Title.mkv', 'size': 1234, 'ep_type': 'episode'}])
    report = c.get('/api/anime/library/42/numbering').get_json()
    assert len(report['files']) == 1
    row = report['files'][0]
    assert (row['episode'], row['size'], row['name']) == (5, 1234, path)
    response = c.post('/api/anime/library/42/numbering', json={'fingerprint': report['fingerprint'], 'matches': {}})
    assert response.status_code == 200
    assert lib['42']['episodes']['5']['info_hash'] == 'a' * 40
    assert lib['42']['episodes']['5']['local_path'] == path
    assert lib['42']['positions'] == {'5': 120}


def test_legacy_torrent_does_not_guess_between_two_versions(monkeypatch, tmp_path):
    c, _ = client(monkeypatch, tmp_path, {'episodes': {'5': {'info_hash': 'a' * 40, 'title': 'Show S01E05v3'}}})
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda entry: [
        {'num': 5, 'path': '/show/a.mkv', 'size': 10}, {'num': 5, 'path': '/show/b.mkv', 'size': 20}])
    report = c.get('/api/anime/library/42/numbering').get_json()
    assert len(report['files']) == 3
    assert next(row for row in report['files'] if row['id'] == 'record:5')['name'] == 'Show S01E05v3'


def client(monkeypatch, tmp_path, entry):
    lib = {'42': entry}
    monkeypatch.setattr(anime, '_lib_read', lambda: lib)
    monkeypatch.setattr(anime, '_lib_write', lambda value: lib.update(value))
    monkeypatch.setattr(anime, '_THUMBS_DIR', tmp_path / 'thumbs')
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda row: [])
    app = Flask(__name__)
    app.register_blueprint(anime_numbering_bp, url_prefix='/api/anime')
    return app.test_client(), lib


def test_renumber_batch_preserves_files_progress_and_saved_selection(monkeypatch, tmp_path):
    records = {'25': {'episode': 25, 'info_hash': 'a' * 40, 'file_index': 0, 'relative_path': '25.mkv', 'from_batch_selection': True},
               '26': {'episode': 26, 'info_hash': 'a' * 40, 'file_index': 1, 'relative_path': '26.mkv', 'from_batch_selection': True}}
    entry = {'episodes': records, 'positions': {'25': 120}, 'durations': {'25': 1400}, 'watched': {'26': True},
             'batch_files': {'a' * 40: {'files': {'0': dict(records['25']), '1': dict(records['26'])}}}}
    c, lib = client(monkeypatch, tmp_path, entry)
    report = c.get('/api/anime/library/42/numbering').get_json()
    ids = [row['id'] for row in report['files']]
    response = c.post('/api/anime/library/42/numbering', json={'fingerprint': report['fingerprint'], 'matches': {
        ids[0]: {'episode': 1, 'season': None, 'ep_type': 'episode'}, ids[1]: {'episode': 2, 'season': None, 'ep_type': 'episode'}}})
    assert response.status_code == 200
    saved = lib['42']
    assert saved['episodes']['1']['relative_path'] == '25.mkv'
    assert saved['episodes']['2']['file_index'] == 1
    assert saved['positions'] == {'1': 120} and saved['watched'] == {'2': True}
    assert saved['batch_files']['a' * 40]['files']['0']['episode'] == 1


def test_rejects_collisions_and_stale_report_without_writing(monkeypatch, tmp_path):
    c, lib = client(monkeypatch, tmp_path, {'episodes': {'1': {'episode': 1, 'local_path': '/show/1.mkv'}, '2': {'episode': 2, 'local_path': '/show/2.mkv'}}})
    before = repr(lib)
    report = c.get('/api/anime/library/42/numbering').get_json()
    first = report['files'][0]['id']
    response = c.post('/api/anime/library/42/numbering', json={'fingerprint': report['fingerprint'], 'matches': {first: {'episode': 2}}})
    assert response.status_code == 400 and repr(lib) == before
    response = c.post('/api/anime/library/42/numbering', json={'fingerprint': 'old', 'matches': {}})
    assert response.status_code == 409 and repr(lib) == before


def test_legacy_local_numbering_is_persistent_and_carries_progress(monkeypatch, tmp_path):
    c, lib = client(monkeypatch, tmp_path, {'episodes': {}, 'local_path': str(tmp_path), 'positions': {'25': 90}})
    path = str(tmp_path / '25.mkv')
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda row: [{'num': 25, 'path': path, 'filename': '25.mkv', 'size': 10, 'ep_type': 'episode'}])
    report = c.get('/api/anime/library/42/numbering').get_json()
    response = c.post('/api/anime/library/42/numbering', json={'fingerprint': report['fingerprint'], 'matches': {report['files'][0]['id']: {'episode': 1}}})
    assert response.status_code == 200
    assert lib['42']['positions'] == {'1': 90}
    assert lib['42']['episode_overrides'][path]['num'] == 1
    assert lib['42']['episodes']['1']['local_path'] == path


def test_does_not_overwrite_progress_of_an_unreported_episode(monkeypatch, tmp_path):
    c, lib = client(monkeypatch, tmp_path, {'episodes': {'1': {'episode': 1, 'local_path': '/show/1.mkv'}}, 'positions': {'1': 100, '2': 500}})
    report = c.get('/api/anime/library/42/numbering').get_json()
    response = c.post('/api/anime/library/42/numbering', json={'fingerprint': report['fingerprint'], 'matches': {report['files'][0]['id']: {'episode': 2}}})
    assert response.status_code == 400
    assert lib['42']['positions'] == {'1': 100, '2': 500}


def test_baked_local_episode_overrides_the_original_without_duplicate_rows(monkeypatch, tmp_path):
    original, baked = str(tmp_path / '25.mkv'), str(tmp_path / '25.a4k.mkv')
    c, lib = client(monkeypatch, tmp_path, {'episodes': {}, 'positions': {'25': 100}})
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda row: [{'num': 25, 'path': baked, 'original_path': original, 'ep_type': 'episode'}])
    report = c.get('/api/anime/library/42/numbering').get_json()
    response = c.post('/api/anime/library/42/numbering', json={'fingerprint': report['fingerprint'], 'matches': {report['files'][0]['id']: {'episode': 1}}})
    assert response.status_code == 200
    assert lib['42']['episode_overrides'][original]['num'] == 1
    assert lib['42']['episodes']['1']['local_path'] == baked
    assert len(c.get('/api/anime/library/42/numbering').get_json()['files']) == 1


def test_saved_number_survives_disk_reload_and_resolves_the_same_video(monkeypatch, tmp_path):
    import json
    from test_anime_scan_attach import _configure_files
    folder = tmp_path / 'show'
    folder.mkdir()
    video = folder / '25.mkv'
    video.write_bytes(b'unchanged video')
    lib_path, _ = _configure_files(monkeypatch, tmp_path, {'42': {'episodes': {}, 'local_path': str(folder), 'positions': {'25': 120}}})
    monkeypatch.setattr(anime, '_video_duration', lambda path: 1200)
    monkeypatch.setattr(anime, '_THUMBS_DIR', tmp_path / 'thumbs')
    app = Flask(__name__)
    app.register_blueprint(anime_numbering_bp, url_prefix='/api/anime')
    c = app.test_client()
    report = c.get('/api/anime/library/42/numbering').get_json()
    body = {'fingerprint': report['fingerprint'], 'matches': {report['files'][0]['id']: {'episode': 1}}}
    assert c.post('/api/anime/library/42/numbering', json=body).status_code == 200
    assert json.loads(lib_path.read_text())['42']['positions'] == {'1': 120}
    scanned = anime._escanear_carpetas(anime._lib_read()['42'])
    assert [(row['num'], row['filename']) for row in scanned] == [(1, '25.mkv')]
    assert anime.video_de_biblioteca('42', 1, '1') == (str(video), None)
    assert video.read_bytes() == b'unchanged video'
    assert c.post('/api/anime/library/42/numbering', json=body).status_code == 409


def test_absolute_batch_alias_is_unified_with_the_corrected_local_file(monkeypatch, tmp_path):
    path = str(tmp_path / 'Season 4' / '76.mkv')
    batch = {'episode': 76, 'season': 4, 'info_hash': 'a' * 40, 'file_index': 112, 'relative_path': 'Season 4/76.mkv', 'from_batch_selection': True}
    entry = {'local_path': str(tmp_path), 'total_episodes': 12, 'episodes': {
        's04e076': batch, '1': {'episode': 1, 'season': None, 'ep_type': 'episode', 'local_path': path, 'from_import_review': True}},
        'positions': {'s04e076': 667}, 'durations': {'s04e076': 1436}, 'last_ep': 's04e076',
        'batch_files': {'a' * 40: {'files': {'112': dict(batch)}}}}
    c, lib = client(monkeypatch, tmp_path, entry)
    report = c.get('/api/anime/library/42/numbering').get_json()
    assert len(report['files']) == 1 and report['files'][0]['episode'] == 1
    assert report['reconciliation_count'] == 1
    response = c.post('/api/anime/library/42/numbering', json={'fingerprint': report['fingerprint'], 'matches': {}})
    assert response.status_code == 200
    assert set(lib['42']['episodes']) == {'1'}
    assert lib['42']['episodes']['1']['file_index'] == 112
    assert lib['42']['positions'] == {'1': 667}
    assert lib['42']['last_ep'] == '1'
    assert lib['42']['batch_files']['a' * 40]['files']['112']['episode'] == 1


def test_absolute_number_suggestion_requires_a_complete_contiguous_season(monkeypatch, tmp_path):
    entry = {'total_episodes': 12, 'episodes': {f's04e{num:03d}': {'episode': num, 'season': 4, 'info_hash': 'a' * 40, 'file_index': num, 'relative_path': f'{num}.mkv'} for num in range(76, 88)}}
    c, _ = client(monkeypatch, tmp_path, entry)
    suggestion = c.get('/api/anime/library/42/numbering').get_json()['suggestion']
    assert suggestion['first'] == 76 and suggestion['last'] == 87 and suggestion['start'] == 1
    assert suggestion['clear_season'] is True
    entry['episodes'].pop('s04e077')
    assert c.get('/api/anime/library/42/numbering').get_json()['suggestion'] is None

import pytest
from api.anime_import_review import inspect_folder, validate_matches


def test_local_rematch_swaps_progress_and_existing_type_menu_remains_usable(tmp_path, monkeypatch):
    from api import anime
    from api.anime_import_review import apply_local_matches
    from flask import Flask
    first, second = str(tmp_path / '01.mkv'), str(tmp_path / '02.mkv')
    entry = {'episodes': {}, 'positions': {'1': 10, '2': 20}, 'watched': {'1': True}, 'local_folder': str(tmp_path)}
    apply_local_matches(entry, {first: {'num': 1, 'season': None, 'ep_type': 'episode'}, second: {'num': 2, 'season': None, 'ep_type': 'episode'}})
    apply_local_matches(entry, {first: {'num': 2, 'season': None, 'ep_type': 'episode'}, second: {'num': 1, 'season': None, 'ep_type': 'episode'}})
    assert entry['positions'] == {'1': 20, '2': 10}
    assert entry['watched'] == {'2': True}
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': entry})
    monkeypatch.setattr(anime, '_lib_write', lambda lib: None)
    monkeypatch.setattr(anime, '_THUMBS_DIR', tmp_path / 'thumbs')
    app = Flask(__name__)
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    response = app.test_client().post('/api/anime/library/42/ep_override', json={'filename': '01.mkv', 'type': 'special'})
    assert response.status_code == 200
    assert entry['episode_overrides'][first]['ep_type'] == 'special'
    assert entry['episodes']['sp00e002']['local_path'] == first
    assert entry['positions']['sp00e002'] == 10


def test_report_does_not_invent_or_shift_episode_numbers(tmp_path):
    for name in ['01.mkv', 'copy - 01.mp4', 'unknown.mkv', 'OVA 01.mkv', '01.a4k.mkv', 'subs.srt']:
        (tmp_path / name).write_bytes(b'video')
    report = inspect_folder(str(tmp_path))
    videos = [row for row in report['files'] if row['is_video']]
    assert len(videos) == 4
    assert next(row for row in videos if row['name'] == 'unknown.mkv')['episode'] is None
    assert sum(row['episode'] == 1 and row['ep_type'] == 'episode' for row in videos) == 2
    assert next(row for row in videos if row['name'] == 'OVA 01.mkv')['ep_type'] == 'special'


def test_shared_validation_rejects_duplicates_unknown_files_and_unresolved_matches():
    files = [{'id': 1, 'is_video': True, 'episode': 1, 'season': None, 'ep_type': 'episode'},
             {'id': 2, 'is_video': True, 'episode': 1, 'season': None, 'ep_type': 'episode'}]
    with pytest.raises(ValueError, match='duplicad'):
        validate_matches(files, {1, 2}, {})
    fixed = validate_matches(files, {1, 2}, {'2': {'episode': 2, 'season': 2, 'ep_type': 'episode'}})
    assert fixed[1]['episode'] == 2 and fixed[1]['season'] == 2
    with pytest.raises(ValueError):
        validate_matches(files, {99}, {})
    with pytest.raises(ValueError):
        validate_matches(files, {1}, {'1': {'episode': None, 'season': None, 'ep_type': 'episode'}})
    with pytest.raises(ValueError):
        validate_matches(files, {1}, {'1': {'episode': True, 'season': None, 'ep_type': 'episode'}})


def test_first_review_moves_legacy_progress_and_hidden_slots_do_not_leak(tmp_path, monkeypatch):
    from api import anime
    from api.anime_import_review import apply_local_matches
    path = str(tmp_path / '01.mkv')
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda entry: [{'path': path, 'num': 1}])
    entry = {'episodes': {}, 'positions': {'1': 120}, 'watched': {'1': True}, 'durations': {'1': 1400}}
    apply_local_matches(entry, {path: {'num': 1, 'season': 2, 'ep_type': 'episode'}})
    assert entry['positions'] == {'s02e001': 120}
    apply_local_matches(entry, {path: 'hidden'})
    apply_local_matches(entry, {str(tmp_path / 'other.mkv'): {'num': 1, 'season': 2, 'ep_type': 'episode'}})
    assert not entry['positions'] and not entry['watched'] and not entry['durations']


def test_local_inspection_rejects_links_and_missing_folders(tmp_path):
    with pytest.raises(ValueError):
        inspect_folder(str(tmp_path / 'missing'))
    (tmp_path / 'linked').symlink_to(tmp_path, target_is_directory=True)
    with pytest.raises(ValueError, match='enlace'):
        inspect_folder(str(tmp_path))


def test_reviewed_import_persists_exact_mapping_and_rejects_changed_snapshot(tmp_path, monkeypatch):
    from api import anime
    from api.anime_import_review import anime_import_review_bp
    from flask import Flask
    from test_anime_scan_attach import _configure_files
    folder = tmp_path / 'files'
    folder.mkdir()
    (folder / 'unknown.mkv').write_bytes(b'one')
    (folder / '01.mkv').write_bytes(b'two')
    lib_path, _ = _configure_files(monkeypatch, tmp_path, {})
    monkeypatch.setattr(anime, '_THUMBS_DIR', tmp_path / 'thumbs')
    app = Flask(__name__)
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    app.register_blueprint(anime_import_review_bp, url_prefix='/api/anime')
    client = app.test_client()
    report = client.post('/api/anime/scan/review', json={'folder': str(folder)}).get_json()
    body = {'folder': str(folder), 'anilist_id': 42, 'title': 'Show', 'review': {
        'fingerprint': report['fingerprint'], 'selected_file_ids': ['unknown.mkv'],
        'matches': {'unknown.mkv': {'episode': 7, 'season': 2, 'ep_type': 'episode'}}}}
    assert client.post('/api/anime/scan/match', json=body).status_code == 200
    scanned = anime._scan_local_episodes_sync(str(folder), anime._lib_read()['42']['episode_overrides'])
    assert [(row['filename'], row['num'], row['season']) for row in scanned] == [('unknown.mkv', 7, 2)]
    video, error = anime.video_de_biblioteca('42', 7, 's02e007')
    assert error is None and video == str(folder / 'unknown.mkv')
    (folder / 'new.mkv').write_bytes(b'three')
    before = lib_path.read_text()
    assert client.post('/api/anime/scan/match', json=body).status_code == 400
    assert lib_path.read_text() == before


def test_batch_rematch_moves_progress_with_the_file(monkeypatch):
    from api import anime_batch as B
    from test_anime_batch_files import client, Reply
    hash_ = 'a' * 40
    entry = {'title': 'Show', 'episodes': {'1': {'info_hash': hash_, 'file_index': 4, 'from_batch_selection': True}},
             'positions': {'1': 120}, 'durations': {'1': 1400}, 'watched': {'1': True}}
    monkeypatch.setattr(B.anime, '_lib_read', lambda: {'42': entry})
    monkeypatch.setattr(B.anime, '_lib_write', lambda lib: None)
    monkeypatch.setattr(B.anime, '_borrar_thumbs', lambda *args: 0)
    monkeypatch.setattr(B, '_raw_files', lambda h: ({'name': 'Batch'}, [{'index': 4, 'name': '01.mkv', 'priority': 1}]))
    calls = []
    monkeypatch.setattr(B.anime, '_q', lambda method, path, **kw:
                        Reply([{'hash': hash_, 'state': 'stoppedDL'}]) if path == '/torrents/info'
                        else calls.append(path) or Reply())
    body = {'hash': hash_, 'anime_id': '42', 'selected_file_ids': [4],
            'matches': {'4': {'episode': 2, 'season': None, 'ep_type': 'episode'}}}
    response = client().post('/api/anime/batch/apply', json=body)
    assert response.status_code == 200
    assert '1' not in entry['episodes'] and entry['episodes']['2']['file_index'] == 4
    assert entry['positions'] == {'2': 120} and entry['watched'] == {'2': True}
    calls.clear()
    body['matches']['4']['episode'] = None
    assert client().post('/api/anime/batch/apply', json=body).status_code == 400
    assert not calls
    body.pop('matches')
    monkeypatch.setattr(B, '_raw_files', lambda h: ({'name': 'Batch'}, [
        {'index': 4, 'name': '01.mkv', 'priority': 1}, {'index': 5, 'name': 'copy 01.mkv', 'priority': 1}]))
    body['selected_file_ids'] = [4, 5]
    assert client().post('/api/anime/batch/apply', json=body).status_code == 400
    assert not calls


def test_relocation_preserves_reviewed_file_associations():
    from api.anime_relocation import _relocated_row
    row = {'episode_overrides': {'/mnt/c/Show/file.mkv': {'num': 7, 'ep_type': 'episode'}, 'legacy.mkv': 'hidden'}}
    changed = _relocated_row(row, {'locations': [{'source': '/mnt/c/Show', 'destination': '/mnt/e/Show'}]})
    assert changed['episode_overrides'] == {'/mnt/e/Show/file.mkv': {'num': 7, 'ep_type': 'episode'}, 'legacy.mkv': 'hidden'}
    assert '/mnt/c/Show/file.mkv' in row['episode_overrides']

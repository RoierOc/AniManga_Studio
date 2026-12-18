from flask import Flask
import pytest
from api import anime


class Reply:
    status_code = 200
    def __init__(self, data=None): self.data = data or []
    def json(self): return self.data
    def raise_for_status(self): pass


def setup(monkeypatch, tmp_path, folders):
    entry = {'title': 'Show', 'local_path': str(folders[0]), 'local_paths': list(map(str, folders[1:])),
             'episodes': {}, 'watched': {'1': True}, 'positions': {'2': 50}}
    library = {'42': entry}
    monkeypatch.setattr(anime, '_lib_read', lambda: library)
    monkeypatch.setattr(anime, '_lib_write', lambda value: None)
    monkeypatch.setattr(anime, '_scanpaths_read', lambda: {'paths': [str(tmp_path)], 'mappings': {}})
    monkeypatch.setattr(anime, '_scanpaths_write', lambda value: None)
    monkeypatch.setattr(anime, '_anime_settings_read', lambda: {})
    monkeypatch.setattr(anime, '_anime_save_dir', lambda title: '')
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda entry: [])
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: Reply())
    monkeypatch.setattr(anime, '_borrar_thumbs', lambda *args: None)
    app = Flask(__name__); app.register_blueprint(anime.anime_bp)
    return app.test_client(), library


def test_release_removes_own_folders_on_all_disks_and_keeps_card(monkeypatch, tmp_path):
    folders = [tmp_path / 'disk1' / 'Show', tmp_path / 'disk2' / 'Show']
    for folder in folders:
        folder.mkdir(parents=True)
        (folder / '1.spa.ass').write_text('subtitles')
        (folder / '1.es_injected').write_text('1')
    client, library = setup(monkeypatch, tmp_path, folders)
    response = client.post('/library/42/clear_episodes', json={'delete_files': True, 'remove_from_qbt': True})
    assert response.status_code == 200
    assert all(not folder.exists() for folder in folders)
    assert library['42']['watched'] == {'1': True}
    assert library['42']['positions'] == {'2': 50}


@pytest.mark.parametrize('protected', ['shared_folder', 'scan_root', 'shared_torrent'])
def test_release_rejects_shared_or_root_targets_before_deleting(monkeypatch, tmp_path, protected):
    folder = tmp_path / 'Show'; folder.mkdir()
    sub = folder / '1.spa.srt'; sub.write_text('keep')
    client, library = setup(monkeypatch, tmp_path, [folder])
    if protected == 'shared_folder': library['other'] = {'local_path': str(folder)}
    if protected == 'scan_root': monkeypatch.setattr(anime, '_scanpaths_read', lambda: {'paths': [str(folder)]})
    if protected == 'shared_torrent':
        library['42']['episodes'] = {'1': {'info_hash': 'abc'}}
        library['other'] = {'episodes': {'1': {'info_hash': 'abc'}}}
    response = client.post('/library/42/clear_episodes', json={'delete_files': True, 'remove_from_qbt': True})
    assert response.status_code == 409
    assert sub.read_text() == 'keep'


def test_release_cleans_old_residual_directory_without_episode_records(monkeypatch, tmp_path):
    folder = tmp_path / 'Show'; folder.mkdir()
    (folder / 'Film.spa.ass').write_text('residual')
    client, library = setup(monkeypatch, tmp_path, [folder])
    library['42'].pop('local_path')
    monkeypatch.setattr(anime, '_anime_save_dir', lambda title: str(folder))
    assert client.post('/library/42/clear_episodes', json={'delete_files': True, 'remove_from_qbt': True}).status_code == 200
    assert not folder.exists()
    assert '42' in library


def test_release_single_file_torrent_preserves_shared_download_directory(monkeypatch, tmp_path):
    video = tmp_path / 'Film.mkv'; video.write_bytes(b'video')
    sub = tmp_path / 'Film.spa.srt'; sub.write_text('subtitle')
    other = tmp_path / 'Other.mkv'; other.write_bytes(b'other video')
    client, library = setup(monkeypatch, tmp_path, [tmp_path])
    library['42'].pop('local_path')
    library['42']['episodes'] = {'1': {'info_hash': 'a' * 40}}
    detached = []
    def q(method, path, **kwargs):
        if path == '/torrents/info':
            return Reply([] if detached else [{'hash': 'a' * 40, 'save_path': str(tmp_path), 'content_path': str(video)}])
        if path == '/torrents/files': return Reply([{'name': 'Film.mkv', 'index': 0}])
        if path == '/torrents/delete': detached.append(kwargs['data']); return Reply()
        raise AssertionError(path)
    monkeypatch.setattr(anime, '_q', q)
    assert client.post('/library/42/clear_episodes', json={'delete_files': True, 'remove_from_qbt': True}).status_code == 200
    assert detached == [{'hashes': 'a' * 40, 'deleteFiles': 'false'}]
    assert not video.exists() and not sub.exists()
    assert other.read_bytes() == b'other video'
    assert tmp_path.exists()


def test_release_failure_does_not_forget_files_or_folder(monkeypatch, tmp_path):
    import api.anime_release as R
    folder = tmp_path / 'Show'; folder.mkdir()
    (folder / '1.spa.srt').write_text('keep')
    client, library = setup(monkeypatch, tmp_path, [folder])
    monkeypatch.setattr(R.shutil, 'rmtree', lambda *args: (_ for _ in ()).throw(PermissionError('locked')))
    response = client.post('/library/42/clear_episodes', json={'delete_files': True, 'remove_from_qbt': True})
    assert response.status_code == 500
    assert library['42']['local_path'] == str(folder)
    assert (folder / '1.spa.srt').exists()


def test_release_rejects_symlink_root(monkeypatch, tmp_path):
    real = tmp_path / 'Real'; real.mkdir()
    (real / '1.mkv').write_bytes(b'keep')
    link = tmp_path / 'Show'; link.symlink_to(real, target_is_directory=True)
    client, library = setup(monkeypatch, tmp_path, [link])
    assert client.post('/library/42/clear_episodes', json={'delete_files': True, 'remove_from_qbt': True}).status_code == 409
    assert (real / '1.mkv').read_bytes() == b'keep'


@pytest.mark.parametrize('target', ['/', '/etc', '/mnt/c/Users/Example', '/mnt/c/Windows/System32'])
def test_system_and_home_paths_never_reach_recursive_delete(monkeypatch, tmp_path, target):
    from pathlib import Path
    import api.anime_release as R
    calls = []
    monkeypatch.setattr(R.shutil, 'rmtree', lambda path: calls.append(path))
    client, _ = setup(monkeypatch, tmp_path, [Path(target)])
    assert client.post('/library/42/clear_episodes', json={'delete_files': True, 'remove_from_qbt': True}).status_code == 409
    assert not calls

from flask import Flask
from api import download, roots, mangadex


def client():
    app = Flask(__name__)
    app.register_blueprint(download.download_bp, url_prefix='/api/download')
    return app.test_client()


def test_removes_downloaded_and_upscaled_copies_and_tracking(monkeypatch, tmp_path):
    original, scaled = tmp_path / 'original', tmp_path / 'scaled'
    original.mkdir()
    scaled.mkdir()
    monkeypatch.setattr(roots, 'series_dirs', lambda title: [original])
    monkeypatch.setattr(roots, 'series_up_dirs', lambda title: [scaled])
    monkeypatch.setattr(mangadex, 'load_local_library', lambda: [{'id': 'followed', 'title': 'Manga'}])
    saved = []
    monkeypatch.setattr(mangadex, 'save_local_library', saved.append)
    result = client().delete('/api/download/delete_manga', json={'title': 'Manga', 'trackedId': 'followed'})
    assert result.status_code == 200
    assert not original.exists() and not scaled.exists()
    assert saved == [[]]


def test_permission_failure_is_reported_and_does_not_purge_tracking(monkeypatch, tmp_path):
    import shutil
    original = tmp_path / 'original'
    original.mkdir()
    monkeypatch.setattr(roots, 'series_dirs', lambda title: [original])
    monkeypatch.setattr(roots, 'series_up_dirs', lambda title: [])
    monkeypatch.setattr(mangadex, 'load_local_library', lambda: [{'id': 'followed', 'title': 'Manga'}])
    saved = []
    monkeypatch.setattr(mangadex, 'save_local_library', saved.append)
    def denied(path, **kwargs):
        if not kwargs.get('ignore_errors'):
            raise PermissionError('Disco no permite borrar')
    monkeypatch.setattr(shutil, 'rmtree', denied)
    result = client().delete('/api/download/delete_manga', json={'title': 'Manga'})
    assert result.status_code == 500
    assert 'Disco no permite borrar' in result.get_json()['error']
    assert original.exists() and saved == []


def test_internal_migration_directory_cannot_be_deleted(monkeypatch):
    monkeypatch.setattr(roots, 'series_dirs', lambda title: [])
    monkeypatch.setattr(roots, 'series_up_dirs', lambda title: [])
    monkeypatch.setattr(mangadex, 'load_local_library', lambda: [])
    result = client().delete('/api/download/delete_manga', json={'title': '_anime_moves'})
    assert result.status_code == 400

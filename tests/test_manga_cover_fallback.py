"""Portadas compartidas por PC/móvil: imagen válida, respaldo y caché sin crear mangas."""
import io

import pytest
from flask import Flask
from PIL import Image

from api import anilist, imgproxy, library, library_overview, mangadex, roots, runtime

PRIMARY = 'https://uploads.mangadex.org/covers/uuid/missing.jpg'
OFFICIAL = 'https://s4.anilist.co/file/anilistcdn/media/manga/cover/large/official.jpg'


@pytest.fixture
def covers(tmp_path, monkeypatch):
    image = io.BytesIO()
    Image.new('RGB', (20, 30), 'blue').save(image, 'PNG')
    official = tmp_path / 'official.png'
    official.write_bytes(image.getvalue())
    entries = [{'id': 'uuid', 'title': 'Obra', 'cover': PRIMARY, 'al_id': 42}]
    cache = {}
    monkeypatch.setattr(mangadex, 'load_local_library', lambda: entries)
    monkeypatch.setattr(library, '_load_cover_cache', lambda: {})
    monkeypatch.setattr(library_overview, '_identity', lambda title: {'al_id': 42})
    monkeypatch.setattr(anilist, 'cover_by_al_id', lambda al: OFFICIAL if al == 42 else None)
    monkeypatch.setattr(runtime, 'cache_get', lambda ns, key, ttl: cache.get((ns, key)))
    monkeypatch.setattr(runtime, 'cache_set', lambda ns, key, value, **kwargs: cache.__setitem__((ns, key), value))
    monkeypatch.setattr(imgproxy, '_fetch_and_cache', lambda url: official if url == OFFICIAL else None)
    monkeypatch.setattr(library, '_try_fetch_bytes', lambda url: image.getvalue() if url == OFFICIAL else None)
    monkeypatch.setattr(library, '_remote_cover_url', lambda title: OFFICIAL)
    monkeypatch.setattr(library, 'mark_changed', lambda: None)
    return tmp_path, entries, official, cache


def test_folder_without_thumbnail_uses_official_cover(covers):
    folder, entries, official, cache = covers
    assert library._fetch_persist_cover(folder) is True
    with Image.open(folder / 'cover.jpg') as image:
        assert image.size == (20, 30)


def test_tracked_without_download_uses_shared_cover_route(covers, monkeypatch):
    monkeypatch.setattr(roots, 'series_dirs', lambda title: [])
    app = Flask(__name__)
    app.register_blueprint(library.library_bp, url_prefix='/api/library')
    response = app.test_client().get('/api/library/thumb/Obra')
    assert response.status_code == 200
    assert response.mimetype.startswith('image/')
    assert not (covers[0] / 'Obra').exists()
    assert app.test_client().get('/api/library/thumb/Not-in-library').status_code == 404


def test_overview_routes_external_covers_through_backend(covers):
    rows = library_overview.build_overview([], covers[1])
    assert rows[0]['cover'].startswith('/api/library/thumb/Obra?')


def test_broken_local_cover_is_not_served_as_success(covers):
    folder = covers[0]
    (folder / 'cover.jpg').write_bytes(b'<html>not an image</html>')
    assert library._cover_file_response(folder) is None


def test_valid_primary_is_preserved_without_anilist_lookup(covers, monkeypatch):
    from api.manga_covers import remote_cover
    monkeypatch.setattr(imgproxy, '_fetch_and_cache', lambda url: covers[2])
    monkeypatch.setattr(anilist, 'cover_by_al_id', lambda al: pytest.fail('healthy primary must not be replaced'))
    assert remote_cover('Obra') == covers[2]


def test_html_200_is_rejected_and_successful_fallback_is_reused(covers, monkeypatch):
    from api.manga_covers import remote_cover
    bad = covers[0] / 'invalid.jpg'
    bad.write_bytes(b'<html>Access denied</html>')
    monkeypatch.setattr(imgproxy, '_fetch_and_cache', lambda url: bad if url == PRIMARY else covers[2])
    assert remote_cover('Obra') == covers[2]
    def cached_only(url):
        assert url == OFFICIAL
        return covers[2]
    monkeypatch.setattr(imgproxy, '_fetch_and_cache', cached_only)
    monkeypatch.setattr(anilist, 'cover_by_al_id', lambda al: pytest.fail('fallback already cached'))
    assert remote_cover('Obra') == covers[2]


def test_unavailable_cover_is_not_an_unknown_manga(covers, monkeypatch):
    monkeypatch.setattr(roots, 'series_dirs', lambda title: [])
    monkeypatch.setattr(imgproxy, '_fetch_and_cache', lambda url: None)
    app = Flask(__name__)
    app.register_blueprint(library.library_bp, url_prefix='/api/library')
    response = app.test_client().get('/api/library/thumb/Obra')
    assert response.status_code == 503
    assert response.headers['Cache-Control'] == 'no-store'
    assert response.headers['Retry-After'] == '5'
    assert covers[3] == {}


def test_valid_custom_cover_is_not_modified(covers):
    folder, _, original, _ = covers
    raw = original.read_bytes()
    (folder / 'cover.png').write_bytes(raw)
    response = library._cover_file_response(folder)
    assert response.data == raw
    assert (folder / 'cover.png').read_bytes() == raw

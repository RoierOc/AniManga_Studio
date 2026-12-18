import hashlib

import pytest
from flask import Flask

from api import anime


def encode(value):
    if isinstance(value, int):
        return b'i' + str(value).encode() + b'e'
    if isinstance(value, bytes):
        return str(len(value)).encode() + b':' + value
    if isinstance(value, list):
        return b'l' + b''.join(map(encode, value)) + b'e'
    return b'd' + b''.join(encode(k) + encode(v) for k, v in sorted(value.items())) + b'e'


def torrent(paths):
    info = {b'name': b'Serie', b'piece length': 16384, b'pieces': b'x' * 20,
            b'files': [{b'length': 42, b'path': [p.encode() for p in path.split('/')]} for path in paths]}
    return encode({b'info': info}), hashlib.sha1(encode(info)).hexdigest()


@pytest.mark.parametrize('paths,kind,count', [
    (['Serie S02E01.mkv', 'Serie S02E02.mkv'], 'batch', 2),
    (['S01/01.mkv', 'S02/01.mkv'], 'batch', 2),
    (['Serie - 01.mkv', 'subtitles/es.ass', 'fonts/font.ttf'], 'episode', 1),
    (['Serie - 01.mkv', 'Extras/NCOP01.mkv', 'sample.mkv'], 'episode', 1),
    (['Serie - 01 [1080p].mkv', 'Serie - 01 [720p].mkv'], 'package', 1),
    (['primero.mkv', 'segundo.mkv'], 'package', 0),
    (['subtitles/es.ass'], 'unknown', 0),
])
def test_inventory_not_weight_or_total_files_determines_content(paths, kind, count):
    from api.anime_torrent_content import read_torrent
    raw, digest = torrent(paths)
    result = read_torrent(raw, digest)
    assert result['kind'] == kind
    assert result['episode_count'] == count


def test_single_file_torrent_keeps_its_episode_number():
    from api.anime_torrent_content import read_torrent
    info = {b'name': b'Serie - 04.mkv', b'length': 20_000_000_000,
            b'piece length': 16384, b'pieces': b'x' * 20}
    result = read_torrent(encode({b'info': info}), hashlib.sha1(encode(info)).hexdigest())
    assert result['kind'] == 'episode' and result['episode'] == 4


@pytest.mark.parametrize('bad', [b'<html>Forbidden</html>', b'd4:infoi01ee',
                                    b'l' * 40 + b'e' * 40, b'd4:infode4:infodee'])
def test_malformed_or_deep_metadata_is_rejected(bad):
    from api.anime_torrent_content import read_torrent
    with pytest.raises(ValueError):
        read_torrent(bad, 'a' * 40)


def test_wrong_hash_and_unsafe_paths_are_rejected():
    from api.anime_torrent_content import read_torrent
    raw, digest = torrent(['Serie - 01.mkv'])
    with pytest.raises(ValueError):
        read_torrent(raw, 'f' * 40)
    raw, digest = torrent(['../outside.mkv'])
    with pytest.raises(ValueError):
        read_torrent(raw, digest)


def test_inspection_is_cached_without_touching_qbittorrent(monkeypatch):
    from api import anime_torrent_content as content
    raw, digest = torrent(['Serie - 01.mkv', 'Serie - 02.mkv'])
    cache, calls = {}, []
    monkeypatch.setattr(content, 'cache_get', lambda ns, key, ttl: cache.get(key))
    monkeypatch.setattr(content, 'cache_set', lambda ns, key, value, **kw: cache.update({key: value}))
    monkeypatch.setattr(anime, '_q', lambda *a, **kw: pytest.fail('Inspection must not use qBittorrent'))

    class Response:
        status_code = 200
        def raise_for_status(self): pass
        def iter_content(self, chunk_size): yield raw
        def close(self): pass

    def get(url, **kwargs):
        calls.append(url)
        assert kwargs['allow_redirects'] is False and kwargs['stream'] is True
        return Response()

    monkeypatch.setattr(anime._nyaa_http, 'get', get)
    app = Flask(__name__)
    app.register_blueprint(content.torrent_content_bp, url_prefix='/api/anime')
    client = app.test_client()
    for _ in range(2):
        response = client.get(f'/api/anime/torrents/inspect/1694734?hash={digest}')
        assert response.status_code == 200 and response.json['kind'] == 'batch'
    assert calls == ['https://nyaa.si/download/1694734.torrent']
    assert client.get('/api/anime/torrents/inspect/1?hash=invalid').status_code == 400


def test_season_marker_is_not_an_episode_number():
    assert anime._parse_episode('[MTBB] Serie S02 (BD 1080p)') == -1
    assert anime._parse_episode('Serie S02E03 [1080p]') == 3
    assert anime._parse_episode('Serie S02 - 04 [1080p]') == 4


@pytest.mark.parametrize('status,payload', [(302, b''), (200, b'x' * 65)])
def test_redirects_and_oversized_responses_are_not_cached(monkeypatch, status, payload):
    from api import anime_torrent_content as content
    monkeypatch.setattr(content, '_MAX_BYTES', 64)
    monkeypatch.setattr(content, 'cache_get', lambda *a: None)
    monkeypatch.setattr(content, 'cache_set', lambda *a, **kw: pytest.fail('Must not cache an error'))
    closed = []

    class Response:
        status_code = status
        def raise_for_status(self): pass
        def iter_content(self, chunk_size): yield payload
        def close(self): closed.append(True)

    monkeypatch.setattr(anime._nyaa_http, 'get', lambda *a, **kw: Response())
    app = Flask(__name__)
    app.register_blueprint(content.torrent_content_bp, url_prefix='/api/anime')
    response = app.test_client().get('/api/anime/torrents/inspect/1?hash=' + 'a' * 40)
    assert response.status_code == 502
    assert response.json['content_status'] == 'unavailable'
    assert closed == [True]

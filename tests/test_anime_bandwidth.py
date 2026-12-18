from types import SimpleNamespace

from flask import Flask
from api import anime_bandwidth as B


def test_download_limit_roundtrip_and_restore_without_touching_upload(monkeypatch):
    app = Flask(__name__)
    app.register_blueprint(B.anime_bandwidth_bp, url_prefix='/api/anime')
    calls = []
    current = [4 * 1024**2]
    def q(method, path, **kwargs):
        calls.append(path)
        if method == 'post':
            current[0] = int(kwargs['data']['limit'])
        return SimpleNamespace(text=str(current[0]), raise_for_status=lambda: None)
    monkeypatch.setattr(B, '_q', q)
    client = app.test_client()
    assert client.get('/api/anime/qbt/bandwidth').json == {'limit_bytes': 4 * 1024**2}
    limited = client.post('/api/anime/qbt/bandwidth', json={'limit_bytes': 1024**2})
    assert limited.json == {'limit_bytes': 1024**2, 'previous_limit_bytes': 4 * 1024**2}
    assert client.post('/api/anime/qbt/bandwidth', json={'limit_bytes': limited.json['previous_limit_bytes']}).json['limit_bytes'] == 4 * 1024**2
    assert client.post('/api/anime/qbt/bandwidth', json={'limit_bytes': 0}).json['limit_bytes'] == 0
    assert set(calls) == {'/transfer/downloadLimit', '/transfer/setDownloadLimit'}
    for bad in (-1, True, 1.5, '100', 4 * 1024**3 + 1):
        assert client.post('/api/anime/qbt/bandwidth', json={'limit_bytes': bad}).status_code == 400


def test_unavailable_qbt_is_not_reported_as_unlimited(monkeypatch):
    app = Flask(__name__)
    app.register_blueprint(B.anime_bandwidth_bp, url_prefix='/api/anime')
    def unavailable(*args, **kwargs):
        raise ConnectionError('Sin conexión')
    monkeypatch.setattr(B, '_q', unavailable)
    response = app.test_client().get('/api/anime/qbt/bandwidth')
    assert response.status_code == 502
    assert 'limit_bytes' not in response.json

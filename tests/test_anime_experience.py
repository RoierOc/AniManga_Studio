from types import SimpleNamespace

import pytest
from flask import Flask

from api import anime, anime_experience as E, history_store as H


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setattr(E, 'manga_dir', lambda: tmp_path)
    monkeypatch.setattr(H, 'manga_dir', lambda: tmp_path)
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'last_watched_at': 123}})
    app = Flask(__name__)
    app.register_blueprint(E.anime_experience_bp, url_prefix='/api/anime')
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    return app.test_client()


def test_priority_checks_queue_and_moves_only_requested_torrent(client, monkeypatch):
    calls = []
    def q(method, path, **kwargs):
        calls.append((method, path, kwargs))
        return SimpleNamespace(json=lambda: {'queueing_enabled': True}, raise_for_status=lambda: None)
    monkeypatch.setattr(anime, '_q', q)
    response = client.post('/api/anime/qbt/action', json={'action': 'priority', 'hash': 'a' * 40})
    assert response.status_code == 200
    assert calls[-1] == ('post', '/torrents/topPrio', {'data': {'hashes': 'a' * 40}})
    assert client.post('/api/anime/qbt/action', json={'action': 'priority', 'hash': 'a|b'}).status_code == 400


def test_disabled_queue_does_not_change_global_preferences(client, monkeypatch):
    calls = []
    def q(method, path, **kwargs):
        calls.append(path)
        return SimpleNamespace(json=lambda: {'queueing_enabled': False}, raise_for_status=lambda: None)
    monkeypatch.setattr(anime, '_q', q)
    assert client.post('/api/anime/qbt/action', json={'action': 'priority', 'hash': 'a' * 40}).status_code == 409
    assert calls == ['/app/preferences']


@pytest.mark.parametrize('statuses, expected, endpoint', [
    ([200], 200, '/torrents/pause'),
    ([404, 200], 200, '/torrents/stop'),
    ([500], 500, '/torrents/pause'),
    ([404, 503], 500, '/torrents/stop'),
])
def test_bulk_pause_checks_qbt_result_and_v5_fallback(client, monkeypatch, statuses, expected, endpoint):
    from requests import Response
    calls = []
    hashes = 'a' * 40 + '|' + 'b' * 40
    def q(method, path, **kwargs):
        calls.append((path, kwargs['data']['hashes']))
        response = Response()
        response.status_code = statuses[len(calls) - 1]
        return response
    monkeypatch.setattr(anime, '_q', q)
    response = client.post('/api/anime/qbt/action', json={'action': 'pause', 'hash': hashes})
    assert response.status_code == expected
    assert calls[-1] == (endpoint, hashes)


def test_hide_is_persisted_and_reversible_without_changing_library(client):
    response = client.post('/api/anime/experience/hide', json={'anime_id': '42'})
    assert response.status_code == 200
    assert response.json['hidden']['42'] >= 123
    assert client.get('/api/anime/experience').json == response.json
    assert anime._lib_read()['42']['last_watched_at'] == 123
    restored = client.post('/api/anime/experience/hide', json={'anime_id': '42', 'restore': True})
    assert restored.json['hidden'] == {}


def test_retired_scene_endpoints_are_not_available(client):
    assert client.post('/api/anime/bookmarks', json={}).status_code == 404
    assert client.delete('/api/anime/bookmarks/old').status_code == 404


def test_remove_history_keeps_other_visits_and_other_series(client):
    entries = [
        {'anime_id': '42', 'episode': 3, 'watched_at': 100},
        {'anime_id': '42', 'episode': 3, 'watched_at': 200},
        {'anime_id': '7', 'episode': 3, 'watched_at': 100},
    ]
    H.write_json_atomic(H._paths('watch')[0], entries)
    assert client.post('/api/anime/history/remove', json=entries[0]).status_code == 200
    assert H.read_live('watch') == entries[1:]


@pytest.mark.parametrize("action", ["delete", "recheck"])
def test_queue_rejection_is_not_success(client, monkeypatch, action):
    from requests import Response
    response = Response()
    response.status_code = 409
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: response)
    result = client.post('/api/anime/qbt/action', json={'action': action, 'hash': 'b' * 40})
    assert result.status_code >= 400 and result.json.get('error')


@pytest.mark.parametrize("action, hashes", [
    ("pause", "all"), ("resume", "a" * 40 + "|all"),
    ("delete", "a" * 40 + "|" + "b" * 40), ("delete", "all"),
])
def test_queue_requires_explicit_targets(client, monkeypatch, action, hashes):
    monkeypatch.setattr(anime, '_q', lambda *a, **kw: pytest.fail('No debe enviar la orden'))
    result = client.post('/api/anime/qbt/action', json={'action': action, 'hash': hashes})
    assert result.status_code == 400

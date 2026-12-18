import sys
from pathlib import Path
import pytest
from flask import Flask

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))


@pytest.fixture
def client(tmp_path, monkeypatch):
    import api.anime as anime
    from api.anime_progress import progress_bp
    from api.runtime import write_json_atomic
    path = tmp_path / 'anime.json'
    write_json_atomic(path, {'42': {'title': 'Prueba', 'positions': {'1': 300},
                                  'progress_ts': {'1': 2000}, 'durations': {'1': 1400}}})
    monkeypatch.setattr(anime, '_lib_path', lambda: path)
    monkeypatch.setattr(anime, '_history_append', lambda *a: None)
    app = Flask(__name__)
    app.register_blueprint(progress_bp, url_prefix='/api/anime/progress')
    return app.test_client(), path


def send(client, ts, episode=1, position=400):
    return client.post('/api/anime/progress/sync', json={'episodes': [
        {'anime_id': '42', 'episode': episode, 'position': position,
         'duration': 1400, 'ended': False, 'ts': ts}]})


def test_old_offline_position_returns_current_without_overwriting(client):
    c, _ = client
    response = send(c, 1000).get_json()['episodes'][0]
    assert response['position'] == 300 and response['ts'] == 2000
    assert response['applied'] is False


def test_newer_and_other_episode_are_independent(client):
    c, _ = client
    assert send(c, 3000).get_json()['episodes'][0]['position'] == 400
    assert send(c, 1000, episode=2).get_json()['episodes'][0]['applied'] is True
    assert send(c, 3000, position=900).get_json()['episodes'][0]['position'] == 400


def test_missing_series_and_invalid_times_are_not_confirmed(client):
    c, _ = client
    assert send(c, -1).status_code == 400
    assert send(c, 10**16).status_code == 400
    response = c.post('/api/anime/progress/sync', json={'episodes': [
        {'anime_id':'missing','episode':1,'position':100,'duration':1400,'ts':1000}]})
    assert response.get_json()['episodes'][0]['missing'] is True


def test_clock_skew_and_invalid_json_leave_state_intact(client):
    c, path = client
    before = path.read_bytes()
    assert c.post('/api/anime/progress/sync', json=[]).status_code == 400
    assert c.post('/api/anime/progress/sync', json={'client_now':1,'episodes':[]}).status_code == 400
    assert path.read_bytes() == before


def test_completed_episode_and_explicit_unwatch_are_versioned(client, monkeypatch):
    import api.anime as anime
    c, path = client
    history = []
    monkeypatch.setattr(anime,'_history_append',lambda *a: history.append(a))
    response = send(c, 3000, position=1399).get_json()['episodes'][0]
    assert response['watched'] is True and response['position'] == 0
    assert history[0][-1] == 3
    app = Flask(__name__)
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    result = app.test_client().post('/api/anime/library/42/watched',json={'episode':1})
    assert result.get_json()['watched'] is False
    assert send(c, 3000).get_json()['episodes'][0]['watched'] is False


def test_older_other_episode_does_not_move_the_anchor_within_same_second(client):
    import json
    c, path = client
    data = json.loads(path.read_text())
    data['42'].update(last_ep='2',last_watched_at=4,last_progress_ts=4900)
    path.write_text(json.dumps(data))
    assert send(c,4300).get_json()['episodes'][0]['applied'] is True
    assert json.loads(path.read_text())['42']['last_ep'] == '2'

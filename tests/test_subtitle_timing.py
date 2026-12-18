import pytest
from flask import Flask
from api import anime, language_study as study
from api import subtitle_timing as timing


@pytest.fixture
def env(tmp_path, monkeypatch):
    video = tmp_path / 'episode.mkv'
    video.write_bytes(b'video')
    sub = tmp_path / 'episode.es.srt'
    sub.write_text('1\n00:00:10,000 --> 00:00:12,000\nHola\n\n2\n00:01:50,000 --> 00:01:52,000\nAdiós\n', encoding='utf8')
    monkeypatch.setattr(timing, 'ROOT', tmp_path / 'timing')
    monkeypatch.setattr(anime, 'resolve_episode_video', lambda data: (str(video), None))
    monkeypatch.setattr(study, '_probe', lambda path: [])
    monkeypatch.setattr(anime, '_video_to_win', lambda path: str(path))
    study._cache.clear()
    app = Flask(__name__)
    app.register_blueprint(timing.timing_bp, url_prefix='/api/subtitle/timing')
    body = {'anime_id': 'test', 'episode': 1, 'local_path': str(video),
            'track': {'external': True, 'win_path': str(sub)}}
    return app.test_client(), body, video, sub


def test_prepare_save_and_restore_without_changing_original(env):
    client, body, video, sub = env
    original = sub.read_bytes()
    prepared = client.post('/api/subtitle/timing/prepare', json=body)
    assert prepared.status_code == 200
    result = prepared.json
    assert len(result['segments']) == 2
    assert not timing.ROOT.exists()
    anchor = {'segment_id': result['segments'][0]['id'], 'video_time': 12.5}
    saved = client.post('/api/subtitle/timing/save', json={**body, 'key': result['key'], 'anchors': [anchor]})
    assert saved.status_code == 200
    assert saved.json['timing'] == {'delay': 2.5, 'speed': 1.0}
    track = {'external': True, 'win_path': str(sub), 'title': sub.name}
    timing.annotate(video, [track])
    assert track['timing'] == saved.json['timing']
    assert sub.read_bytes() == original
    assert video.read_bytes() == b'video'
    sub.write_text(sub.read_text() + '\n', encoding='utf8')
    fresh = {'external': True, 'win_path': str(sub), 'title': sub.name}
    timing.annotate(video, [fresh])
    assert fresh['timing'] == {'delay': 0.0, 'speed': 1.0}
    assert client.post('/api/subtitle/timing/save', json={**body, 'key': result['key'], 'anchors': [anchor]}).status_code == 409


def test_two_anchors_calculate_linear_drift_and_reset(env):
    client, body, _, _ = env
    result = client.post('/api/subtitle/timing/prepare', json=body).json
    anchors = [{'segment_id': row['id'], 'video_time': at} for row, at in zip(result['segments'], [12, 116])]
    response = client.post('/api/subtitle/timing/save', json={**body, 'key': result['key'], 'anchors': anchors})
    assert response.status_code == 200
    assert response.json['timing']['speed'] == pytest.approx(1.04)
    assert response.json['timing']['delay'] == pytest.approx(1.6)
    reset = client.post('/api/subtitle/timing/save', json={**body, 'key': result['key'], 'anchors': []})
    assert reset.status_code == 200
    assert reset.json['timing']['speed'] == 1
    assert client.post('/api/subtitle/timing/prepare', json=body).json['anchors'] == []


@pytest.mark.parametrize('anchors', [None, [{'segment_id': 'foreign', 'video_time': 2}],
    [{'segment_id': 'x', 'video_time': True}], [{'segment_id': 'x', 'video_time': -1}]])
def test_rejects_invalid_anchors_without_writing(env, anchors):
    client, body, _, _ = env
    result = client.post('/api/subtitle/timing/prepare', json=body).json
    response = client.post('/api/subtitle/timing/save', json={**body, 'key': result['key'], 'anchors': anchors})
    assert response.status_code == 400
    assert not timing.ROOT.exists()


def test_authorization_failure_is_not_an_empty_track(env, monkeypatch):
    client, body, _, _ = env
    monkeypatch.setattr(anime, 'resolve_episode_video', lambda data: (None, ('private path', 403)))
    response = client.post('/api/subtitle/timing/prepare', json=body)
    assert response.status_code == 403
    assert 'private path' not in response.text


def test_reversed_anchors_are_rejected(env):
    client, body, _, _ = env
    result = client.post('/api/subtitle/timing/prepare', json=body).json
    anchors = [{'segment_id': row['id'], 'video_time': at} for row, at in zip(result['segments'], [12, 4])]
    assert client.post('/api/subtitle/timing/save', json={**body, 'key': result['key'], 'anchors': anchors}).status_code == 400


def test_cinema_uses_the_shared_authorized_local_resolver(env):
    client, body, _, _ = env
    response = client.post('/api/subtitle/timing/prepare', json={**body, 'anime_id': ''})
    assert response.status_code == 200


def test_non_text_embedded_track_is_explained(env, monkeypatch):
    client, body, _, _ = env
    monkeypatch.setattr(study, '_probe', lambda path: [{'codec_type': 'subtitle', 'codec_name': 'hdmv_pgs_subtitle', 'index': 2}])
    response = client.post('/api/subtitle/timing/prepare', json={**body, 'track': {'external': False, 'index': 0}})
    assert response.status_code == 422
    assert response.json['code'] == 'non_text_subtitle'


def test_corrupt_saved_state_is_reported_and_save_can_repair_it(env):
    client, body, _, _ = env
    prepared = client.post('/api/subtitle/timing/prepare', json=body).json
    timing.ROOT.mkdir()
    (timing.ROOT / (prepared['key'] + '.json')).write_text('{broken')
    assert client.post('/api/subtitle/timing/prepare', json=body).status_code == 500
    result = client.post('/api/subtitle/timing/save', json={**body, 'key': prepared['key'], 'anchors': []})
    assert result.status_code == 200


def test_foreign_subtitle_path_is_never_opened(env, tmp_path):
    client, body, _, _ = env
    foreign = tmp_path / 'unrelated.srt'
    foreign.write_text('secret')
    response = client.post('/api/subtitle/timing/prepare', json={**body, 'track': {'external': True, 'win_path': str(foreign)}})
    assert response.status_code == 409
    assert 'secret' not in response.text

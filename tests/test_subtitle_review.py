from pathlib import Path
from flask import Flask
from api import subtitle_review as R


def setup_review(tmp_path, monkeypatch):
    monkeypatch.setattr(R, 'ROOT', tmp_path / 'reviews')
    from api import subtitle_batch
    monkeypatch.setattr(subtitle_batch, '_save_batches', lambda: None)
    video = tmp_path / 'episode.mkv'; video.write_bytes(b'video')
    source = tmp_path / 'source.srt'; source.write_text('1\n00:00:01,000 --> 00:00:03,000\nHello\n')
    candidate = tmp_path / 'candidate.srt'; candidate.write_text('1\n00:00:01,000 --> 00:00:03,000\nHola\n')
    previous = video.with_suffix('.spa.srt'); previous.write_text('1\n00:00:01,000 --> 00:00:03,000\nAnterior\n')
    app = Flask(__name__); app.register_blueprint(R.review_bp)
    return video, source, candidate, previous, app.test_client()


def test_preserves_both_versions_and_explicitly_activates_with_timing(tmp_path, monkeypatch):
    video, source, candidate, previous, client = setup_review(tmp_path, monkeypatch)
    assert R.preserve('job', video, source, candidate, {'label': 'Proveedor de prueba'})
    assert 'Anterior' in previous.read_text()
    data = client.get('/review/job').json
    assert data['source'][0]['start'] == '00:00:01,000'
    assert data['versions'][0]['rows'][0]['text'] == 'Hola'
    assert client.post('/review/job/activate', json={'version':'0'}).status_code == 200
    assert 'Hola' in previous.read_text() and video.read_bytes() == b'video'
    assert client.post('/review/job/activate', json={'version':'1'}).status_code == 200
    assert 'Anterior' in previous.read_text()


def test_refuses_stale_versions_and_client_paths(tmp_path, monkeypatch):
    video, source, candidate, previous, client = setup_review(tmp_path, monkeypatch)
    R.preserve('job', video, source, candidate, {'label':'Test'})
    previous.write_text('Cambio externo')
    assert client.post('/review/job/activate', json={'version':'0'}).status_code == 409
    assert previous.read_text() == 'Cambio externo'
    assert client.post('/review/job/activate', json={'version':'../../candidate'}).status_code == 400

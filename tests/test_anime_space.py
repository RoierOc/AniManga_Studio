from flask import Flask
from api import anime_space as S


def test_space_known_unknown_and_selected_remaining(monkeypatch, tmp_path):
    monkeypatch.setattr(S, '_local_qbt', lambda: True)
    monkeypatch.setattr(S.anime, '_anime_save_dir', lambda title: str(tmp_path / title))
    monkeypatch.setattr(S.anime, '_q', lambda *a, **kw: type('Reply', (), {'json': lambda self: {}})())
    monkeypatch.setattr(S.shutil, 'disk_usage', lambda path: type('Usage', (), {'free': 150})())
    app = Flask(__name__)
    app.register_blueprint(S.anime_space_bp)
    client = app.test_client()
    data = client.post('/qbt/space', json={'anime_title': 'Serie', 'required_bytes': 200}).get_json()
    assert data['free_bytes'] == 150 and data['insufficient'] is True
    monkeypatch.setattr(S.anime_batch, '_raw_files', lambda h: ({'save_path': str(tmp_path)}, [
        {'index': 1, 'size': 100, 'progress': .5}, {'index': 2, 'size': 1000, 'progress': 0}]))
    data = client.post('/qbt/space', json={'hash': 'a' * 40, 'selected_file_ids': [1]}).get_json()
    assert data['required_bytes'] == 50 and data['insufficient'] is False
    assert client.post('/qbt/space', json={'hash': 'a' * 40, 'selected_file_ids': [9]}).status_code == 400
    monkeypatch.setattr(S.anime, '_q', lambda *a, **kw: type('Reply', (), {'json': lambda self: {'temp_path_enabled': True, 'temp_path': str(tmp_path)}})())
    data = client.post('/qbt/space', json={'required_bytes': 200}).get_json()
    assert data['temporary_destination'] == str(tmp_path) and data['insufficient'] is True
    monkeypatch.setattr(S, '_local_qbt', lambda: False)
    data = client.post('/qbt/space', json={'required_bytes': None}).get_json()
    assert data['free_bytes'] is None and data['required_bytes'] is None and data['insufficient'] is None

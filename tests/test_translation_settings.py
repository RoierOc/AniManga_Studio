import pytest
from flask import Flask
from api import translation_settings as C


@pytest.fixture
def client(monkeypatch):
    overlay = {}
    monkeypatch.setattr(C, 'get_secret', lambda k, default='': overlay.get(k, default))
    monkeypatch.setattr(C, 'set_secrets', lambda values: overlay.update(values))
    app = Flask(__name__); app.register_blueprint(C.translation_bp, url_prefix='/api/translation')
    return app.test_client()


def test_key_not_returned_and_snapshot_stays_frozen(client):
    response = client.post('/api/translation/settings', json={'provider': 'cohere', 'COHERE_API_KEY': 'private-key', 'prompt': 'old'})
    assert response.status_code == 200 and 'private-key' not in response.text
    assert response.json['cohere_key_set'] is True
    frozen = C.snapshot()
    client.post('/api/translation/settings', json={'prompt': 'new'})
    assert frozen['prompt'] == 'old' and C.snapshot()['prompt'] == 'new'


def test_invalid_settings_are_not_saved(client):
    assert client.post('/api/translation/settings', json={'provider': 'other'}).status_code == 400
    assert client.post('/api/translation/settings', json={'codex_model': '--help'}).status_code == 400
    assert client.post('/api/translation/settings', json={'prompt': 'x' * 16001}).status_code == 400
    assert C.snapshot()['provider'] == 'codex'


def test_remote_cannot_configure_or_start_login(client):
    for path in ('settings', 'login', 'test'):
        assert client.post('/api/translation/' + path, json={}, environ_base={'REMOTE_ADDR': '192.0.2.5'}).status_code == 403


def test_api_keys_not_inherited_by_codex(monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'secret'); monkeypatch.setenv('CODEX_API_KEY', 'secret')
    assert 'OPENAI_API_KEY' not in C.codex_environment() and 'CODEX_API_KEY' not in C.codex_environment()

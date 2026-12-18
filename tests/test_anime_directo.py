from flask import Flask
from requests import Response

from api import anime_directo, config_store


def test_directo_uses_authorized_library_and_preserves_episode_identity(monkeypatch):
    app = Flask(__name__)
    app.before_request(config_store.modo_por_peticion)
    app.register_blueprint(anime_directo.anime_directo_bp)
    hash_code = config_store._hash_code("test-code")
    monkeypatch.setattr(config_store, "get_secret", lambda key: hash_code)
    forwarded = []

    def send(method, url, **options):
        forwarded.append((options["headers"]["X-Animanga-Library-Mode"],
                          options["params"]["episode_key"]))
        response = Response()
        response.status_code = 204
        response._content = b""
        return response

    monkeypatch.setattr(anime_directo.requests, "request", send)
    with app.test_client() as client:
        url = "/directo/42/1?episode_key=sp00e001"
        assert client.post(url, headers={"X-Hidden-Code": "test-code"}).status_code == 204
        assert client.post(url, headers={"X-Animanga-Library-Mode": "hidden"}).status_code == 204
    assert forwarded == [("hidden", "sp00e001"), ("normal", "sp00e001")]

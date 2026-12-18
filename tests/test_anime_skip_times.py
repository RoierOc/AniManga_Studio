"""AniSkip distingue una respuesta válida vacía de un fallo del servicio."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))


def _client():
    from flask import Flask
    from api import anime

    app = Flask(__name__)
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    return app.test_client()


def test_ani_skip_sin_intervalos_es_un_vacio_valido(monkeypatch):
    from api import anime

    monkeypatch.setattr(anime, '_aniskip_cache', {})

    class Response:
        @staticmethod
        def raise_for_status():
            pass

        @staticmethod
        def json():
            return {'results': []}

    monkeypatch.setattr(anime._http, 'get', lambda *args, **kwargs: Response())

    response = _client().get('/api/anime/skip_times/42/3')

    assert response.status_code == 200
    assert response.get_json() == {}
    assert (42, 3) in anime._aniskip_cache


def test_fallo_de_ani_skip_es_502_y_queda_observable(monkeypatch):
    from api import anime

    monkeypatch.setattr(anime, '_aniskip_cache', {})
    errors = []
    monkeypatch.setattr(anime, 'record_error', lambda *args, **kwargs: errors.append((args, kwargs)))

    def fail(*args, **kwargs):
        raise ConnectionError('AniSkip fuera de línea')

    monkeypatch.setattr(anime._http, 'get', fail)

    response = _client().get('/api/anime/skip_times/42/3')

    assert response.status_code == 502
    assert 'AniSkip fuera de línea' in response.get_json()['error']
    assert errors and errors[0][1]['op'] == 'aniskip'
    assert (42, 3) not in anime._aniskip_cache


def test_confirmed_404_is_cached_but_expires(monkeypatch):
    from api import anime
    monkeypatch.setattr(anime, '_aniskip_cache', {})
    clock = [10]
    monkeypatch.setattr(anime.time, 'monotonic', lambda: clock[0])
    calls = []

    class Missing:
        status_code = 404
        def json(self):
            return {'found': False, 'results': [], 'statusCode': 404}
        def raise_for_status(self):
            raise AssertionError('Confirmed absence is not a provider failure')

    monkeypatch.setattr(anime._http, 'get', lambda *a, **kw: calls.append(a) or Missing())
    client = _client()
    assert client.get('/api/anime/skip_times/42/3').get_json() == {}
    assert client.get('/api/anime/skip_times/42/3').status_code == 200
    assert len(calls) == 1
    clock[0] += anime._ANISKIP_MISS_TTL + 1
    assert client.get('/api/anime/skip_times/42/3').status_code == 200
    assert len(calls) == 2


def test_unrecognized_404_remains_an_error_and_is_not_cached(monkeypatch):
    from api import anime
    monkeypatch.setattr(anime, '_aniskip_cache', {})
    errors = []
    monkeypatch.setattr(anime, 'record_error', lambda *a, **kw: errors.append(kw))

    class Broken:
        status_code = 404
        def json(self):
            return {'error': 'Route missing'}
        def raise_for_status(self):
            raise ConnectionError('Wrong endpoint')

    monkeypatch.setattr(anime._http, 'get', lambda *a, **kw: Broken())
    assert _client().get('/api/anime/skip_times/42/3').status_code == 502
    assert errors
    assert not anime._aniskip_cache


def test_skip_cache_is_bounded(monkeypatch):
    from api import anime
    monkeypatch.setattr(anime, '_aniskip_cache', {})
    monkeypatch.setattr(anime, '_ANISKIP_CACHE_MAX', 2)

    class Found:
        status_code = 200
        def raise_for_status(self):
            pass
        def json(self):
            return {'results': [{'skipType': 'op', 'interval': {'startTime': 5, 'endTime': 90}}]}

    monkeypatch.setattr(anime._http, 'get', lambda *a, **kw: Found())
    client = _client()
    for episode in range(4):
        assert client.get(f'/api/anime/skip_times/42/{episode}').get_json() == {'op_start': 5, 'op_end': 90}
    assert len(anime._aniskip_cache) == 2

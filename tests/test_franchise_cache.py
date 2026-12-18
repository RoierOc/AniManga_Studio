"""Una franquicia ya resuelta debe servir todas sus entregas sin volver a AniList."""
import sys
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))


def test_franchise_disk_cache_is_shared_and_keeps_library_current(tmp_path, monkeypatch):
    import api.anime as A
    from flask import Flask
    monkeypatch.setattr(A, '_AL_CACHE_PATH', tmp_path / 'cache.json')
    library = {}
    monkeypatch.setattr(A, '_lib_read', lambda: library)
    calls = []

    def post(query, variables):
        key = variables['id']
        calls.append(key)
        node = {'id': key, 'title': {'english': f'Serie {key}'},
                'relations': {'edges': [{'relationType': 'SEQUEL', 'node': {'id': 2, 'type': 'ANIME'}}] if key == 1 else []}}
        class Response:
            def json(self): return {'data': {'Media': node}}
        return Response()

    monkeypatch.setattr(A, '_anilist_post', post)
    app = Flask(__name__)
    app.register_blueprint(A.anime_bp, url_prefix='/api/anime')
    client = app.test_client()
    initial = client.get('/api/anime/franchise/1').get_json()
    assert len(initial['items']) == 2
    assert initial['links'] == [{'from': 1, 'to': 2, 'type': 'SEQUEL'}]
    library['second'] = {'al_id': 2}
    result = client.get('/api/anime/franchise/2').get_json()
    assert calls == [1, 2]
    assert [i['al_id'] for i in result['items'] if i['is_current']] == [2]
    assert result['items'][1]['in_library'] is True
    # Las otras escrituras de metadatos no pueden borrar la franquicia guardada.
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda key: A._al_cache_set('tags', key, {'rank': key}), range(12)))
    assert all(A._al_cache_get('tags', key) == {'rank': key} for key in range(12))
    assert A._al_cache_get('franchise', 2) is not None

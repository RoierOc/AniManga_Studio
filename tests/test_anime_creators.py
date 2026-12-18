from flask import Flask


def test_creators_cache_roles_and_catalogue_validation(monkeypatch):
    import api.anime_creators as A
    cache, calls = {}, []
    monkeypatch.setattr(A, 'cache_get', lambda namespace, key, ttl: cache.get(key))
    monkeypatch.setattr(A, 'cache_set', lambda namespace, key, value, **kwargs: cache.update({key: value}))
    def query(text, variables):
        calls.append(variables)
        if 'Media(id:' in text:
            return {'Media': {'characters': {'nodes': [{'id': 77, 'name': {'full': 'Ana'}}]}, 'studios': {'nodes': [{'id': 1, 'name': 'Studio'}]}, 'staff': {'edges': [
                {'role': 'Director', 'node': {'id': 2, 'name': {'full': 'Director real'}}},
                {'role': 'Music', 'node': {'id': 4, 'name': {'full': 'Compositor'}, 'image': {'large': 'portrait'}}},
                {'role': 'Animation Director', 'node': {'id': 3, 'name': {'full': 'Otro puesto'}}}]}}}
        return {'Staff': {'name': {'full': 'Director real'}, 'works': {'pageInfo': {'hasNextPage': True}, 'edges': [
            {'staffRole': 'Director', 'node': {'id': 5, 'type': 'ANIME', 'title': {'english': 'Anime'}, 'genres': ['Drama']}},
            {'staffRole': 'Storyboard', 'node': {'id': 5, 'type': 'ANIME', 'title': {'english': 'Anime'}}},
            {'node': {'id': 6, 'type': 'MANGA'}}, {'node': {'id': 7, 'type': 'ANIME', 'isAdult': True}}]}}}
    monkeypatch.setattr(A, '_query', query)
    app = Flask(__name__)
    app.register_blueprint(A.anime_creators_bp)
    client = app.test_client()
    people = client.get('/creators/42').get_json()['creators']
    assert [person['name'] for person in people] == ['Studio', 'Director real', 'Compositor']
    assert people[-1]['role'] == 'Música'
    assert people[-1]['image'] == 'portrait'
    assert client.get('/creators/42').json['characters'] == [{'id': 77, 'name': 'Ana', 'image': None}]
    assert len(calls) == 1
    result = client.get('/creator/staff/2?sort=score').get_json()
    assert len(result['results']) == 1
    assert result['results'][0]['roles'] == ['Director', 'Storyboard']
    assert result['hasNextPage'] is True
    assert client.get('/creator/unknown/2').status_code == 400
    assert client.get('/creator/staff/2?page=abc').status_code == 400
    assert client.get('/creator/staff/2?sort=bad').status_code == 400
    monkeypatch.setattr(A, '_query', lambda *args: {'_error': 'AniList falló'})
    assert client.get('/creators/999').status_code == 502


def test_music_catalogue_excludes_theme_songs(monkeypatch):
    import api.anime_creators as A
    monkeypatch.setattr(A, 'cache_get', lambda *args: None)
    monkeypatch.setattr(A, 'cache_set', lambda *args, **kwargs: None)
    monkeypatch.setattr(A, '_query', lambda *args: {'Staff': {'works': {'edges': [
        {'staffRole': role, 'node': {'id': index, 'type': 'ANIME'}}
        for index, role in enumerate(('Music', 'Theme Song Composition', 'Director'), 1)
    ], 'pageInfo': {'hasNextPage': True}}}})
    app = Flask(__name__); app.register_blueprint(A.anime_creators_bp)
    client = app.test_client()
    result = client.get('/creator/staff/4?role=music').json
    assert [work['al_id'] for work in result['results']] == [1]
    assert result['hasNextPage'] is True
    assert client.get('/creator/studio/4?role=music').status_code == 400


def test_credits_include_music_on_later_pages(monkeypatch):
    import api.anime_creators as A
    monkeypatch.setattr(A, 'cache_get', lambda *args: None)
    monkeypatch.setattr(A, 'cache_set', lambda *args, **kwargs: None)
    def query(text, variables):
        page = variables['page']
        return {'Media': {'staff': {'pageInfo': {'hasNextPage': page == 1}, 'edges': [] if page == 1 else [
            {'role': 'Music', 'node': {'id': 3, 'name': {'full': 'Compositor'}}}
        ]}}}
    monkeypatch.setattr(A, '_query', query)
    app = Flask(__name__); app.register_blueprint(A.anime_creators_bp)
    assert app.test_client().get('/creators/42').json['creators'][0]['name'] == 'Compositor'


def test_studio_image_requires_same_work_and_exact_studio(monkeypatch):
    import api.anime_creators as A
    cache = {'people:v3:42': {'mal_id': 99, 'creators': [
        {'kind': 'studio', 'id': 1, 'name': 'Studio'},
        {'kind': 'studio', 'id': 2, 'name': 'Other'},
    ]}}
    monkeypatch.setattr(A, 'cache_get', lambda namespace, key, ttl: cache.get(key))
    monkeypatch.setattr(A, 'cache_set', lambda namespace, key, value, **kwargs: cache.update({key: value}))
    calls = []
    class Reply:
        def raise_for_status(self): pass
        def json(self):
            return {'data': {'studios': [{'mal_id': 7, 'name': 'Studio'}]}} if len(calls) == 1 else {
                'data': {'images': {'jpg': {'image_url': 'https://cdn.myanimelist.net/logo.jpg'}}}}
    def get(url, **kwargs): calls.append(url); return Reply()
    monkeypatch.setattr(A.http, 'get', get)
    app = Flask(__name__); app.register_blueprint(A.anime_creators_bp)
    client = app.test_client()
    assert client.get('/creators/42/studio-images').json == {'images': {'1': 'https://cdn.myanimelist.net/logo.jpg'}}
    client.get('/creators/42/studio-images')
    assert len(calls) == 2

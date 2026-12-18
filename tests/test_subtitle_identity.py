import json
import pytest
from urllib.parse import parse_qs, urlsplit

from api import subtitle as S


class Reply:
    def __init__(self, data): self.data = data
    def read(self): return json.dumps(self.data).encode()
    def __enter__(self): return self
    def __exit__(self, *args): return False


def test_ost_spanish_only_and_full_title_match(monkeypatch):
    monkeypatch.setattr(S, 'get_secret', lambda *args: 'key')
    monkeypatch.setattr(S, '_opensubtitles_login', lambda: '')
    rows = [
        ('The Blue Bird', 'es'), ('Liz and Dick', 'es'),
        ('Liz to Aoi Tori', 'en'), ('Liz to Aoi Tori', 'es'),
    ]
    monkeypatch.setattr(S._ur, 'urlopen', lambda *args, **kwargs: Reply({'data': [
        {'attributes': {'release': title, 'language': language, 'files': [{'file_id': i}],
                        'feature_details': {'movie_name': title}}}
        for i, (title, language) in enumerate(rows, 1)
    ]}))
    result = S._ext_search_opensubtitles(['Liz and the Blue Bird', 'Liz to Aoi Tori'], 0, languages='es')
    assert [row['file_id'] for row in result] == [4]


def test_subdl_queries_every_alias_and_movie_type(monkeypatch):
    monkeypatch.setattr(S, 'get_secret', lambda *args: 'key')
    queries = []
    def read(req, **kwargs):
        queries.append(parse_qs(urlsplit(req.full_url).query))
        return Reply({'status': True, 'subtitles': []})
    monkeypatch.setattr(S._ur, 'urlopen', read)
    S._ext_search_subdl(['English title', 'Romaji title', 'Título español'], 0)
    assert {q['film_name'][0] for q in queries} == {'English title', 'Romaji title', 'Título español'}
    assert all(q.get('type') == ['movie'] and 'episode_number' not in q for q in queries)


def test_tracks_movie_searches_without_episode_filter(monkeypatch, tmp_path):
    from flask import Flask
    from api import anime
    video = tmp_path / 'film.mkv'; video.touch()
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'format': 'MOVIE'}})
    monkeypatch.setattr(S, '_resolve_video_path', lambda *args: str(video))
    monkeypatch.setattr(S, '_ffprobe_tracks', lambda *args: [{'language': 'eng'}])
    monkeypatch.setattr(S, '_get_anime_titles', lambda *args: ['Film'])
    calls = []
    monkeypatch.setattr(S, '_ext_find_spanish_subs', lambda titles, episode, **kwargs: calls.append(episode) or [])
    app = Flask(__name__); app.register_blueprint(S.subtitle_bp)
    assert app.test_client().get('/tracks?anime_id=42&episode=1').status_code == 200
    assert calls == [0]


def test_verified_aliases_are_cached_and_keep_local_spanish(monkeypatch):
    from api import subtitle_identity as I, anilist
    cache, calls = {}, []
    monkeypatch.setattr(I, 'cache_get', lambda namespace, key, ttl: cache.get(key))
    monkeypatch.setattr(I, 'cache_set', lambda namespace, key, value, **kwargs: cache.update({key: value}))
    def query(text, variables):
        calls.append(variables)
        return {'Media': {'title': {'english': 'English name', 'romaji': 'Romaji name'},
                          'synonyms': ['Título español', 'English name']}}
    monkeypatch.setattr(anilist, '_ql', query)
    entry = {'al_id': 42, 'title': 'English name', 'title_es': 'Título español'}
    assert I.anime_titles(entry) == ['English name', 'Título español', 'Romaji name']
    I.anime_titles(entry)
    assert calls == [{'id': 42}]
    assert I.anime_titles({'title': 'Sin identidad'}) == ['Sin identidad']
    assert len(calls) == 1


def test_subdivx_queries_spanish_alias_and_rejects_unrelated_names(monkeypatch):
    queries = []
    def read(req, **kwargs):
        queries.append(parse_qs(urlsplit(req.full_url).query)['q'][0])
        return Reply({'datos': [
            {'id': 1, 'titulo': 'Liz and Dick 1'},
            {'id': 2, 'titulo': 'Liz to Aoi Tori (2018)'},
        ]})
    monkeypatch.setattr(S._ur, 'urlopen', read)
    aliases = ['Liz and the Blue Bird', 'Liz to Aoi Tori', 'Liz y el pájaro azul']
    assert [row['subdivx_id'] for row in S._ext_search_subdivx(aliases, 0)] == [2]
    assert queries == aliases


def test_subdl_spanish_only_and_uses_first_work_identity(monkeypatch):
    monkeypatch.setattr(S, 'get_secret', lambda *args: 'key')
    monkeypatch.setattr(S._ur, 'urlopen', lambda *args, **kwargs: Reply({
        'status': True, 'results': [{'name': 'Liz to Aoi Tori'}], 'subtitles': [
            {'language': 'English', 'release_name': 'BluRay', 'url': '/wrong.zip'},
            {'language': 'Spanish', 'release_name': 'BluRay', 'url': '/right.zip'},
        ]}))
    result = S._ext_search_subdl(['Liz to Aoi Tori'], 0)
    assert [row['url'] for row in result] == ['/right.zip']


def test_subdl_explicit_not_found_is_not_provider_failure(monkeypatch):
    monkeypatch.setattr(S, 'get_secret', lambda *args: 'key')
    monkeypatch.setattr(S._ur, 'urlopen', lambda *args, **kwargs: Reply({
        'status': False, 'error': "can't find movie or tv"}))
    report = []
    assert S._ext_search_subdl(['Unknown work'], 0, report=report) == []
    assert report[0]['status'] == 'ok'


def test_batch_movie_uses_same_search_context(monkeypatch):
    from api import anime, subtitle_batch as B
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'format': 'MOVIE'}})
    monkeypatch.setattr(B, '_resolve_item_path', lambda *args: '/movie.mkv')
    monkeypatch.setattr(B, '_ffprobe_tracks', lambda *args: [])
    monkeypatch.setattr(anime, '_es_sub_injected', lambda *args: False)
    monkeypatch.setattr(B, '_titles_of', lambda *args: ['Film'])
    calls = []
    monkeypatch.setattr(B, '_ext_find_spanish_subs', lambda titles, episode, **kwargs: calls.append(episode) or [])
    B._process_episode({}, {'anime_id': '42', 'episode': 1}, 'solo_premade', 'es', False)
    assert calls == [0]


@pytest.mark.parametrize('tracks', [[], [{'language': 'eng', 'sub_index': 2}]])
def test_solo_ia_tracks_never_queries_metadata_or_external_sources(monkeypatch, tmp_path, tracks):
    from flask import Flask
    video = tmp_path / '01.mkv'; video.touch()
    monkeypatch.setattr(S, '_resolve_video_path', lambda *args: str(video))
    monkeypatch.setattr(S, '_ffprobe_tracks', lambda *args: tracks)
    def forbidden(*args, **kwargs):
        raise AssertionError('Solo IA must not search the web')
    for name in ('_get_anime_titles', '_ext_find_spanish_subs', '_ext_find_subs', 'search_episode'):
        monkeypatch.setattr(S, name, forbidden)
    app = Flask(__name__); app.register_blueprint(S.subtitle_bp)
    response = app.test_client().get('/tracks?episode=1&policy=solo_ia')
    assert response.status_code == 200
    assert response.json['tracks'] == tracks
    assert response.json['spanish_tracks'] == response.json['external_tracks'] == []

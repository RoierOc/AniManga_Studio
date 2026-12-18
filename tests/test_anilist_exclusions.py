from flask import Flask
import api.anilist as A


def test_similarity_excludes_reference_and_checks_real_tags(monkeypatch):
    monkeypatch.setattr(A, '_top_cache', {})
    calls = []
    monkeypatch.setattr(A, '_ql', lambda q, v: calls.append((q, v)) or {'Page': {'media': [
        {'id': 2, 'genres': ['Drama', 'Comedy'], 'tags': [{'name': 'Mystery', 'rank': 80, 'isAdult': False}]}]}})
    app = Flask(__name__)
    app.register_blueprint(A.anilist_bp)
    client = app.test_client()
    data = client.get('/anime_top?exclude_id=1&episodes_max=23&exclude_genre=Comedy').get_json()
    assert calls[-1][1]['excludeId'] == 1
    assert calls[-1][1]['episodesMax'] == 24
    assert calls[-1][1]['excludedGenres'] == ['Comedy']
    assert 'id_not: $excludeId' in calls[-1][0]
    assert '$withTags: Boolean = false' in calls[-1][0]
    assert data['results'][0]['tags'] == [{'name': 'Mystery', 'rank': 80}]
    for args in ['exclude_id=oops', 'exclude_id=-1', 'episodes_max=0', 'episodes_max=abc', 'genre=Comedy&exclude_genre=Comedy']:
        assert client.get('/anime_top?' + args).status_code == 400


def test_exclusions_query_cache_and_conflict(monkeypatch):
    monkeypatch.setattr(A, '_top_cache', {})
    queries = []

    def query(text, variables):
        queries.append((text, variables))
        return {'Page': {'media': [], 'pageInfo': {'hasNextPage': True}}}

    monkeypatch.setattr(A, '_ql', query)
    app = Flask(__name__)
    app.register_blueprint(A.anilist_bp, url_prefix='/api/anilist')
    client = app.test_client()
    url = '/api/anilist/anime_top?genre=Fantasy&exclude_tag=Isekai&exclude_tag=School'
    assert client.get(url).status_code == 200
    assert queries[0][1]['excludedTags'] == ['Isekai', 'School']
    assert 'tag_not_in: $excludedTags' in queries[0][0]
    client.get(url)
    assert len(queries) == 1
    client.get('/api/anilist/anime_top?genre=Fantasy')
    assert len(queries) == 2
    client.get(url + '&page=2')
    assert queries[-1][1]['page'] == 2
    assert queries[-1][1]['excludedTags'] == ['Isekai', 'School']
    assert client.get(url + '&tag=Isekai').status_code == 400
    assert client.get('/api/anilist/anime_top', query_string=[('exclude_tag', 'x' * 101)]).status_code == 400


def test_numeric_filters_are_inclusive_and_validated(monkeypatch):
    monkeypatch.setattr(A, '_top_cache', {})
    queries = []
    def query(text, variables):
        queries.append((text, variables))
        return {'Page': {'media': [{'id': 1, 'averageScore': 80, 'meanScore': 85}], 'pageInfo': {}}}
    monkeypatch.setattr(A, '_ql', query)
    app = Flask(__name__)
    app.register_blueprint(A.anilist_bp, url_prefix='/api/anilist')
    client = app.test_client()
    url = '/api/anilist/anime_top?min_score=80&episode_limit=13&year_from=1990&year_to=2005'
    result = client.get(url)
    assert result.status_code == 200
    assert queries[-1][1] == {'sort': ['SCORE_DESC'], 'page': 1, 'minScore': 79,
        'episodesMin': 0, 'episodesMax': 14, 'dateFrom': 19899999, 'dateTo': 20060000}
    assert result.get_json()['results'][0]['score'] == 80
    assert 'averageScore_greater: $minScore' in queries[-1][0]
    assert 'episodes_lesser: $episodesMax' in queries[-1][0]
    assert 'startDate_lesser: $dateTo' in queries[-1][0]
    client.get('/api/anilist/anime_top?episode_limit=long')
    assert queries[-1][1]['episodesMin'] == 26
    assert 'episodesMax' not in queries[-1][1]
    client.get('/api/anilist/anime_top?episode_limit=26&year_from=2020&year_to=2020')
    assert queries[-1][1]['episodesMax'] == 27
    assert queries[-1][1]['dateFrom'] == 20199999
    assert queries[-1][1]['dateTo'] == 20210000
    for args in ['min_score=101', 'min_score=abc', 'episode_limit=12', 'year_from=2005&year_to=1990', 'year_to=0', 'year_from=abc']:
        assert client.get('/api/anilist/anime_top?' + args).status_code == 400


def test_combined_filters_with_relevance(monkeypatch):
    monkeypatch.setattr(A, '_top_cache', {})
    queries = []
    monkeypatch.setattr(A, '_ql', lambda q, v: queries.append((q, v)) or {'Page': {'media': []}})
    app = Flask(__name__)
    app.register_blueprint(A.anilist_bp)
    client = app.test_client()
    url = '/anime_top?genre=Romance&genre=Drama&tag=Josei&tag=School&tag_rank=80'
    assert client.get(url).status_code == 200
    assert queries[-1][1]['genres'] == ['Drama', 'Romance']
    assert queries[-1][1]['tags'] == ['Josei', 'School']
    assert queries[-1][1]['minimumTagRank'] == 80
    assert 'minimumTagRank: $minimumTagRank' in queries[-1][0]
    assert client.get(url + '&exclude_tag=School').status_code == 400
    assert client.get('/anime_top?tag_rank=101').status_code == 400
    assert client.get('/anime_top?tag_rank=abc').status_code == 400

"""Asociaciones de publicaciones, no índices editoriales completos. Sin red ni biblioteca real."""
import pytest

from api import volume_metadata as V


@pytest.fixture(autouse=True)
def isolated_cache(monkeypatch):
    saved = {}
    monkeypatch.setattr(V, 'cache_get', lambda ns, key, ttl: saved.get(key))
    monkeypatch.setattr(V, 'cache_set', lambda ns, key, value, **kw: saved.update({key: value}))


def test_release_ranges_are_explicit_partial_and_deduplicated():
    rows = [{'record': {'volume': '8', 'chapter': '64-72'}},
            {'record': {'volume': '8', 'chapter': '64'}},
            {'record': {'volume': '9', 'chapter': '73'}},
            {'record': {'volume': '9', 'chapter': '74'}}]
    volumes = V.parse_releases(rows)
    assert volumes[0]['chapters'] == list(map(str, range(64, 73)))
    assert volumes[1]['chapters'] == ['73', '74']
    assert all(v['coveragePartial'] for v in volumes)


def test_ambiguous_or_unbounded_numbers_are_not_guessed():
    rows = [{'record': {'volume': v, 'chapter': c}} for v, c in
            [('1-3', '1-30'), ('1', '10+'), ('2', '1-9999999'), ('3', '12.5')]]
    assert [v['chapters'] for v in V.parse_releases(rows)] == [['12.5']]


def test_decimal_and_zero_numbers_are_preserved():
    volumes = V.parse_releases([{'record': {'volume': '01.50', 'chapter': '0.5'}},
                               {'record': {'volume': '01.50', 'chapter': 0}}])
    assert volumes[0]['volume'] == '1.5'
    assert volumes[0]['chapters'] == ['0', '0.5']


def test_conflicting_volume_assignments_are_marked():
    volumes = V.parse_releases([{'record': {'volume': v, 'chapter': '5'}} for v in ['1', '2']])
    assert all(v['conflict'] for v in volumes)


def test_exact_match_cache_and_pagination(monkeypatch):
    calls = []
    def post(url, op, **kwargs):
        calls.append((url, kwargs['json']))
        if url.endswith('/series/search'):
            return {'results': [{'record': {'series_id': 123, 'title': 'Obra'}}]}
        page = kwargs['json']['page']
        return {'total_hits': 2, 'results': [{'record': {'volume': '1', 'chapter': str(page)}}]}
    monkeypatch.setattr(V.base, 'post_json', post)
    result = V.lookup('Obra', page_size=1)
    assert result['source']['status'] == 'ok'
    assert result['volumes'][0]['chapters'] == ['1', '2']
    before = len(calls)
    assert V.lookup('Obra', page_size=1) == result
    assert len(calls) == before
    assert all(body['search'] == '123' for url, body in calls if url.endswith('/releases/search'))


def test_fuzzy_matches_are_not_used(monkeypatch):
    monkeypatch.setattr(V.base, 'post_json', lambda *a, **k: {'results': [{'record': {'series_id': 123, 'title': 'Obra otra temporada'}}]})
    assert V.lookup('Obra')['source']['status'] == 'unmatched'


def test_cross_link_uses_current_base36_id_not_a_fuzzy_title(monkeypatch):
    monkeypatch.setattr(V.base, 'get_json', lambda *a, **k: {'data': {'attributes': {'links': {'mu': '3f'}}}})
    assert V._resolve('Obra', 'uuid') == '123'


def test_legacy_numeric_links_require_title_resolution(monkeypatch):
    monkeypatch.setattr(V.base, 'get_json', lambda *a, **k: {'data': {'attributes': {'links': {'mu': '123'}}}})
    monkeypatch.setattr(V.base, 'post_json', lambda *a, **k: {'results': []})
    assert V._resolve('Obra', 'uuid') is None


def test_network_failure_is_not_cached_as_empty(monkeypatch):
    monkeypatch.setattr(V.base, 'post_json', lambda *a, **k: None)
    with pytest.raises(V.MetadataUnavailable):
        V.lookup('Obra')
    monkeypatch.setattr(V.base, 'post_json', lambda *a, **k: {'results': []})
    assert V.lookup('Obra')['source']['status'] == 'unmatched'


def test_releases_without_volume_are_not_presented_as_no_releases(monkeypatch):
    monkeypatch.setattr(V.base, 'post_json', lambda url, *a, **k:
                        {'results': [{'record': {'series_id': 123, 'title': 'Obra'}}]} if url.endswith('/series/search')
                        else {'total_hits': 1, 'results': [{'record': {'volume': None, 'chapter': '1'}}]})
    result = V.lookup('Obra')
    assert result['source']['status'] == 'no_associations'
    assert result['volumes'] == []


def test_pagination_limit_is_visible(monkeypatch):
    monkeypatch.setattr(V.base, 'post_json', lambda url, *a, **k:
                        {'results': [{'record': {'series_id': 123, 'title': 'Obra'}}]} if url.endswith('/series/search')
                        else {'total_hits': 9999, 'results': [{'record': {'volume': '1', 'chapter': '1'}}]})
    result = V.lookup('Obra', max_pages=1)
    assert result['source']['truncated'] is True
    assert result['volumes'][0]['coveragePartial'] is True


def test_route_distinguishes_error_from_empty_and_validates_identity(monkeypatch):
    from flask import Flask
    app = Flask(__name__)
    app.register_blueprint(V.volume_metadata_bp, url_prefix='/api/export')
    client = app.test_client()
    assert client.get('/api/export/volume_metadata?title=Obra&md_id=invalid').status_code == 400
    monkeypatch.setattr(V.base, 'post_json', lambda *a, **k: None)
    assert client.get('/api/export/volume_metadata?title=Obra').status_code == 502
    monkeypatch.setattr(V.base, 'post_json', lambda *a, **k: {'results': []})
    response = client.get('/api/export/volume_metadata?title=Obra')
    assert response.status_code == 200
    assert response.json['source']['status'] == 'unmatched'


def test_identical_concurrent_requests_share_one_lookup(monkeypatch):
    import threading
    from concurrent.futures import ThreadPoolExecutor
    started, release = threading.Event(), threading.Event()
    calls = []
    def fetch(*args):
        calls.append(args)
        started.set()
        assert release.wait(2)
        return {'volumes': [], 'source': {'status': 'empty'}}
    monkeypatch.setattr(V, '_fetch', fetch)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(V.lookup, 'Obra')
        assert started.wait(2)
        second = pool.submit(V.lookup, 'Obra')
        release.set()
        assert first.result() == second.result()
    assert len(calls) == 1

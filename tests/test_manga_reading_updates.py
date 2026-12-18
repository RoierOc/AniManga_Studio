"""Novedades según lectura, sin considerar una descarga como capítulo leído."""
from api import manga_reading_updates as U


def test_more_than_seventy_percent_includes_existing_unread_chapters():
    available = list(map(str, range(1, 11)))
    result = U.reading_status(available, {str(n): True for n in range(1, 9)}, {})
    assert result['eligible'] is True
    assert result['unread'] == ['9', '10']


def test_exactly_seventy_percent_is_not_more_than_seventy():
    assert U.reading_status(list(map(str, range(1, 11))), {str(n): True for n in range(1, 8)}, {})['eligible'] is False


def test_last_chapter_read_qualifies_even_with_gaps():
    result = U.reading_status(['1', '2', '3', '4'], {'4': True}, {})
    assert result['eligible'] is True
    assert result['unread'] == []


def test_caught_up_state_survives_new_chapters_and_repeated_checks():
    previous = U.reading_status(['1', '2'], {'2': True}, {})
    result = U.reading_status(['1', '2', '3'], {'2': True}, previous)
    assert result['eligible'] is True
    assert result['unread'] == ['3']
    assert U.reading_status(['1', '2', '3'], {'2': True}, result)['eligible'] is True


def test_unmarking_anchor_clears_caught_up_qualification():
    previous = {'latest': '9', 'anchor': '8'}
    assert U.reading_status(list(map(str, range(1, 11))), {'1': True, '8': False}, previous)['eligible'] is False


def test_marks_are_deduplicated_and_false_values_do_not_count():
    result = U.reading_status(['1', '01', '2', '3'], {'001': True, '2': True, '3': False}, {})
    assert result['eligible'] is False
    assert result['unread'] == ['3']


def test_reading_everything_leaves_no_notifications():
    assert U.reading_status(['1', '2'], {'1': True, '2': True}, {})['unread'] == []


def test_reading_frontier_excludes_earlier_unmarked_chapters():
    marks = {str(n): True for n in range(50, 76)}
    result = U.reading_status(list(map(str, range(1, 101))), marks, {})
    assert result['eligible'] is True
    assert result['unread'] == list(map(str, range(76, 101)))
    assert '1' not in marks


def test_foreign_chapters_do_not_establish_reading_frontier():
    result = U.reading_status(['1', '2', '3'], {'99': True}, {})
    assert result['eligible'] is False


def test_home_uses_verified_mangadex_not_the_pinned_download_source(monkeypatch):
    from api import transplant
    monkeypatch.setattr(transplant, '_read_source_meta', lambda title: {
        'sourceId': 'original', 'mangaId': 1,
        'recommended_source': {'sourceId': 'chosen', 'mangaId': 2}})
    monkeypatch.setattr(U, '_identity_catalogue', lambda entry: ('verified-uuid', ['50', '75', '76', '100']))
    monkeypatch.setattr(transplant, '_gql_fast', lambda *args: (_ for _ in ()).throw(AssertionError('Suwayomi must not be queried')))
    _, result = U._check({'title': 'Obra'}, {'Obra': {'read': {'75': True, '999': True}}}, {}, 'normal')
    assert result['new_chapters'] == ['76', '100']
    assert result['available_chapters'] == ['50', '75', '76', '100']
    assert result['manga_id'] == 'verified-uuid'


def test_selected_mangadex_language_does_not_hide_common_updates(monkeypatch):
    from api import transplant
    monkeypatch.setattr(transplant, '_read_source_meta', lambda title: {'sourceId': '__mangadex__', 'mangaId': 'uuid@@es-la'})
    monkeypatch.setattr(U, '_identity_catalogue', lambda entry: ('uuid', ['204', '205', '206']))
    _, result = U._check({'title': 'Obra'}, {'Obra': {'read': {'205': True}}}, {}, 'normal')
    assert result['new_chapters'] == ['206']


def test_no_verified_match_means_no_notification_even_for_local_manga(monkeypatch):
    monkeypatch.setattr(U, '_identity_catalogue', lambda entry: (None, []))
    assert U._check({'title': 'Obra', 'kind': 'local'}, {'Obra': {'read': {'75': True}}}, {}, 'normal') == ('Obra', None)


def test_legacy_mangadex_anchor_survives_common_catalogue_migration(monkeypatch):
    monkeypatch.setattr(U, '_identity_catalogue', lambda entry: ('uuid', list(map(str, range(1, 301)))))
    for old_id in ('__mangadex__:uuid@@es-la', '__mangadex__:uuid'):
        previous = {'Obra': {'uuid': old_id, 'latest': '205', 'anchor': '205'}}
        _, result = U._check({'title': 'Obra'}, {'Obra': {'read': {'205': True}}}, previous, 'normal')
        assert result['eligible'] is True
        assert result['follow_anchor'] == '205'


def test_anchor_from_different_identity_does_not_transfer(monkeypatch):
    monkeypatch.setattr(U, '_identity_catalogue', lambda entry: ('right-uuid', list(map(str, range(1, 301)))))
    previous = {'Obra': {'uuid': '__mangadex__:wrong-uuid@@es-la', 'latest': '205', 'anchor': '205'}}
    _, result = U._check({'title': 'Obra'}, {'Obra': {'read': {'205': True}}}, previous, 'normal')
    assert result['eligible'] is False


def test_catalogue_failure_is_not_cached_as_empty(monkeypatch):
    saved = []
    monkeypatch.setattr(U, 'cache_get', lambda *a: None)
    monkeypatch.setattr(U, 'cache_set', lambda *a, **k: saved.append(a))
    monkeypatch.setattr(U.base, 'get_json', lambda *a, **k: None)
    import pytest
    with pytest.raises(U.CatalogueUnavailable):
        U.catalogue('uuid')
    assert saved == []


def test_catalogue_uses_language_codes_accepted_by_mangadex(monkeypatch):
    import re
    monkeypatch.setattr(U, 'cache_get', lambda *a: None)
    monkeypatch.setattr(U, 'cache_set', lambda *a, **k: None)
    def response(*args, **kwargs):
        # Contrato comprobado en el error de validación real de MangaDex.
        assert all(re.fullmatch(r'[a-z]{2}(-[a-z]{2})?', lang) for lang in kwargs['params']['translatedLanguage[]'])
        return {'total': 0, 'data': []}
    monkeypatch.setattr(U.base, 'get_json', response)
    assert U.catalogue('uuid') == []


def test_catalogue_filters_future_languages_and_duplicate_releases(monkeypatch):
    monkeypatch.setattr(U, 'cache_get', lambda *a: None)
    monkeypatch.setattr(U, 'cache_set', lambda *a, **k: None)
    monkeypatch.setattr(U.base, 'get_json', lambda *a, **k: {'total': 4, 'data': [
        {'attributes': {'chapter': '1', 'translatedLanguage': 'en', 'publishAt': '2020-01-01T00:00:00Z'}},
        {'attributes': {'chapter': '1', 'translatedLanguage': 'es', 'publishAt': '2020-01-01T00:00:00Z'}},
        {'attributes': {'chapter': '2', 'translatedLanguage': 'en', 'publishAt': '2999-01-01T00:00:00Z'}},
        {'attributes': {'chapter': '3', 'translatedLanguage': 'fr', 'publishAt': '2020-01-01T00:00:00Z'}},
    ]})
    assert U.catalogue('uuid') == ['1']


def test_active_library_limits_candidates_and_ignores_deleted_progress(monkeypatch):
    from api import roots, mangadex
    monkeypatch.setattr(roots, 'series_titles', lambda: {'Visible': []})
    monkeypatch.setattr(mangadex, 'load_local_library', lambda: [{'title': 'Online'}])
    progress = {'Visible': {'read': {'1': True}}, 'Online': {'read': {'1': True}},
                'Oculta': {'read': {'1': True}}, 'Borrada': {'read': {'1': True}, 'deleted_ts': 9}}
    assert {e['title'] for e in U._candidates(progress)} == {'Visible', 'Online'}


def test_identity_network_failure_is_not_treated_as_no_match(monkeypatch):
    from api import manga_identity
    import pytest
    monkeypatch.setattr(manga_identity, 'resolve_identity', lambda *a, **k: None)
    monkeypatch.setattr(manga_identity, '_net_reset', lambda: None)
    monkeypatch.setattr(manga_identity, '_net_failed', lambda: True)
    with pytest.raises(U.CatalogueUnavailable):
        U._check({'title': 'Obra'}, {'Obra': {'read': {'1': True}}}, {}, 'normal')


def test_route_retains_caught_up_state_and_separates_failure(tmp_path, monkeypatch):
    import json
    from flask import Flask
    from api import reader
    monkeypatch.setattr(U, 'manga_dir', lambda: tmp_path)
    monkeypatch.setattr(reader, '_progress_read', lambda: {'Obra': {'read': {'2': True}}})
    monkeypatch.setattr(U, '_candidates', lambda p: [{'title': 'Obra'}])
    monkeypatch.setattr(U, '_check', lambda *args: ('Obra', {'manga_id': 'uuid', 'title': 'Obra', 'latest_available': '2', 'follow_anchor': '2'}))
    app = Flask(__name__)
    app.register_blueprint(U.reading_updates_bp, url_prefix='/api/md_updates')
    response = app.test_client().get('/api/md_updates/home')
    assert response.json['errors'] == 0
    state = json.loads((tmp_path / '.reading_updates.json').read_text())
    assert state['Obra'] == {'uuid': 'uuid', 'latest': '2', 'anchor': '2'}
    def fail(*args):
        raise U.CatalogueUnavailable('sin red')
    monkeypatch.setattr(U, '_check', fail)
    response = app.test_client().get('/api/md_updates/home')
    assert response.json == {'items': [], 'errors': 1}
    assert json.loads((tmp_path / '.reading_updates.json').read_text()) == state

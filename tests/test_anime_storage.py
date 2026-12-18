"""A stale library writer must not undo relocation or another user's update."""
import json

import pytest

from api import anime
from api.runtime import write_json_atomic


@pytest.fixture
def library(tmp_path, monkeypatch):
    path = tmp_path / 'anime_library.json'
    monkeypatch.setattr(anime, '_lib_path', lambda: path)
    write_json_atomic(path, {'42': {
        'title': 'Test', 'local_path': '/source', 'positions': {'1': 10},
    }})
    return path


def test_delayed_progress_preserves_relocated_paths(library):
    delayed = anime._lib_read()
    moved = anime._lib_read()
    moved['42']['local_path'] = '/destination'
    anime._lib_write(moved)
    delayed['42']['positions']['1'] = 30
    anime._lib_write(delayed)
    saved = json.loads(library.read_text())
    assert saved['42']['local_path'] == '/destination'
    assert saved['42']['positions'] == {'1': 30}


def test_corrupt_document_is_not_overwritten(library):
    library.write_text('{broken')
    data = anime._lib_read()
    data['42'] = {'title': 'Replacement'}
    with pytest.raises((ValueError, OSError)):
        anime._lib_write(data)
    assert library.read_text() == '{broken'


def test_captured_context_survives_mode_switch(library, tmp_path, monkeypatch):
    data = anime._lib_read()
    other = tmp_path / 'hidden.json'
    write_json_atomic(other, {'7': {'title': 'Hidden'}})
    monkeypatch.setattr(anime, '_lib_path', lambda: other)
    data['42']['positions']['1'] = 50
    anime._lib_write(data)
    assert json.loads(library.read_text())['42']['positions']['1'] == 50
    assert json.loads(other.read_text()) == {'7': {'title': 'Hidden'}}


def test_conflicting_field_never_overwrites_newer_update(library):
    first, delayed = anime._lib_read(), anime._lib_read()
    first['42']['local_path'] = '/destination'
    anime._lib_write(first)
    delayed['42']['local_path'] = '/wrong'
    with pytest.raises(ValueError):
        anime._lib_write(delayed)
    assert json.loads(library.read_text())['42']['local_path'] == '/destination'


def test_delayed_writer_cannot_resurrect_removed_series(library):
    delayed, current = anime._lib_read(), anime._lib_read()
    del current['42']
    anime._lib_write(current)
    delayed['42']['positions']['1'] = 99
    with pytest.raises(ValueError):
        anime._lib_write(delayed)
    assert json.loads(library.read_text()) == {}


def test_repeated_background_writes_keep_external_changes(library):
    background = anime._lib_read()
    background['42']['banner'] = 'first'
    anime._lib_write(background)
    progress = anime._lib_read()
    progress['42']['positions']['1'] = 77
    anime._lib_write(progress)
    background['42']['banner'] = 'second'
    anime._lib_write(background)
    assert json.loads(library.read_text())['42'] == {
        'title': 'Test', 'local_path': '/source', 'positions': {'1': 77}, 'banner': 'second',
    }


def test_mutation_reloads_latest_document_and_returns_result(library):
    from api.anime_storage import mutate_document, read_document

    def update(data):
        data['42']['positions']['1'] += 1
        return data['42']['positions']['1']

    assert mutate_document(library, update) == 11
    assert mutate_document(library, update) == 12
    assert read_document(library)['42']['positions'] == {'1': 12}

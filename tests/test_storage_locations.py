from api.storage_locations import disk_for_path, anime_summary


def test_disks_and_shared_folders_are_not_counted_twice(tmp_path, monkeypatch):
    from api import storage as S, anime_storage as A
    import json
    first, second = tmp_path / 'first', tmp_path / 'second'
    first.mkdir(); second.mkdir()
    (first / '1.mkv').write_bytes(b'a' * 10)
    (second / '2.mkv').write_bytes(b'b' * 20)
    library = tmp_path / 'library.json'
    library.write_text(json.dumps({'1': {'title': 'One', 'local_path': str(first), 'local_paths': [str(second)]},
                                   '2': {'title': 'Two', 'local_path': str(first)}}))
    monkeypatch.setattr(A, 'capture_storage_context', lambda: {'library_path': library})
    calls = []
    def measure(ns, key, path, fn):
        calls.append(path)
        return fn(path)
    monkeypatch.setattr(S, 'cached_measure', measure)
    rows, total, keys = anime_summary('test')
    assert total == 30 and len(calls) == 2
    assert rows[0]['original_bytes'] == 30
    assert rows[0]['locations'][0]['shared_with'] == [{'id': '2', 'title': 'Two'}]
    assert len(keys) == 2
    assert disk_for_path('E:\\Anime\\One') == {'id': 'e', 'label': 'E:'}
    assert disk_for_path('/mnt/c/Anime') == {'id': 'c', 'label': 'C:'}


def test_nested_and_unavailable_locations_and_invalid_library(tmp_path, monkeypatch):
    from api import storage as S, anime_storage as A
    import json
    import pytest
    child = tmp_path / 'series' / 'season'
    child.mkdir(parents=True)
    (child / '1.mkv').write_bytes(b'a' * 10)
    library = tmp_path / 'library.json'
    library.write_text(json.dumps({'1': {'title': 'Same', 'local_path': str(child.parent)},
                                   '2': {'title': 'Same', 'local_path': str(child), 'local_paths': [str(tmp_path / 'offline')]}}))
    monkeypatch.setattr(A, 'capture_storage_context', lambda: {'library_path': library})
    monkeypatch.setattr(S, 'cached_measure', lambda ns, key, path, fn: fn(path))
    rows, total, _ = anime_summary('test')
    assert total == 10 and len(rows) == 2
    assert rows[1]['locations'][1]['available'] is False
    assert rows[1]['locations'][1]['bytes'] is None
    library.write_text('{broken')
    with pytest.raises(ValueError):
        anime_summary('test')


def test_disk_labels_deduplicate_windows_and_wsl_paths():
    from api.storage_locations import disk_labels

    assert disk_labels([r'E:\Anime\01.mkv', '/mnt/e/Anime/02.mkv',
                        '/mnt/c/Manga/ch001.jpg', None]) == ['C:', 'E:']

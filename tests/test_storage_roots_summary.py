from pathlib import Path

from api import roots as R
from api import storage as S


def _chapter(folder, name, size):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(b'x' * size)


def test_summary_desglosa_originales_y_escalados_por_raiz(monkeypatch, tmp_path):
    c, c4k = tmp_path / 'C', tmp_path / 'C_4K'
    d, d4k = tmp_path / 'D', tmp_path / 'D_4K'
    for path in (c, c4k, d, d4k):
        path.mkdir()
    _chapter(c / 'Obra', 'ch0001_001.jpg', 3)
    _chapter(c4k / 'Obra', 'ch0001_001.jpg', 5)
    _chapter(d / 'Otra obra', 'ch0002_001.jpg', 7)

    configured = [
        {'id': 'base', 'label': 'C:', 'manga': str(c), 'upscaled': str(c4k)},
        {'id': 'r1', 'label': 'D:', 'manga': str(d), 'upscaled': str(d4k)},
    ]
    monkeypatch.setattr(R, 'roots', lambda: configured)
    monkeypatch.setattr(R, '_usage', lambda path: (
        {'free': 90, 'total': 1000} if Path(path) == c else {'free': 70, 'total': 2000}
    ))
    monkeypatch.setattr(S, 'manga_dir', lambda: c)
    monkeypatch.setattr(S, 'get_library_mode', lambda: 'normal')
    monkeypatch.setattr(S, 'cached_measure', lambda _ns, _key, path, measure: measure(path))
    monkeypatch.setattr(S, '_translated_count', lambda _title: 0)
    import api.storage_locations as locations
    monkeypatch.setattr(locations, 'anime_summary', lambda namespace: ([], 0, []))
    monkeypatch.setattr(S, '_stream_cache_root', lambda: tmp_path / 'stream')
    monkeypatch.setattr(S, 'QA_DIR', tmp_path / 'qa')
    monkeypatch.setattr(S, '_tree_bytes', lambda _path: 0)
    monkeypatch.setattr(S, 'cache_summary', lambda: {
        'image_cache': 0, 'export_temp': 0, 'export_orphan': 0, 'total': 0,
    })

    summary = S._build_summary()

    assert summary['roots'] == [
        {'id': 'base', 'label': 'C:', 'original_bytes': 3, 'upscaled_bytes': 5,
         'free': 90, 'total': 1000, 'online': True},
        {'id': 'r1', 'label': 'D:', 'original_bytes': 7, 'upscaled_bytes': 0,
         'free': 70, 'total': 2000, 'online': True},
    ]


def test_stats_publica_el_desglose_por_raiz(monkeypatch):
    from flask import Flask
    from api import anime, runtime

    roots = [{'id': 'r1', 'label': 'D:', 'original_bytes': 7, 'upscaled_bytes': 0,
             'free': 70, 'total': 2000, 'online': True}]
    monkeypatch.setattr(S, '_build_summary', lambda: {'series': [], 'roots': roots, 'totals': {}})
    monkeypatch.setattr(anime, '_lib_read', lambda: {})
    monkeypatch.setattr(anime, '_history_read', lambda: [])
    monkeypatch.setattr(runtime, 'read_activity', lambda: [])

    with Flask(__name__).app_context():
        payload = S.stats().get_json()

    assert payload['storage']['roots'] == roots

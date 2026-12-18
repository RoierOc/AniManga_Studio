"""Bound filesystem metadata work without changing multi-root page selection."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))


def test_prefix_and_extension_filters_run_before_file_checks(monkeypatch):
    from api import roots
    calls = []
    class Entry:
        def __init__(self, root, name, file=True):
            self.name = name; self.path = str(root / name); self.file = file
        def is_file(self):
            calls.append(self.path)
            return self.file
    first, second = Path('/virtual/first'), Path('/virtual/second')
    entries = [Entry(first, f'ch{chapter:04d}_{page:03d}.jpg') for chapter in range(1, 101) for page in range(10)]
    entries += [Entry(first, 'ch0001_notes.txt'), Entry(first, 'ch0001_directory.jpg', False)]
    duplicate = Entry(second, 'ch0001_000.jpg')
    monkeypatch.setattr(roots, 'series_dirs', lambda title: [first, second])
    monkeypatch.setattr(roots.os, 'scandir', lambda root: iter(entries if root == first else [duplicate]))
    pages = roots.series_pages('Work', prefix=('ch0001_', 'ch0010_'))
    assert len(pages) == 20
    assert pages['ch0001_000.jpg'] == first / 'ch0001_000.jpg'
    assert len(calls) == 21  # twenty selected images and one selected directory, no duplicate/notes


def test_export_collects_each_root_set_once_and_keeps_page_order(monkeypatch):
    from api import export, roots
    originals = {f'ch{chapter:04d}_{page:03d}.png': Path(f'/original/{chapter}/{page}.png') for chapter in range(1, 7) for page in (1, 2)}
    # Names on Path objects must match their actual page identity, as in series_pages.
    originals = {name: path.with_name(name) for name, path in originals.items()}
    selected = Path('/scaled/ch0002_001.jpg')
    calls = []
    def series_pages(title, upscaled=False, prefix=''):
        calls.append((upscaled, prefix))
        data = {selected.name: selected} if upscaled else originals
        return {name: path for name, path in data.items() if not prefix or name.startswith(prefix)}
    monkeypatch.setattr(roots, 'series_pages', series_pages)
    monkeypatch.setattr(Path, 'exists', lambda self: True)
    result = export._collect_images('Work', ['6', '2', '1'], {'ch0002_002.png'}, 'webp')
    assert [name for name, _ in result] == ['Ch0001_001.webp', 'Ch0001_002.webp', 'Ch0002_001.webp', 'Ch0006_001.webp', 'Ch0006_002.webp']
    assert result[2][1] == selected
    assert len(calls) == 2


def test_preview_reads_each_size_once_and_tolerates_a_page_removed_after_collection(monkeypatch):
    from flask import Flask
    from api import export, roots
    calls = []
    class Page:
        def __init__(self, name, missing=False):
            self.name = name; self.missing = missing
        def exists(self):
            raise AssertionError('A separate exists call would duplicate metadata work')
        def stat(self):
            calls.append(self.name)
            if self.missing:
                raise FileNotFoundError(self.name)
            from types import SimpleNamespace
            return SimpleNamespace(st_size=2 * 1024 * 1024)
        def __str__(self):
            return '/original/' + self.name
    monkeypatch.setattr(export, '_collect_images', lambda *a, **kw: [('one.jpg', Page('one.jpg')), ('gone.jpg', Page('gone.jpg', True))])
    monkeypatch.setattr(roots, 'upscaled_roots', lambda: [])
    app = Flask(__name__); app.register_blueprint(export.export_bp, url_prefix='/api/export')
    with app.test_client() as client:
        response = client.post('/api/export/preview', json={'title': 'Work', 'chapters': ['1']})
    assert response.status_code == 200
    assert response.get_json()['size_mb'] == 2.0
    assert calls == ['one.jpg', 'gone.jpg']

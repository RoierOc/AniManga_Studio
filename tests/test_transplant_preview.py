import pytest
pytest.importorskip("numpy")
pytest.importorskip("cv2")
from flask import Flask
from api import transplant as T, roots
from api.transplant_preview import preview_bp


def test_result_pairs_use_preserved_art_and_exact_stems(tmp_path, monkeypatch):
    folder = tmp_path / 'Manga'; original = folder / '.original_art'
    original.mkdir(parents=True)
    before = original / 'ch0001_001.jpg'; before.write_bytes(b'original')
    after = folder / 'ch0001_001.webp'; after.write_bytes(b'translated')
    meta = tmp_path / 'meta.json'; meta.write_text('{"translated": ["1"]}')
    monkeypatch.setattr(T, '_meta_path', lambda _: meta)
    monkeypatch.setattr(T, 'original_art_files', lambda *a: [before])
    monkeypatch.setattr(roots, 'series_pages', lambda *a, **k: {after.name: after})
    app = Flask(__name__); app.register_blueprint(preview_bp)
    d = app.test_client().get('/result_preview?title=Manga&chapter=1').json
    assert len(d['pairs']) == 1
    assert '/Manga/.original_art/ch0001_001.jpg?v=' in d['pairs'][0]['before']
    assert '/uploads/original/Manga/ch0001_001.webp?v=' in d['pairs'][0]['after']
    assert before.read_bytes() == b'original' and after.read_bytes() == b'translated'


def test_preview_does_not_claim_untranslated_content_and_rejects_paths(tmp_path, monkeypatch):
    monkeypatch.setattr(T, '_meta_path', lambda _: tmp_path / 'missing.json')
    monkeypatch.setattr(T, 'original_art_files', lambda *a: (_ for _ in ()).throw(AssertionError('must not scan')))
    app = Flask(__name__); app.register_blueprint(preview_bp); c = app.test_client()
    assert c.get('/result_preview?title=Manga&chapter=1').json == {'pairs': [], 'reason': 'not_translated'}
    assert c.get('/result_preview?title=../Manga&chapter=1').status_code == 400
    assert c.get('/result_preview?title=Manga&chapter=1e999999999').status_code == 400


def test_corrupt_metadata_is_an_error_not_an_empty_result(tmp_path, monkeypatch):
    meta = tmp_path / 'broken.json'; meta.write_text('{broken')
    monkeypatch.setattr(T, '_meta_path', lambda _: meta)
    app = Flask(__name__); app.register_blueprint(preview_bp)
    assert app.test_client().get('/result_preview?title=Manga&chapter=1').status_code == 500
    assert app.test_client().get('/result_preview?title=Manga&chapter=../../x').status_code == 400

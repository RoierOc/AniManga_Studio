import zipfile
import io
from flask import Flask
from api import import_cbz as I


def setup_import(monkeypatch, tmp_path):
    staging = tmp_path / 'staging'
    library = tmp_path / 'library'
    staging.mkdir(); library.mkdir()
    monkeypatch.setattr(I, '_STAGING', staging)
    monkeypatch.setattr(I, 'series_dir', lambda title: library / title)
    monkeypatch.setattr(I, 'mark_changed', lambda: None)
    from api import import_write
    monkeypatch.setattr(import_write, 'series_titles', lambda: {p.name: [p] for p in library.iterdir() if p.is_dir()})
    for token in ('a', 'b'):
        folder = staging / (token * 32)
        folder.mkdir()
        with zipfile.ZipFile(folder / 'archive.cbz', 'w') as archive:
            archive.writestr('01.jpg', b'page-' + token.encode())
    app = Flask(__name__)
    app.register_blueprint(I.import_bp, url_prefix='/api/import')
    return app.test_client(), library


def spec(token, chapter):
    return {'token': token * 32, 'title': 'Existing', 'chapters': [{'chapter': str(chapter), 'start': 0, 'count': 1}]}


def test_batch_import_preserves_external_source(monkeypatch, tmp_path):
    c, library = setup_import(monkeypatch, tmp_path)
    folder = library / 'Existing'; folder.mkdir()
    I._write_meta(folder, {'recommended_source': {'mangaId': 'external'}, 'title': 'Existing'})
    reply = c.post('/api/import/commit', json={'files': [spec('a', 38), spec('b', 39)]})
    assert reply.status_code == 200
    assert (folder / 'ch0038_001.jpg').read_bytes() == b'page-a'
    assert (folder / 'ch0039_001.jpg').read_bytes() == b'page-b'
    assert I._read_meta(folder)['recommended_source'] == {'mangaId': 'external'}


def test_batch_conflict_writes_nothing(monkeypatch, tmp_path):
    c, library = setup_import(monkeypatch, tmp_path)
    folder = library / 'Existing'; folder.mkdir()
    (folder / 'ch0039_001.jpg').write_bytes(b'original')
    reply = c.post('/api/import/commit', json={'files': [spec('a', 38), spec('b', 39)]})
    assert reply.status_code == 409
    assert not (folder / 'ch0038_001.jpg').exists()
    assert (folder / 'ch0039_001.jpg').read_bytes() == b'original'


def test_repeated_batch_chapters_are_rejected(monkeypatch, tmp_path):
    c, library = setup_import(monkeypatch, tmp_path)
    assert c.post('/api/import/commit', json={'files': [spec('a', 38), spec('b', 38)]}).status_code == 409
    assert not list(library.iterdir())


def test_upload_analysis_and_batch_commit_end_to_end(monkeypatch, tmp_path):
    c, library = setup_import(monkeypatch, tmp_path)
    files = []
    for chapter in (38, 39):
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w') as archive:
            archive.writestr(f'Chapter {chapter}/001.jpg', b'page')
        data.seek(0)
        analyzed = c.post('/api/import/analyze', data={'file': (data, f'Tomo{chapter}.cbz')}).get_json()
        assert analyzed['chapters'][0]['chapter'] == str(chapter)
        files.append({**analyzed, 'title': 'Existing', 'source_meta': {'sourceId': 'remote', 'mangaId': '123'}})
    result = c.post('/api/import/commit', json={'files': files})
    assert result.status_code == 200
    assert I._read_meta(library / 'Existing')['sourceId'] == 'remote'
    assert sorted(p.name for p in (library / 'Existing').glob('ch*')) == ['ch0038_001.jpg', 'ch0039_001.jpg']


def test_extraction_failure_keeps_library_and_staging(monkeypatch, tmp_path):
    c, library = setup_import(monkeypatch, tmp_path)
    real_extract = I._extract
    def extract(arc, entry):
        if arc.parent.name == 'b' * 32:
            raise OSError('broken archive')
        return real_extract(arc, entry)
    monkeypatch.setattr(I, '_extract', extract)
    assert c.post('/api/import/commit', json={'files': [spec('a', 38), spec('b', 39)]}).status_code == 503
    assert not list(library.iterdir())
    assert I._staged_arc('a' * 32) is not None


def test_metadata_failure_rolls_back_installed_pages(monkeypatch, tmp_path):
    c, library = setup_import(monkeypatch, tmp_path)
    from api import import_write
    def fail(*args, **kwargs):
        raise OSError('disk full')
    monkeypatch.setattr(import_write, 'write_json_atomic', fail)
    assert c.post('/api/import/commit', json={'files': [spec('a', 38)]}).status_code == 503
    assert not list((library / 'Existing').glob('ch*'))
    assert not (library / 'Existing').exists()
    assert I._staged_arc('a' * 32) is not None


def test_single_file_payload_is_still_supported(monkeypatch, tmp_path):
    c, library = setup_import(monkeypatch, tmp_path)
    assert c.post('/api/import/commit', json=spec('a', 38)).status_code == 200
    assert (library / 'Existing' / 'ch0038_001.jpg').exists()

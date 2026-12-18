"""El pulso de la biblioteca no debe transportar rutas de detalle innecesarias."""
import sys
import pytest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))


class _Reply:
    def json(self):
        return []


def _app():
    from flask import Flask
    from api import anime

    app = Flask(__name__)
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    return app


def test_summary_omite_rutas_de_detalle_sin_tocar_la_carga_completa(monkeypatch, tmp_path):
    from api import anime

    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_THUMBS_DIR', tmp_path / 'thumbs')
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: _Reply())
    monkeypatch.setattr(anime, '_es_sub_injected', lambda _path: False)
    monkeypatch.setattr(anime, '_escanear_carpetas', lambda _entry: [{
        'num': 1,
        'path': str(tmp_path / 'episodio.mkv'),
        'filename': 'episodio.mkv',
        'original_path': str(tmp_path / 'original.mkv'),
        'a4k': True,
        'size': 42,
    }])
    monkeypatch.setattr(anime, '_lib_read', lambda: {
        '1': {'title': 'Serie', 'local_path': str(tmp_path), 'episodes': {}, 'watched': {}},
    })

    client = _app().test_client()
    full = client.get('/api/anime/library').get_json()
    summary = client.get('/api/anime/library?summary=1').get_json()
    full_ep = full[0]['episodes'][0]
    summary_ep = summary[0]['episodes'][0]

    assert full_ep['local_path'].endswith('episodio.mkv')
    assert full_ep['filename'] == 'episodio.mkv'
    assert full_ep['original_path'].endswith('original.mkv')
    assert summary_ep['in_local'] is True
    assert summary_ep['a4k'] is True
    assert 'local_path' not in summary_ep
    assert 'filename' not in summary_ep
    assert 'original_path' not in summary_ep


def test_startup_snapshot_and_incremental_refresh(monkeypatch, tmp_path):
    from api import anime
    from api import anime_startup
    folder = tmp_path / 'serie'
    season = folder / 'batch' / 'temporada'
    season.mkdir(parents=True)
    other = tmp_path / 'otra'
    other.mkdir()
    for parent in [season, other]:
        (parent / '01.mkv').write_bytes(b'a')

    library = {str(n): dict(title=p.name, local_path=str(p), episodes={}, watched={})
               for n, p in enumerate([folder, other], 1)}
    root = tmp_path / 'normal'
    monkeypatch.setattr(anime, '_lib_path', lambda: root / 'anime_library.json')
    monkeypatch.setattr(anime, '_lib_read', lambda: library)
    monkeypatch.setattr(anime, '_backfill_done', True)
    monkeypatch.setattr(anime, '_scan_cache', {})
    monkeypatch.setattr(anime, '_folder_checked_at', {})
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: _Reply())
    scanned = []
    monkeypatch.setattr(anime, '_video_duration', lambda path: scanned.append(path) or 1440)
    client = _app().test_client()

    def read(mode='1'):
        response = client.get('/api/anime/library?startup=' + mode)
        assert response.status_code == 200
        return response.get_json()

    original = read()
    assert len(scanned) == 2
    anime._scan_cache.clear()
    scanned.clear()
    with monkeypatch.context() as m:
        m.setattr(anime_startup, 'folder_stamp', lambda *_: pytest.fail('Escaneo en primer render'))
        assert read() == {'cached': original}

    (season / '02.mkv').write_bytes(b'b')
    (season / '01.a4k.mkv').write_bytes(b'c')
    updated = read('refresh')
    assert len(scanned) == 2 and all(str(season) in p for p in scanned)
    assert len(updated[0]['episodes']) == 2
    assert updated[0]['episodes'][0]['a4k']
    assert read()['cached'] == updated

    (other / '01.mkv').unlink()
    other.rmdir()
    assert not read('refresh')[1]['episodes']
    library['1']['watched']['1'] = True
    assert read()[0]['episodes'][0]['watched']
    root = tmp_path / 'hidden'
    assert isinstance(read(), list)
    (root / '.cache/anime-startup-v1.json').write_text('{')
    assert isinstance(read(), list)

"""Moves require exclusive access to every selected source and destination."""
from pathlib import Path
import importlib

import pytest


def usage():
    return importlib.import_module('api.anime_file_usage')


def test_move_conflicts_with_playback_and_queued_bake(tmp_path):
    u = usage()
    video = tmp_path / 'show' / '1.mkv'
    playing = u.acquire_usage('playback', [video])
    baking = u.acquire_usage('queued-bake', [tmp_path / 'show' / '2.mkv'])
    try:
        with pytest.raises(ValueError):
            with u.reserve_paths('move', [video.parent], exclusive=True):
                pytest.fail('occupied folder must not be reserved')
    finally:
        u.release_usage(playing)
        u.release_usage(baking)
    with u.reserve_paths('move', [video.parent], exclusive=True):
        with pytest.raises(ValueError):
            u.acquire_usage('new-player', [video])


def test_unrelated_series_remains_usable(tmp_path):
    u = usage()
    with u.reserve_paths('move', [tmp_path / 'one'], exclusive=True):
        token = u.acquire_usage('player', [tmp_path / 'two' / '1.mkv'])
        u.release_usage(token)


def test_unknown_native_session_blocks_move(tmp_path):
    u = usage()
    journal = tmp_path / 'library' / '_anime_moves' / '_native_usage.json'
    video = tmp_path / 'show' / '1.mkv'
    token = u.acquire_usage('native', [video], journal=journal)
    # Simulate a fresh backend registry loading the durable native reservation.
    u._entries.clear()
    u.load_native_usage(journal)
    try:
        with pytest.raises(ValueError):
            with u.reserve_paths('move', [video.parent], exclusive=True):
                pytest.fail('unknown native session must block movement')
    finally:
        u.release_usage(token)
    assert not u.native_usage_tokens(journal)


def test_symlink_alias_conflicts_with_real_folder(tmp_path):
    u = usage()
    folder = tmp_path / 'real'
    folder.mkdir()
    alias = tmp_path / 'alias'
    alias.symlink_to(folder, target_is_directory=True)
    with u.reserve_paths('move', [folder], exclusive=True):
        with pytest.raises(ValueError):
            u.acquire_usage('reader', [alias / '1.mkv'])


def test_mutation_route_cannot_change_series_during_move(tmp_path, monkeypatch):
    from flask import Flask
    from api import anime
    from api.runtime import write_json_atomic
    u = usage()
    library = tmp_path / 'library.json'
    folder = tmp_path / 'show'
    write_json_atomic(library, {'42': {'local_path': str(folder)}})
    monkeypatch.setattr(anime, '_lib_path', lambda: library)
    app = Flask(__name__)
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    u.install_anime_usage_guards(app)
    with u.reserve_paths('move', [folder], exclusive=True):
        response = app.test_client().post('/api/anime/library/42/status', json={'status': 'watching'})
    assert response.status_code == 409
    assert 'status' not in anime._lib_read()['42']


def test_native_resolve_creates_durable_usage(tmp_path, monkeypatch):
    from flask import Flask
    from types import SimpleNamespace
    from api import anime
    u = usage()
    video = tmp_path / 'show' / '1.mkv'
    monkeypatch.setattr(anime, '_lib_path', lambda: tmp_path / 'library.json')
    monkeypatch.setattr(anime, 'resolve_episode_video', lambda data: (str(video), None))
    monkeypatch.setattr(anime, '_video_duration', lambda path: 60)
    monkeypatch.setattr(anime, '_probe_tracks', lambda path: {})
    monkeypatch.setattr(anime, '_video_to_win', lambda path: path)
    monkeypatch.setattr(anime.threading, 'Thread', lambda **kwargs: SimpleNamespace(start=lambda: None))
    app = Flask(__name__)
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    response = app.test_client().post('/api/anime/native/resolve', json={'anime_id': '42'})
    token = response.json['usage_token']
    try:
        assert response.status_code == 200
        with pytest.raises(ValueError):
            with u.reserve_paths('move', [video.parent], exclusive=True):
                pytest.fail('native playback should reserve its files')
    finally:
        u.release_usage(token)


def test_bake_reserves_before_worker_starts_and_cancel_releases(tmp_path, monkeypatch):
    from flask import Flask
    from queue import Queue
    from api import anime_upscale as bake
    u = usage()
    video = tmp_path / '1.mkv'
    video.write_bytes(b'video')
    monkeypatch.setattr(bake, '_video_pedido', lambda data: (str(video), None))
    monkeypatch.setattr(bake, 'disponible', lambda: (True, ''))
    monkeypatch.setattr(bake, '_arranca_hilo', lambda: None)
    monkeypatch.setattr(bake, '_trabajos', {})
    monkeypatch.setattr(bake, '_orden', [])
    monkeypatch.setattr(bake, '_cancelados', set())
    monkeypatch.setattr(bake, '_cola', Queue())
    app = Flask(__name__)
    app.register_blueprint(bake.anime_upscale_bp, url_prefix='/api/anime/upscale')
    client = app.test_client()
    response = client.post('/api/anime/upscale/start', json={'path': str(video)})
    assert response.status_code == 200
    try:
        with pytest.raises(ValueError):
            with u.reserve_paths('move', [tmp_path], exclusive=True):
                pytest.fail('queued bake must reserve its input')
    finally:
        client.post('/api/anime/upscale/cancel', json={'id': response.json['id']})
    with u.reserve_paths('move', [tmp_path], exclusive=True):
        pass


def test_windows_drive_case_alias_cannot_bypass_move_reservation():
    u = usage()
    with u.reserve_paths('move', [Path('/mnt/e/Anime/Test')], exclusive=True):
        with pytest.raises(ValueError):
            u.acquire_usage('reader', [Path('/mnt/e/anime/test/1.mkv')])


def test_native_release_cannot_release_other_job_tokens(tmp_path, monkeypatch):
    from flask import Flask
    from api import anime, anime_relocation as moves
    u = usage()
    monkeypatch.setattr(anime, '_lib_path', lambda: tmp_path / 'library.json')
    app = Flask(__name__)
    app.register_blueprint(moves.anime_relocation_bp, url_prefix='/api/anime/relocation')
    token = u.acquire_usage('bake', [tmp_path / '1.mkv'])
    try:
        response = app.test_client().post('/api/anime/relocation/usage/release', json={'token': token})
        assert response.status_code == 404
        with pytest.raises(ValueError):
            with u.reserve_paths('move', [tmp_path], exclusive=True):
                pytest.fail('non-native usage must remain reserved')
    finally:
        u.release_usage(token)


def test_mobile_stream_holds_usage_until_response_closes(tmp_path, monkeypatch):
    from flask import Flask
    from api import anime
    u = usage()
    video = tmp_path / '1.mkv'
    video.write_bytes(b'video-bytes')
    monkeypatch.setattr(anime, 'video_de_biblioteca', lambda *args: (str(video), None))
    app = Flask(__name__)
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    response = app.test_client().get('/api/anime/stream/42/1', buffered=False)
    try:
        assert response.status_code == 200
        with pytest.raises(ValueError):
            with u.reserve_paths('move', [tmp_path], exclusive=True):
                pytest.fail('stream must hold its input')
    finally:
        response.close()
    with u.reserve_paths('move', [tmp_path], exclusive=True):
        pass

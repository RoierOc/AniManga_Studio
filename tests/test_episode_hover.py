from types import SimpleNamespace
from flask import Flask


def test_hover_single_worker_cache_and_source_revision(monkeypatch, tmp_path):
    import api.anime_hover as H
    video = tmp_path / 'episode.mkv'
    video.write_bytes(b'video')
    monkeypatch.setattr(H, '_PREVIEW_DIR', tmp_path / 'clips')
    monkeypatch.setattr(H, 'resolve_episode_video', lambda data: (str(video), None))
    targets, commands = [], []
    class Thread:
        def __init__(self, target, args, **kwargs): targets.append((target, args))
        def start(self): pass
    # Isolate the test double: patching the shared threading module also captures
    # duration-cache writers and makes the count depend on unrelated background work.
    monkeypatch.setattr(H, 'threading', SimpleNamespace(Thread=Thread))
    def run(argv, **kwargs):
        commands.append(argv)
        if argv[0] == 'ffprobe': return SimpleNamespace(returncode=0, stdout='{"format":{"duration":"1200"}}')
        from pathlib import Path
        Path(argv[-1]).write_bytes(b'clip')
        return SimpleNamespace(returncode=0, stderr='')
    monkeypatch.setattr(H.subprocess, 'run', run)
    app = Flask(__name__); app.register_blueprint(H.anime_hover_bp)
    client = app.test_client()
    try:
        assert client.post('/episode_preview', json={'episode': 1}).status_code == 202
        assert client.post('/episode_preview', json={'episode': 1}).get_json()['status'] == 'generating'
        assert len(targets) == 1
        other = tmp_path / 'other.mkv'; other.write_bytes(b'other')
        monkeypatch.setattr(H, 'resolve_episode_video', lambda data: (str(other), None))
        assert client.post('/episode_preview', json={'episode': 2}).get_json()['status'] == 'busy'
        assert len(targets) == 1
        monkeypatch.setattr(H, 'resolve_episode_video', lambda data: (str(video), None))
        targets[0][0](*targets[0][1])
        ready = client.post('/episode_preview', json={'episode': 1}).get_json()
        assert ready['status'] == 'ready'
        assert 'hover_v2_' in ready['url']
        assert ready['url'].endswith('.mp4')
        ffmpeg = commands[-1]
        assert '-an' in ffmpeg and '-sn' in ffmpeg
        assert ffmpeg.count('-i') == 4
        assert [ffmpeg[i + 1] for i, value in enumerate(ffmpeg) if value == '-ss'] == ['180.0', '420.0', '660.0', '900.0']
        assert [ffmpeg[i + 1] for i, value in enumerate(ffmpeg) if value == '-t'] == ['2'] * 4
        filters = ffmpeg[ffmpeg.index('-filter_complex') + 1]
        assert '480' in filters and 'concat=n=4:v=1:a=0' in filters
        assert [ffmpeg[i + 1] for i, value in enumerate(ffmpeg) if value == '-threads'] == ['1', '1', '1', '1', '2']
        assert len(targets) == 1
        video.write_bytes(b'changed video')
        assert client.post('/episode_preview', json={'episode': 1}).status_code == 202
        assert len(targets) == 2
    finally:
        H._active = None


def test_hover_rejects_invalid_and_unauthorized_sources(monkeypatch):
    import api.anime_hover as H
    app = Flask(__name__); app.register_blueprint(H.anime_hover_bp)
    client = app.test_client()
    assert client.post('/episode_preview', json=[]).status_code == 400
    assert client.post('/episode_preview', json={'episode': 'wrong'}).status_code == 400
    monkeypatch.setattr(H, 'resolve_episode_video', lambda data: (None, ('not registered', 403)))
    assert client.post('/episode_preview', json={'episode': 1}).status_code == 403


def test_failed_generation_never_publishes_partial_clip(monkeypatch, tmp_path):
    import api.anime_hover as H
    monkeypatch.setattr(H.subprocess, 'run', lambda *args, **kwargs: SimpleNamespace(stdout='broken'))
    out = tmp_path / 'failed.mp4'
    out.with_suffix('.tmp.mp4').write_bytes(b'partial')
    H._active = 'failed'
    H._generate('video.mkv', 'failed', out)
    assert not out.exists() and not out.with_suffix('.tmp.mp4').exists()
    assert H._active is None and 'failed' in H._failures
    H._failures.clear()

"""A startup warmup must not freeze Flask routes before registration ends."""
import os
from pathlib import Path
import subprocess
import sys


def test_warmup_starts_after_routes_are_registered():
    script = '''
import sys, threading
def start(thread):
    if getattr(thread._target, '__name__', '') == '_warm_anime_library':
        app = sys.modules['app'].app
        assert '/health' in {route.rule for route in app.url_map.iter_rules()}
        app.test_client().get('/route-that-does-not-exist')
threading.Thread.start = start
import app
assert '/shutdown' in {route.rule for route in app.app.url_map.iter_rules()}
'''
    root = Path(__file__).resolve().parents[1]
    result = subprocess.run([sys.executable, '-c', script], cwd=root,
                            env={**os.environ, 'ANIME_LIBRARY_PREWARM': '1', 'PYTHONPATH': str(root / 'src')},
                            capture_output=True, text=True, timeout=20)
    assert result.returncode == 0, result.stderr


def test_default_startup_recovers_reservations_without_scanning_anime(tmp_path):
    script = '''
import threading
from api import anime_relocation_jobs as jobs
recovered = []
jobs.recover_all_moves = lambda: recovered.append(True)
def start(thread):
    if getattr(thread._target, '__name__', '') == '_warm_anime_library':
        raise AssertionError('unexpected startup library scan')
threading.Thread.start = start
import app
assert recovered == [True]
'''
    root = Path(__file__).resolve().parents[1]
    result = subprocess.run([sys.executable, '-c', script], cwd=root,
                            env={**os.environ, 'ANIME_LIBRARY_PREWARM': '0', 'PYTHONPATH': str(root / 'src'), 'DATA_ROOT': str(tmp_path)},
                            capture_output=True, text=True, timeout=20)
    assert result.returncode == 0, result.stderr

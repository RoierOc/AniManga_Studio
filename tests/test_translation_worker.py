"""Exercise the real extract → translate → sidecar path without GPU, network or library changes."""
import json
import shutil
import subprocess
import pytest
from api import subtitle as S, translation_providers as P


@pytest.fixture
def video(tmp_path, monkeypatch):
    if not shutil.which('ffmpeg'): pytest.skip('ffmpeg no instalado')
    from api import subtitle_review, subtitle_checkpoint
    monkeypatch.setattr(subtitle_checkpoint, 'ROOT', tmp_path / 'checkpoints')
    monkeypatch.setattr(subtitle_review, 'ROOT', tmp_path / 'reviews')
    source = tmp_path / 'source.srt'
    source.write_text('1\n00:00:00,000 --> 00:00:01,000\nHello\n\n')
    path = tmp_path / 'episode.mkv'
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=size=16x16:rate=1', '-i', str(source), '-t', '1', '-c:v', 'libx264', '-c:s', 'srt', str(path)], check=True, capture_output=True)
    monkeypatch.setattr(S, '_mark_es_injected', lambda *a: None)
    monkeypatch.setattr(S, '_EMBED_IN_MKV', False)
    monkeypatch.setattr(S, '_tasks', {'test': {}})
    monkeypatch.setattr(S, '_cancel_flags', {})
    return path


def test_worker_publishes_translated_sidecar_without_changing_video(video, monkeypatch):
    before = video.read_bytes()
    monkeypatch.setattr(P, 'request_batch', lambda payload, *args: {'translations': [{'id': 1, 'text': 'Hola'}]})
    settings = {'provider': 'cohere', 'cohere_model': 'north-small-translate-1.0', 'cohere_key': 'fake', 'prompt': 'frozen', 'glossary': ''}
    S._do_translate('test', str(video), 0, 'subrip', 1, translation_settings=settings)
    assert S._tasks['test']['status'] == 'done'
    assert 'Hola' in video.with_suffix('.spa.srt').read_text()
    assert video.read_bytes() == before and S._tasks['test']['engine'] == 'cohere'


def test_worker_failure_keeps_existing_sidecar(video, monkeypatch):
    existing = video.with_suffix('.spa.srt'); existing.write_text('original español')
    monkeypatch.setattr(P, 'request_batch', lambda *args: {'translations': []})
    S._do_translate('test', str(video), 0, 'subrip', 1, translation_settings={'provider': 'cohere', 'cohere_model': 'north', 'cohere_key': 'fake', 'prompt': '', 'glossary': ''})
    assert S._tasks['test']['status'] == 'error' and existing.read_text() == 'original español'


def test_successful_retranslation_waits_for_review_and_keeps_previous(video, monkeypatch):
    previous = video.with_suffix('.spa.srt'); previous.write_text('1\n00:00:00,000 --> 00:00:01,000\nAnterior\n')
    monkeypatch.setattr(P, 'request_batch', lambda payload, *args: {'translations': [{'id':1, 'text':'Nueva'}]})
    S._do_translate('test', str(video), 0, 'subrip', 1, translation_settings={'provider':'cohere','cohere_model':'north','cohere_key':'fake','prompt':'','glossary':''})
    assert S._tasks['test']['status'] == 'done' and S._tasks['test']['review_pending']
    assert 'Anterior' in previous.read_text()

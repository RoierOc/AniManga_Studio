"""Contrato externo de estudio; sin red, vídeos reales ni procesos pesados."""
import io
import json
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from flask import Flask

from api import anime, language_study as study, subtitle


@pytest.fixture
def env(tmp_path, monkeypatch):
    from api import language_study_external as external
    external._cache.clear()
    video = tmp_path / 'Ep01.mkv'
    video.write_bytes(b'video unchanged')
    monkeypatch.setattr(anime, '_lib_read', lambda: {
        'test': {'al_id': 123, 'title': 'Example', 'local_path': str(tmp_path),
                 'episodes': {'1': {}, '2': {}}}})
    monkeypatch.setattr(anime, '_find_video', lambda *args: str(video))
    monkeypatch.setattr(study, '_probe', lambda path: [])
    monkeypatch.setattr(external, 'get_secret', lambda name: 'fixture-key')
    monkeypatch.setattr(anime, '_video_to_win', lambda path: 'C:\\Anime\\' + path.split('/')[-1])
    monkeypatch.setattr(subtitle, '_get_anime_titles', lambda anime_id: ['Example'])
    monkeypatch.setattr(subtitle, '_ext_search_jimaku', lambda *args, **kw: [])
    monkeypatch.setattr(subtitle, '_ext_search_opensubtitles', lambda *args, **kw: [
        {'source': 'opensubtitles', 'language': 'en', 'title': 'English', 'file_id': 7},
        {'source': 'opensubtitles', 'language': 'ja', 'title': 'Japanese', 'file_id': 8},
        {'source': 'opensubtitles', 'language': 'und', 'title': 'Unknown', 'file_id': 9}])
    app = Flask(__name__)
    app.register_blueprint(external.language_study_external_bp, url_prefix='/api/language-study')
    return external, app.test_client(), video


def post(env, route, **extra):
    return env[1].post('/api/language-study/' + route,
                       json={'anime_id': 'test', 'episode': 1, **extra})


def test_search_contract_filters_real_metadata_and_hides_locators(env):
    response = post(env, 'search', language='en')
    assert response.status_code == 200
    result = response.json['results'][0]
    assert set(result) == {'id', 'title', 'source', 'language'}
    assert result['language'] == 'en'
    assert len(response.json['results']) == 1
    assert '/tmp' not in json.dumps(response.json)
    assert post(env, 'search', language='ja').json['results'][0]['title'] == 'Japanese'


def test_auth_validation_and_episode_bound_ids(env):
    assert post(env, 'search', anime_id='foreign', language='en').status_code == 403
    assert post(env, 'search', anime_id=123, language='en').status_code == 400
    assert post(env, 'search', language='es').status_code == 400
    result = post(env, 'search', language='en').json['results'][0]
    assert post(env, 'download', episode=2, result_id=result['id']).status_code == 404
    assert post(env, 'download', result_id='https://evil.test/a.srt').status_code == 404


def test_sources_distinguish_missing_key_empty_and_failure_without_secrets(env, monkeypatch):
    monkeypatch.setattr(env[0], 'get_secret', lambda name: '' if name == 'JIMAKU_API_KEY' else 'key')
    def failed(*args, **kw):
        kw['report'].append({'source': 'opensubtitles', 'status': 'error', 'error': 'secret /private/path'})
        return []
    monkeypatch.setattr(subtitle, '_ext_search_opensubtitles', failed)
    sources = post(env, 'search', language='en').json['sources']
    assert [row['status'] for row in sources] == ['error', 'unconfigured']
    assert 'secret' not in json.dumps(sources) and '/private' not in json.dumps(sources)
    env[0]._cache.clear()
    monkeypatch.setattr(subtitle, '_ext_search_opensubtitles', lambda *args, **kw: [])
    assert post(env, 'search', language='en').json['sources'][0]['status'] == 'empty'


def test_search_cache_ttl_and_shared_inflight(env, monkeypatch):
    entered, release = threading.Event(), threading.Event()
    calls = []
    def search(*args, **kw):
        calls.append(1)
        entered.set()
        assert release.wait(3)
        return [{'source': 'opensubtitles', 'language': 'en', 'title': 'English', 'file_id': 7}]
    monkeypatch.setattr(subtitle, '_ext_search_opensubtitles', search)
    def request():
        with env[1].application.test_client() as client:
            return client.post('/api/language-study/search', json={
                'anime_id': 'test', 'episode': 1, 'language': 'en'}).json
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(request)
        assert entered.wait(3)
        second = pool.submit(request)
        release.set()
        a, b = first.result(), second.result()
    assert a == b and len(calls) == 1
    monkeypatch.setattr(env[0], 'SEARCH_TTL', -1)
    assert post(env, 'download', result_id=a['results'][0]['id']).status_code == 404
    post(env, 'search', language='en')
    assert len(calls) == 2


SRT = b'1\n00:00:01,000 --> 00:00:02,000\nHello world\n\n'


def test_download_atomic_sidecar_inventory_and_unchanged_video(env, monkeypatch):
    monkeypatch.setattr(env[0], '_download_bytes', lambda row: (SRT, 'srt'))
    result = post(env, 'search', language='en').json['results'][0]
    response = post(env, 'download', result_id=result['id'], url='https://evil.test', path='/private')
    assert response.status_code == 200
    track = response.json['track']
    assert track['source'] == 'sidecar' and track['language'] == 'en' and track['codec'] == 'subrip'
    assert track['text_supported'] is True and track['stream_index'] is None
    assert response.json['win_path'].startswith('C:\\Anime\\Ep01.study.en.')
    sidecars = list(env[2].parent.glob('Ep01.study.en.*.srt'))
    assert len(sidecars) == 1 and sidecars[0].read_bytes() == SRT
    assert env[2].read_bytes() == b'video unchanged'
    assert post(env, 'download', result_id=result['id']).status_code == 200
    assert not list(env[2].parent.glob('*.tmp'))


@pytest.mark.parametrize('raw,language', [(b'', 'en'), (b'<html>error</html>', 'en'),
    (SRT, 'ja'), ('1\n00:00:01,000 --> 00:00:02,000\nこんにちは\n'.encode(), 'en')])
def test_download_rejects_empty_invalid_or_wrong_language(env, monkeypatch, raw, language):
    monkeypatch.setattr(env[0], '_download_bytes', lambda row: (raw, 'srt'))
    result = post(env, 'search', language=language).json['results'][0]
    assert post(env, 'download', result_id=result['id']).status_code == 422
    assert not list(env[2].parent.glob('*.study.*'))


@pytest.mark.parametrize('url', ['http://jimaku.cc/a', 'https://jimaku.cc.evil.test/a',
    'https://127.0.0.1/a', 'https://user:pass@jimaku.cc/a', 'https://jimaku.cc:444/a'])
def test_download_rejects_untrusted_urls(env, url):
    with pytest.raises(study.StudyError):
        env[0]._fetch(url, 'jimaku')


def test_jimaku_uses_explicit_language_not_provider_or_title(monkeypatch):
    monkeypatch.setattr(subtitle, 'get_secret', lambda name: 'key')
    class Response(io.BytesIO):
        pass
    def open_url(req, **kwargs):
        if 'entries/search' in req.full_url:
            data = [{'id': 1, 'flags': {'non_japanese': False}}]
        else:
            data = [{'name': name, 'url': 'https://jimaku.cc/' + name} for name in
                    ['Example.ja.srt', 'Example.en.ass', '日本語.srt', 'Example.ja-en.srt']]
        return Response(json.dumps(data).encode())
    monkeypatch.setattr(subtitle._ur, 'urlopen', open_url)
    report = []
    results = subtitle._ext_search_jimaku('123', ['Example'], 1, language='ja', report=report)
    assert [row['title'] for row in results] == ['Example.ja.srt']
    assert results[0]['language'] == 'ja' and report[0]['status'] == 'ok'

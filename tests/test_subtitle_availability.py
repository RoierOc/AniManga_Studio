from flask import Flask


def test_availability_without_video_caches_and_preserves_source_errors(monkeypatch):
    from api import subtitle_availability as A
    cache, calls = {}, []
    monkeypatch.setattr(A, 'cache_get', lambda ns, key, ttl: cache.get(key))
    monkeypatch.setattr(A, 'cache_set', lambda ns, key, value, **kwargs: cache.update({key: value}))
    monkeypatch.setattr(A, '_ql', lambda *args: {'Media': {
        'id': 42, 'format': 'MOVIE', 'title': {'english': 'Film', 'romaji': 'Eiga'}, 'synonyms': []}})
    def search(titles, episode, **kwargs):
        calls.append((titles, episode))
        kwargs['report'].append({'source': 'opensubtitles', 'status': 'ok', 'found': 1})
        return [{'source': 'opensubtitles', 'language': 'es', 'title': 'Film BluRay'}]
    monkeypatch.setattr(A, '_ext_find_spanish_subs', search)
    app = Flask(__name__); app.register_blueprint(A.subtitle_availability_bp)
    client = app.test_client()
    assert client.get('/availability?al_id=42&episode=1').json['results'][0]['language'] == 'es'
    client.get('/availability?al_id=42&episode=1')
    assert calls == [(['Film', 'Eiga'], 0)]
    assert client.get('/availability?al_id=bad').status_code == 400


def test_failed_sidecar_replace_preserves_existing(monkeypatch, tmp_path):
    from api import subtitle as S
    video = tmp_path / 'Film.mkv'; video.write_bytes(b'video')
    old = tmp_path / 'Film.spa.srt'; old.write_text('previous subtitle')
    new = tmp_path / 'new.ass'; new.write_text('new subtitle')
    monkeypatch.setattr(S.os, 'replace', lambda *args: (_ for _ in ()).throw(OSError('disk full')))
    import pytest
    with pytest.raises(OSError): S._save_sub_external(str(video), str(new))
    assert old.read_text() == 'previous subtitle'
    assert video.read_bytes() == b'video'


def test_reinject_works_when_spanish_is_only_a_sidecar(monkeypatch, tmp_path):
    from api import subtitle as S
    video = tmp_path / 'Film.mkv'; video.write_bytes(b'original video')
    sidecar = tmp_path / 'Film.spa.srt'; sidecar.write_text('1\n00:00:01,000 --> 00:00:02,000\nHola\n')
    monkeypatch.setattr(S, '_resolve_video_path', lambda *args: str(video))
    monkeypatch.setattr(S, '_ffprobe_tracks', lambda *args: [])
    app = Flask(__name__); app.register_blueprint(S.subtitle_bp)
    response = app.test_client().post('/reinject', json={'anime_id': '42', 'episode': 1})
    assert response.status_code == 200
    assert 'Hola' in sidecar.read_text()
    assert video.read_bytes() == b'original video'


def test_availability_does_not_cache_failed_sources(monkeypatch):
    from api import subtitle_availability as A
    writes, calls = [], []
    identity = {'id': 42, 'format': 'TV', 'title': {'english': 'Show'}}
    monkeypatch.setattr(A, 'cache_get', lambda ns, key, ttl: identity if key.startswith('identity:') else None)
    monkeypatch.setattr(A, 'cache_set', lambda *args, **kwargs: writes.append(args))
    def search(titles, episode, **kwargs):
        calls.append(episode)
        kwargs['report'].append({'source': 'subdivx', 'status': 'error', 'found': 0})
        return []
    monkeypatch.setattr(A, '_ext_find_spanish_subs', search)
    app = Flask(__name__); app.register_blueprint(A.subtitle_availability_bp)
    for _ in range(2): assert app.test_client().get('/availability?al_id=42&episode=3').json['sources'][0]['status'] == 'error'
    assert calls == [3, 3]
    assert not writes

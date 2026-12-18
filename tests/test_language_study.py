"""Contrato backend del piloto, con archivos sintéticos y herramientas aisladas."""
import json
import runpy
import subprocess
from concurrent.futures import ThreadPoolExecutor
import threading

import pysubs2

import pytest
from flask import Flask

from api import anime
from api import language_study as study
from api.anime_file_usage import reserve_paths


@pytest.fixture
def env(tmp_path, monkeypatch):
    if hasattr(study, '_cache'):
        study._cache.clear()
    video = tmp_path / 'Ep01.mkv'
    video.write_bytes(b'synthetic video')
    monkeypatch.setattr(anime, '_lib_read', lambda: {
        'test': {'local_path': str(tmp_path), 'episodes': {'1': {}}},
    })
    monkeypatch.setattr(anime, '_find_video', lambda path, episode: str(video))
    monkeypatch.setattr(study, '_probe', lambda path: [])
    app = Flask(__name__)
    app.register_blueprint(study.language_study_bp, url_prefix='/api/language-study')
    return app, video, {'anime_id': 'test', 'episode': 1, 'local_path': str(video)}


def post(env, route, **extra):
    app, _, ref = env
    with app.test_client() as client:
        return client.post('/api/language-study/' + route, json={**ref, **extra})


def test_image_before_ass_preserves_indices_and_rejects_image(env, monkeypatch):
    monkeypatch.setattr(study, '_probe', lambda path: [
        {'index': 0, 'codec_type': 'video'},
        {'index': 2, 'codec_type': 'subtitle', 'codec_name': 'hdmv_pgs_subtitle'},
        {'index': 4, 'codec_type': 'subtitle', 'codec_name': 'ass',
         'tags': {'language': 'jpn', 'title': 'Dialogue'}, 'disposition': {'forced': 1}},
    ])
    tracks = post(env, 'tracks').json['tracks']
    assert [(t['stream_index'], t['subtitle_index']) for t in tracks] == [(2, 0), (4, 1)]
    assert tracks[1]['language'] == 'jpn'
    assert tracks[1]['forced'] is True
    assert tracks[0]['language'] == 'und'
    assert str(env[1]) not in json.dumps(tracks)
    response = post(env, 'segments', track_id=tracks[0]['id'])
    assert response.status_code == 422
    assert response.json['code'] == 'non_text_subtitle'


def test_sidecars_require_exact_stem_boundary(env):
    parent = env[1].parent
    (parent / 'Ep01.en.srt').write_text('')
    (parent / 'Ep010.en.srt').write_text('')
    tracks = post(env, 'tracks').json['tracks']
    assert len(tracks) == 1
    assert tracks[0]['language'] == 'en'
    assert tracks[0]['title'] == 'Ep01.en.srt'
    assert tracks[0]['stream_index'] is None
    assert tracks[0]['subtitle_index'] is None


def test_unregistered_path_is_forbidden(env, tmp_path):
    response = post(env, 'tracks', local_path=str(tmp_path.parent / 'foreign.mkv'))
    assert response.status_code == 403


def test_foreign_sidecar_symlink_is_forbidden(env, tmp_path):
    foreign = tmp_path.parent / (tmp_path.name + '-foreign.srt')
    foreign.write_text('')
    (env[1].parent / 'Ep01.en.srt').symlink_to(foreign)
    assert post(env, 'tracks').status_code == 403


def test_probe_failure_is_not_empty_inventory(env, monkeypatch):
    monkeypatch.undo()
    # Exercise the real bounded tool path, with only the external process replaced.
    with monkeypatch.context() as m:
        m.setattr(anime, '_lib_read', lambda: {'test': {'local_path': str(env[1].parent)}})
        m.setattr(anime, '_find_video', lambda *args: str(env[1]))
        m.setattr(study.subprocess, 'run', lambda *args, **kwargs:
                  subprocess.CompletedProcess(args[0], 1, b'', b'broken file'))
        response = post(env, 'tracks')
    assert response.status_code == 502
    assert response.json['code'] == 'tool_failed'


SRT = '1\n00:00:01,000 --> 00:00:02,500\nHello\nworld\n\n'


def sidecar(env, text=SRT, suffix='en.srt'):
    path = env[1].with_name('Ep01.' + suffix)
    path.write_text(text, encoding='utf-8')
    track = next(t for t in post(env, 'tracks').json['tracks'] if t['source'] == 'sidecar')
    return path, track['id']


def test_srt_original_times_multiline_and_empty_are_distinct(env):
    path, track_id = sidecar(env)
    response = post(env, 'segments', track_id=track_id)
    assert response.status_code == 200
    assert response.json == {'track_id': track_id, 'truncated': False, 'segments': [
        {'id': response.json['segments'][0]['id'], 'start': 1.0, 'end': 2.5, 'text': 'Hello\nworld'},
    ]}
    path.write_text('')
    assert post(env, 'segments', track_id=track_id).json['segments'] == []


def test_ass_filters_drawings_comments_signs_and_keeps_simultaneous_dialogue(env):
    subs = pysubs2.SSAFile()
    subs.styles['Signs'] = pysubs2.SSAStyle()
    subs.events = [
        pysubs2.SSAEvent(start=1000, end=3000, text=r'{\i1}Hello{\i0}\Nworld'),
        pysubs2.SSAEvent(start=1000, end=2000, text='Overlap'),
        pysubs2.SSAEvent(start=0, end=4000, text='SHOP', style='Signs'),
        pysubs2.SSAEvent(start=0, end=4000, text=r'{\p1}m 0 0 l 1 1{\p0}'),
        pysubs2.SSAEvent(start=0, end=4000, text='comment', type='Comment'),
    ]
    _, track_id = sidecar(env, subs.to_string('ass'), 'ja.ass')
    rows = post(env, 'segments', track_id=track_id).json['segments']
    assert [(r['start'], r['end'], r['text']) for r in rows] == [
        (1, 3, 'Hello\nworld'), (1, 2, 'Overlap'),
    ]
    assert len({r['id'] for r in rows}) == 2


def test_ass_exposes_dialogue_style_normalized_to_720(env):
    subs = pysubs2.SSAFile()
    subs.info['PlayResY'] = '1080'
    subs.styles['Default'] = pysubs2.SSAStyle(fontname='Dialogue Font', fontsize=45, bold=True, outline=3, shadow=0)
    subs.events = [pysubs2.SSAEvent(start=1000, end=3000, text='Hello')]
    _, track_id = sidecar(env, subs.to_string('ass'), 'en.ass')
    row = post(env, 'segments', track_id=track_id).json['segments'][0]
    assert row['style']['font'] == 'Dialogue Font'
    assert row['style']['size'] == 30
    assert row['style']['outline'] == 2
    assert row['style']['bold'] is True


def test_unknown_or_forged_track_is_rejected(env):
    assert post(env, 'segments', track_id='/etc/passwd').status_code == 404


@pytest.mark.parametrize('payload', [[], {}, {'anime_id': 'test', 'episode': float('inf')},
                                    {'anime_id': 'test', 'episode': True}])
def test_invalid_episode_ref_is_400(env, payload):
    with env[0].test_client() as client:
        assert client.post('/api/language-study/tracks', json=payload).status_code == 400


def test_local_identity_cannot_skip_registration(env):
    assert post(env, 'tracks', anime_id='').status_code == 400
    assert post(env, 'tracks', anime_id='other').status_code == 403
    assert post(env, 'tracks', info_hash='foreign').status_code == 403


def test_video_symlink_outside_registered_root_is_forbidden(env, monkeypatch, tmp_path):
    target = tmp_path.parent / (tmp_path.name + '-foreign.mkv')
    target.write_bytes(b'foreign')
    link = tmp_path / 'link.mkv'
    link.symlink_to(target)
    monkeypatch.setattr(anime, '_find_video', lambda *args: str(link))
    assert post(env, 'tracks', local_path=str(link)).status_code == 403


def test_same_directory_foreign_sidecar_symlink_is_forbidden(env):
    target = env[1].with_name('Ep010.en.srt')
    target.write_text(SRT)
    env[1].with_name('Ep01.en.srt').symlink_to(target)
    assert post(env, 'tracks').status_code == 403


def test_busy_and_reservation_release_after_extraction_error(env, monkeypatch):
    monkeypatch.setattr(study, '_probe', lambda path: [
        {'codec_type': 'subtitle', 'codec_name': 'mov_text', 'index': 3},
    ])
    track_id = post(env, 'tracks').json['tracks'][0]['id']
    with reserve_paths('move', [env[1]], exclusive=True):
        assert post(env, 'segments', track_id=track_id).json['code'] == 'file_busy'
    def fail(*args, **kwargs):
        raise subprocess.TimeoutExpired(args[0], kwargs['timeout'])
    monkeypatch.setattr(study.subprocess, 'run', fail)
    response = post(env, 'segments', track_id=track_id)
    assert response.status_code == 504
    assert response.json['code'] == 'tool_timeout'
    with reserve_paths('move', [env[1]], exclusive=True):
        pass


def test_size_and_event_limits_reject_instead_of_truncate(env, monkeypatch):
    _, track_id = sidecar(env)
    monkeypatch.setattr(study, 'MAX_SUBTITLE_BYTES', 8)
    assert post(env, 'segments', track_id=track_id).json['code'] == 'limit_exceeded'
    monkeypatch.setattr(study, 'MAX_SUBTITLE_BYTES', 10 * 1024 * 1024)
    monkeypatch.setattr(study, 'MAX_EVENTS', 0)
    assert post(env, 'segments', track_id=track_id).json['code'] == 'limit_exceeded'


def test_corrupt_subtitle_is_error_not_empty(env):
    _, track_id = sidecar(env, 'not an srt')
    response = post(env, 'segments', track_id=track_id)
    assert response.status_code == 422
    assert response.json['code'] == 'invalid_subtitle'


def test_cache_invalidates_video_and_sidecar_and_deduplicates_requests(env, monkeypatch):
    path, track_id = sidecar(env)
    original = study._parse
    entered, release = threading.Event(), threading.Event()
    waiting = threading.Event()
    calls = []
    cached = study._cached
    def mark_waiter(key, compute):
        with study._cache_lock:
            if key in study._inflight:
                waiting.set()
        return cached(key, compute)
    monkeypatch.setattr(study, '_cached', mark_waiter)
    def parse(*args):
        calls.append(1)
        entered.set()
        assert release.wait(3)
        return original(*args)
    monkeypatch.setattr(study, '_parse', parse)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(post, env, 'segments', track_id=track_id)
        assert entered.wait(3)
        second = pool.submit(post, env, 'segments', track_id=track_id)
        assert waiting.wait(3)
        release.set()
        assert first.result().json == second.result().json
    assert len(calls) == 1
    assert post(env, 'segments', track_id=track_id).status_code == 200
    assert len(calls) == 1
    path.write_text(SRT.replace('Hello', 'Changed'))
    assert post(env, 'segments', track_id=track_id).json['segments'][0]['text'] == 'Changed\nworld'
    env[1].write_bytes(b'changed video fingerprint')
    assert post(env, 'segments', track_id=track_id).status_code == 200
    assert len(calls) == 3


def test_cache_evicts_by_entry_and_byte_limits(env, monkeypatch):
    monkeypatch.setattr(study, 'CACHE_TRACKS', 2)
    monkeypatch.setattr(study, 'CACHE_BYTES', 32)
    for key in range(3):
        assert study._cached(('test', key), lambda: ['1234567890']) == ['1234567890']
    assert len(study._cache) <= 2
    assert sum(len(raw) for raw in study._cache.values()) <= 32


@pytest.mark.parametrize('container,codec', [('mkv', 'ass'), ('mp4', 'mov_text')])
def test_real_synthetic_container_extracts_selected_text(env, monkeypatch, container, codec):
    source = env[1].with_name('input.srt')
    source.write_text(SRT)
    video = env[1].with_suffix('.' + container)
    subprocess.run(['ffmpeg', '-nostdin', '-y', '-v', 'error', '-f', 'lavfi', '-i',
                    'color=s=16x16:d=3', '-i', str(source), '-c:v', 'mpeg4', '-c:s', codec,
                    '-metadata:s:s:0', 'language=eng', str(video)], check=True, timeout=15)
    monkeypatch.setattr(anime, '_find_video', lambda *args: str(video))
    monkeypatch.setattr(study, '_probe', _REAL_PROBE)
    tracks = post(env, 'tracks').json['tracks']
    track = next(t for t in tracks if t['source'] == 'embedded')
    response = post(env, 'segments', track_id=track['id'])
    assert response.status_code == 200
    assert response.json['segments'][0]['text'] == 'Hello\nworld'
    assert response.json['segments'][0]['start'] == 1


_REAL_PROBE = study._probe


def test_inventory_reuses_probe_and_invalidates_modified_video(env, monkeypatch):
    calls = []
    def probe(path):
        calls.append(path)
        return []
    monkeypatch.setattr(study, '_probe', probe)
    assert post(env, 'tracks').json == {'tracks': []}
    assert post(env, 'tracks').json == {'tracks': []}
    assert len(calls) == 1
    env[1].write_bytes(b'changed')
    assert post(env, 'tracks').status_code == 200
    assert len(calls) == 2


@pytest.mark.parametrize('suffix,language', [('srt', 'und'), ('fr.srt', 'fr'), ('deu.ass', 'deu'),
                                           ('es-419.srt', 'es-419'), ('dialogue.srt', 'und')])
def test_sidecar_language_comes_only_from_declared_filename(env, suffix, language):
    _, track_id = sidecar(env, suffix=suffix)
    track = next(t for t in post(env, 'tracks').json['tracks'] if t['id'] == track_id)
    assert track['language'] == language


@pytest.mark.parametrize('suffix', ['en.ass', 'en.ssa', 'en.srt'])
def test_unrecognized_subtitle_format_is_error(env, suffix):
    _, track_id = sidecar(env, 'garbage', suffix)
    assert post(env, 'segments', track_id=track_id).json['code'] == 'invalid_subtitle'


def test_ffprobe_timeout_is_error_and_releases_reservation(env, monkeypatch):
    monkeypatch.setattr(study, '_probe', _REAL_PROBE)
    def timeout(command, **kwargs):
        assert kwargs['timeout'] == 15
        raise subprocess.TimeoutExpired(command, kwargs['timeout'])
    monkeypatch.setattr(study.subprocess, 'run', timeout)
    assert post(env, 'tracks').json['code'] == 'tool_timeout'
    with reserve_paths('move', [env[1]], exclusive=True):
        pass


def test_embedded_extraction_uses_global_index_and_rejects_oversize(env, monkeypatch):
    monkeypatch.setattr(study, '_probe', lambda path: [
        {'codec_type': 'subtitle', 'codec_name': 'hdmv_pgs_subtitle', 'index': 1},
        {'codec_type': 'subtitle', 'codec_name': 'ass', 'index': 5},
    ])
    track_id = post(env, 'tracks').json['tracks'][1]['id']
    monkeypatch.setattr(study, 'MAX_SUBTITLE_BYTES', 8)
    outputs = []
    def extract(command, **kwargs):
        assert command[command.index('-map') + 1] == '0:5'
        assert kwargs['timeout'] == 60
        from pathlib import Path
        output = Path(command[-1])
        outputs.append(output)
        for path in (env[1], output):
            with pytest.raises(ValueError, match='ocupados'):
                with reserve_paths('move', [path], exclusive=True):
                    pass
        output.write_bytes(b'x' * 9)
        return subprocess.CompletedProcess(command, 0)
    monkeypatch.setattr(study.subprocess, 'run', extract)
    assert post(env, 'segments', track_id=track_id).json['code'] == 'limit_exceeded'
    assert not outputs[0].parent.exists()
    with reserve_paths('move', [env[1], outputs[0]], exclusive=True):
        pass


def test_sidecar_reservation_blocks_move_during_parse(env, monkeypatch):
    path, track_id = sidecar(env)
    parse = study._parse
    def guarded(*args):
        with pytest.raises(ValueError, match='ocupados'):
            with reserve_paths('move', [path], exclusive=True):
                pass
        return parse(*args)
    monkeypatch.setattr(study, '_parse', guarded)
    assert post(env, 'segments', track_id=track_id).status_code == 200
    with reserve_paths('move', [path], exclusive=True):
        pass


def test_cache_failure_unblocks_all_waiters_and_allows_retry(env):
    entered, release, waiting = threading.Event(), threading.Event(), threading.Event()
    def fail():
        entered.set()
        assert release.wait(3)
        raise study.StudyError('synthetic failure', 'tool_failed', 502)
    def waiter():
        waiting.set()
        return study._cached(('failed',), fail)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(study._cached, ('failed',), fail)
        assert entered.wait(3)
        second = pool.submit(waiter)
        assert waiting.wait(3)
        release.set()
        for task in (first, second):
            with pytest.raises(study.StudyError):
                task.result()
    assert study._cached(('failed',), lambda: []) == []


def test_malformed_ass_event_cannot_be_reported_as_empty(env):
    _, track_id = sidecar(env, '[Events]\nDialogue: garbage\n', 'en.ass')
    response = post(env, 'segments', track_id=track_id)
    assert response.status_code == 422
    assert response.json['code'] == 'invalid_subtitle'


def test_valid_empty_ass_and_ssa_multiline(env):
    subs = pysubs2.SSAFile()
    path, track_id = sidecar(env, subs.to_string('ssa'), 'en.ssa')
    assert post(env, 'segments', track_id=track_id).json['segments'] == []
    subs.events.append(pysubs2.SSAEvent(start=1500, end=3000, text=r'First\NSecond'))
    path.write_text(subs.to_string('ssa'))
    assert post(env, 'segments', track_id=track_id).json['segments'][0]['text'] == 'First\nSecond'


def test_file_index_and_extreme_episode_validate_as_input(env):
    assert post(env, 'tracks', file_index=-1).status_code == 400
    assert post(env, 'tracks', file_index='0').status_code == 400
    assert post(env, 'tracks', episode=10 ** 400).status_code != 500


@pytest.mark.parametrize('streams', [[None], [{'codec_type': 'subtitle', 'index': 2, 'tags': []}],
                                   [{'codec_type': 'subtitle', 'index': True}]])
def test_malformed_probe_metadata_is_tool_error(env, monkeypatch, streams):
    monkeypatch.setattr(study, '_probe', lambda path: streams)
    response = post(env, 'tracks')
    assert response.status_code == 502
    assert response.json['code'] == 'tool_failed'


def test_sidecar_modified_during_parse_is_not_cached(env, monkeypatch):
    path, track_id = sidecar(env)
    parse = study._parse
    def modified(*args):
        rows = parse(*args)
        path.write_text(SRT.replace('Hello', 'Changed'))
        return rows
    monkeypatch.setattr(study, '_parse', modified)
    response = post(env, 'segments', track_id=track_id)
    assert response.status_code == 409
    assert response.json['code'] == 'file_unavailable'
    monkeypatch.setattr(study, '_parse', parse)
    assert post(env, 'segments', track_id=track_id).json['segments'][0]['text'] == 'Changed\nworld'


@pytest.mark.parametrize('source,selector', [('embedded', 2), ('sidecar', 'Ep01.en.srt')])
def test_track_id_is_stable_after_module_restart(env, source, selector):
    track_id = study._id(env[1], source, selector)
    restarted = runpy.run_path(study.__file__)
    assert restarted['_id'](env[1], source, selector) == track_id
    assert len(track_id) == 64
    assert str(env[1]) not in track_id


def test_track_id_uses_resolved_path_and_distinguishes_tracks(env):
    video = env[1]
    alias = video.parent / 'alias'
    alias.mkdir()
    track_id = study._id(video, 'embedded', 2)
    assert study._id(alias / '..' / video.name, 'embedded', 2) == track_id
    assert study._id(video, 'embedded', 3) != track_id
    assert study._id(video, 'sidecar', 2) != track_id
    assert study._id(video.with_name('Ep02.mkv'), 'embedded', 2) != track_id


@pytest.mark.parametrize('route', ['tracks', 'segments'])
def test_global_auth_and_origin_guards_cover_study_endpoints(env, monkeypatch, route):
    from api import auth
    monkeypatch.setattr(auth, 'token_actual', lambda: 'synthetic-token')
    env[0].before_request(auth.guardia)
    env[0].before_request(auth.guardia_origen)
    with env[0].test_client() as client:
        url = '/api/language-study/' + route
        remote = client.post(url, json=env[2], environ_overrides={'REMOTE_ADDR': '192.0.2.1'})
        assert remote.status_code == 401
        foreign_origin = client.post(url, json=env[2], headers={'Origin': 'https://foreign.test'})
        assert foreign_origin.status_code == 403

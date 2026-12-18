"""Fixtures públicas sintéticas: no Nyaa, disco privado ni qBittorrent real."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from flask import Flask
from api import anime, anime_batch
import pytest

HASH = 'a' * 40
TOKEN = '11111111-1111-4111-8111-111111111111'
TAG = 'animanga-batch-' + TOKEN

class Reply:
    def __init__(self, payload=None, text='Ok.', status=200):
        self.payload, self.text, self.status_code = payload, text, status
    def json(self): return self.payload

def client():
    app = Flask(__name__)
    app.register_blueprint(anime.anime_bp, url_prefix='/api/anime')
    app.register_blueprint(anime_batch.anime_batch_bp, url_prefix='/api/anime/batch')
    return app.test_client()

@pytest.fixture
def library(monkeypatch):
    monkeypatch.setattr(anime_batch, '_cancelled_preparations', {}, raising=False)
    lib = {'42': {'title': 'Show', 'episodes': {}}}
    monkeypatch.setattr(anime, '_lib_read', lambda: lib)
    monkeypatch.setattr(anime, '_anime_save_dir', lambda title: '')
    monkeypatch.setattr(anime, '_lib_write', lambda value: None)
    return lib

@pytest.mark.parametrize('client_title', ['Show Complete', 'Show - 01', ''])
def test_mobile_route_uses_canonical_batch_not_spoofed_title(monkeypatch, library, client_title):
    monkeypatch.setattr(anime, '_episode_torrent_choices', lambda entry, episode: [{
        'info_hash': HASH, 'title': 'Show Complete', 'episode': 0,
        'magnet': 'magnet:canonical', 'torrent_url': 'https://nyaa.si/download/1.torrent',
    }])
    monkeypatch.setattr(anime, '_qbt_add_link', lambda *args: pytest.fail('batch bypass'))
    r = client().post('/api/anime/episode_download/42/1', json={
        'info_hash': HASH, 'magnet': 'magnet:canonical', 'torrent_title': client_title,
    })
    assert r.status_code == 409
    assert r.get_json()['batch_required'] is True
    assert library['42']['episodes'] == {}

def test_individual_uses_verified_link_and_still_downloads(monkeypatch, library):
    monkeypatch.setattr(anime, '_episode_torrent_choices', lambda entry, episode: [{
        'info_hash': HASH, 'title': 'Show - 01', 'episode': 1,
        'magnet': 'magnet:canonical', 'torrent_url': '',
    }])
    calls = []
    monkeypatch.setattr(anime, '_qbt_add_link', lambda link, folder: (calls.append(link) or True, 'Ok.'))
    r = client().post('/api/anime/episode_download/42/1', json={
        'info_hash': HASH, 'magnet': 'magnet:substituted', 'torrent_title': 'fake',
    })
    assert r.status_code == 200
    assert calls == ['magnet:canonical']
    assert library['42']['episodes']['1']['title'] == 'Show - 01'

def test_unknown_torrent_never_reaches_qbt(monkeypatch, library):
    monkeypatch.setattr(anime, '_episode_torrent_choices', lambda entry, episode: [])
    monkeypatch.setattr(anime, '_qbt_add_link', lambda *args: pytest.fail('unverified torrent'))
    assert client().post('/api/anime/episode_download/42/1', json={'magnet': 'unknown'}).status_code == 409

def test_owned_add_marks_its_preparation_and_stays_paused(monkeypatch, library):
    forms = []
    def q(method, path, **kwargs):
        if path == '/torrents/info': return Reply([])
        if path == '/torrents/add':
            forms.append(kwargs['data'])
            return Reply({'pending_count': 1, 'success_count': 0, 'failure_count': 0},
                         text='{"pending_count":1,"failure_count":0}')
        pytest.fail(path)
    monkeypatch.setattr(anime, '_q', q)
    r = client().post('/api/anime/batch/add', json={'anime_id': '42', 'info_hash': HASH,
        'torrent_url': 'https://nyaa.si/download/1.torrent', 'preparation_id': TOKEN})
    assert r.status_code == 202
    assert r.get_json()['owned'] is True
    assert r.get_json()['preparation_id'] == TOKEN
    assert forms == [{'urls': 'https://nyaa.si/download/1.torrent', 'stopped': 'true',
                      'paused': 'true', 'tags': TAG}]

def test_preexisting_torrent_is_never_tagged_or_deleted(monkeypatch, library):
    calls = []
    def q(method, path, **kwargs):
        calls.append(path)
        if path == '/torrents/info': return Reply([{'hash': HASH, 'state': 'pausedDL', 'tags': 'personal'}])
        if path == '/torrents/stop': return Reply()
        pytest.fail('Touched preexisting torrent: ' + path)
    monkeypatch.setattr(anime, '_q', q)
    body = {'anime_id': '42', 'info_hash': HASH, 'torrent_url': 'https://nyaa.si/download/1.torrent',
            'preparation_id': TOKEN}
    r = client().post('/api/anime/batch/add', json=body)
    assert r.get_json()['owned'] is False
    calls.clear()
    r = client().post('/api/anime/batch/cancel', json={'hash': HASH, 'preparation_id': TOKEN})
    assert r.status_code == 200
    assert calls == ['/torrents/info']

def test_cancel_metadata_then_late_owned_response_sets_priority_zero_without_deleting_data(monkeypatch, library):
    info = []
    calls = []
    def q(method, path, **kwargs):
        if path == '/torrents/info': return Reply(info)
        if path == '/torrents/files': return Reply([{'index': 4}, {'index': 8}])
        calls.append((path, kwargs['data']))
        if path in ('/torrents/stop', '/torrents/filePrio', '/torrents/delete'): return Reply()
        pytest.fail(path)
    monkeypatch.setattr(anime, '_q', q)
    body = {'hash': HASH, 'preparation_id': TOKEN}
    r = client().post('/api/anime/batch/cancel', json=body)
    assert r.status_code == 202 and r.get_json()['cleanup_pending']
    info.append({'hash': HASH, 'state': 'stoppedDL', 'tags': TAG})
    r = client().post('/api/anime/batch/cancel', json=body)
    assert r.status_code == 200 and not r.get_json()['cleanup_pending']
    assert calls == [('/torrents/stop', {'hashes': HASH}),
        ('/torrents/filePrio', {'hash': HASH, 'id': '4|8', 'priority': '0'}),
        ('/torrents/delete', {'hashes': HASH, 'deleteFiles': 'false'})]
    assert library['42']['episodes'] == {}

def test_cancel_refuses_torrent_already_attached_to_a_library_entry(monkeypatch, library):
    library['42']['episodes']['1'] = {'info_hash': HASH}
    monkeypatch.setattr(anime, '_q', lambda method, path, **kwargs:
        Reply([{'hash': HASH, 'tags': TAG}]) if path == '/torrents/info' else pytest.fail(path))
    assert client().post('/api/anime/batch/cancel', json={'hash': HASH, 'preparation_id': TOKEN}).status_code == 409

def test_owned_apply_releases_tag_before_start_and_old_cancel_preserves_it(monkeypatch, library):
    info = {'hash': HASH, 'state': 'stoppedDL', 'tags': TAG, 'name': 'Show'}
    files = [{'index': 4, 'name': 'S02E01.mkv', 'size': 10, 'progress': 0, 'priority': 1},
             {'index': 8, 'name': 'S01E01.mkv', 'size': 10, 'progress': 0, 'priority': 1}]
    calls = []
    def q(method, path, **kwargs):
        if path == '/torrents/info': return Reply([info])
        if path == '/torrents/files': return Reply(files)
        calls.append(path)
        if path == '/torrents/filePrio':
            for file in files:
                if str(file['index']) in kwargs['data']['id'].split('|'):
                    file['priority'] = int(kwargs['data']['priority'])
        elif path == '/torrents/removeTags': info['tags'] = ''
        elif path not in ('/torrents/stop', '/torrents/start'): pytest.fail(path)
        return Reply()
    monkeypatch.setattr(anime, '_q', q)
    monkeypatch.setattr(anime, '_borrar_thumbs', lambda *args: None)
    r = client().post('/api/anime/batch/apply', json={'hash': HASH, 'anime_id': '42',
        'preparation_id': TOKEN, 'selected_file_ids': [4],
        'matches': {'4': {'episode': 1, 'season': None, 'ep_type': 'episode'}}})
    assert r.status_code == 200
    assert calls.index('/torrents/removeTags') < calls.index('/torrents/start')
    calls.clear()
    assert client().post('/api/anime/batch/cancel', json={'hash': HASH, 'preparation_id': TOKEN}).status_code == 200
    assert calls == []

def test_second_preparation_cannot_adopt_an_owned_pending_torrent(monkeypatch, library):
    monkeypatch.setattr(anime, '_q', lambda method, path, **kwargs:
        Reply([{'hash': HASH, 'tags': TAG}]) if path == '/torrents/info' else pytest.fail(path))
    r = client().post('/api/anime/batch/add', json={'anime_id': '42', 'info_hash': HASH,
        'torrent_url': 'https://nyaa.si/download/1.torrent',
        'preparation_id': '22222222-2222-4222-8222-222222222222'})
    assert r.status_code == 409

def test_cancel_is_idempotent_after_success(monkeypatch, library):
    monkeypatch.setattr(anime_batch, '_cancelled_preparations', {(HASH, TOKEN): anime_batch.time.monotonic()})
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: pytest.fail('already cleaned'))
    r = client().post('/api/anime/batch/cancel', json={'hash': HASH, 'preparation_id': TOKEN})
    assert r.status_code == 200 and not r.get_json()['cleanup_pending']

@pytest.mark.parametrize('preparation', ['', '22222222-2222-4222-8222-222222222222'])
def test_other_preparation_cannot_apply_owned_batch(monkeypatch, library, preparation):
    monkeypatch.setattr(anime_batch, '_raw_files', lambda value: (
        {'hash': HASH, 'tags': TAG, 'state': 'stoppedDL'},
        [{'index': 4, 'name': 'S01E01.mkv', 'size': 10, 'progress': 0, 'priority': 1}]))
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: pytest.fail('must not mutate foreign preparation'))
    r = client().post('/api/anime/batch/apply', json={'hash': HASH, 'anime_id': '42',
        'preparation_id': preparation, 'selected_file_ids': [4],
        'matches': {'4': {'episode': 1, 'season': None, 'ep_type': 'episode'}}})
    assert r.status_code == 409

def test_desktop_add_cannot_adopt_owned_batch(monkeypatch, library):
    monkeypatch.setattr(anime, '_q', lambda method, path, **kwargs:
        Reply([{'hash': HASH, 'tags': TAG, 'state': 'stoppedDL'}])
        if path == '/torrents/info' else pytest.fail('must not stop foreign preparation'))
    r = client().post('/api/anime/batch/add', json={'anime_id': '42', 'info_hash': HASH,
        'torrent_url': 'https://nyaa.si/download/1.torrent'})
    assert r.status_code == 409

def test_mobile_does_not_pause_active_preexisting_torrent(monkeypatch, library):
    monkeypatch.setattr(anime, '_q', lambda method, path, **kwargs:
        Reply([{'hash': HASH, 'tags': 'personal', 'state': 'downloading'}])
        if path == '/torrents/info' else pytest.fail('must not touch active preexisting torrent'))
    r = client().post('/api/anime/batch/add', json={'anime_id': '42', 'info_hash': HASH,
        'torrent_url': 'https://nyaa.si/download/1.torrent', 'preparation_id': TOKEN})
    assert r.status_code == 409

def test_capability_probe_is_read_only(monkeypatch):
    monkeypatch.setattr(anime, '_q', lambda *args, **kwargs: pytest.fail('probe must not touch torrents'))
    assert client().get('/api/anime/batch/capabilities').get_json() == {'selector_version': 1}

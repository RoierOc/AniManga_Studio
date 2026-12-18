from flask import Flask
import time
from api import history_store


def client(tmp_path, monkeypatch):
    from api.history_calendar import calendar_bp
    monkeypatch.setattr(history_store, 'manga_dir', lambda: tmp_path)
    app = Flask(__name__)
    app.register_blueprint(calendar_bp, url_prefix='/api/history')
    return app.test_client()


def test_month_boundaries_and_original_reading_reference(tmp_path, monkeypatch):
    c = client(tmp_path, monkeypatch)
    history_store.append('watch', {'anime_id': 'a', 'episode': 2, 'watched_at': 100})
    history_store.append('reading', {'title': 'M', 'chapter': '3.5', 'kind': 'source',
                                   'chapter_ref': 'ref', 'read_at': 101})
    history_store.append('watch', {'anime_id': 'b', 'episode': 1, 'watched_at': 200})
    entries = c.get('/api/history/calendar?start=100&end=200').get_json()
    assert [e['type'] for e in entries] == ['manga', 'anime']
    assert entries[0]['record']['chapter_ref'] == 'ref'
    assert entries[1]['at'] == 100


def test_novel_reads_are_explicit_validated_and_deduplicated(tmp_path, monkeypatch):
    c = client(tmp_path, monkeypatch)
    now = int(time.time())
    assert c.get(f'/api/history/calendar?start={now-86400}&end={now+86400}').get_json() == []
    assert c.post('/api/history/novel', json={'title': 'N'}).status_code == 400
    entry = {'id': 'novel:p:n', 'title': 'N', 'pluginId': 'p', 'path': 'n',
             'chapterIndex': 0, 'chapterName': 'Inicio'}
    assert c.post('/api/history/novel', json=entry).status_code == 200
    assert c.post('/api/history/novel', json=entry).status_code == 200
    records = history_store.read_all('novel')
    assert len(records) == 1 and records[0]['chapterIndex'] == 0
    assert c.get('/api/history/calendar?start=200&end=100').status_code == 400
    assert c.get('/api/history/calendar?start=nan&end=200').status_code == 400
    assert c.get('/api/history/calendar?start=1&end=2000000000').status_code == 400


def test_corrupted_history_is_an_error_not_empty(tmp_path, monkeypatch):
    c = client(tmp_path, monkeypatch)
    (tmp_path / 'watch_history.json').write_text('{invalid')
    assert c.get('/api/history/calendar?start=100&end=200').status_code == 500


def test_archive_read_is_bounded_and_failed_novel_write_is_visible(tmp_path, monkeypatch):
    c = client(tmp_path, monkeypatch)
    archive = tmp_path / 'watch_history_archive'
    archive.mkdir()
    (archive / '1970-01.json').write_text('[{"anime_id":"a","episode":1,"watched_at":86501}]')
    (archive / '2026-10.json').write_text('{corrupted but outside interval}')
    entries = c.get('/api/history/calendar?start=86500&end=86600').get_json()
    assert len(entries) == 1 and entries[0]['at'] == 86501
    def fail(*args, **kwargs):
        raise OSError('Disk full')
    monkeypatch.setattr(history_store, 'write_json_atomic', fail)
    response = c.post('/api/history/novel', json={
        'id': 'n', 'title': 'N', 'pluginId': 'p', 'path': 'n', 'chapterIndex': 0,
    })
    assert response.status_code == 500

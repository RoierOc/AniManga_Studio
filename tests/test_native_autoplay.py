from flask import Flask

from api import anime, runtime


def test_native_finish_does_not_trigger_external_autoplay(monkeypatch):
    events = []
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {}})
    monkeypatch.setattr(anime, '_lib_write', lambda lib: None)
    monkeypatch.setattr(anime, '_history_append', lambda *args: None)
    monkeypatch.setattr(runtime, 'push_sse_event', lambda name, **data: events.append((name, data)))
    with Flask(__name__).test_request_context('/', method='POST', json={
        'anime_id': '42', 'episode': 3, 'position': 1400, 'duration': 1400, 'ended': True
    }):
        assert anime.anime_native_progress().get_json()['ok']
    assert len(events) == 1
    name, data = events[0]
    assert name == 'watched' and data['watched'] and data['ep_str'] == '3'
    assert not data.get('from_mpv')

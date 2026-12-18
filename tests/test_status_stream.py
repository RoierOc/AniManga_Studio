import pytest
from flask import Flask

import api.status as status


def test_stream_expone_error_de_snapshot_en_vez_de_latido_vacio(monkeypatch):
    def fail_snapshot():
        raise RuntimeError('fallo de snapshot')

    monkeypatch.setattr(status, '_all_status', fail_snapshot)
    app = Flask(__name__)
    app.register_blueprint(status.status_bp, url_prefix='/api/status')
    response = app.test_client().get('/api/status/stream', buffered=False)
    try:
        assert next(response.response) == b'data: {"_error":true}\n\n'
    finally:
        response.close()


@pytest.mark.parametrize('tasks', [{}, {'a': {'status': 'complete'}}])
def test_idle_stream_skips_snapshots_but_delivers_events(monkeypatch, tasks):
    from types import SimpleNamespace
    from api import runtime

    clock = [0.]
    calls = []
    monkeypatch.setattr(status, 'time', SimpleNamespace(
        monotonic=lambda: clock[0], sleep=lambda delta: clock.__setitem__(0, clock[0] + delta)))
    monkeypatch.setattr(status, '_all_status', lambda: calls.append(clock[0]) or {'downloads': tasks})
    monkeypatch.setattr(runtime, 'get_current_seq', lambda: 0)
    monkeypatch.setattr(runtime, 'get_sse_events_since',
                        lambda seq: [{'seq': 1}] if seq == 0 and clock[0] >= 2.5 else [])
    app = Flask(__name__)
    app.register_blueprint(status.status_bp, url_prefix='/api/status')
    response = app.test_client().get('/api/status/stream', buffered=False)
    try:
        assert b'downloads' in next(response.response)
        assert b'events' in next(response.response)
        assert calls == [0., 2., 2.5]
        assert b'"hb":1' in next(response.response)
    finally:
        response.close()


def test_finished_history_does_not_slow_active_or_unknown_work():
    history = {'anime_moves': {'a': {'state': 'done'}},
               'subtitles': {'b': {'status': 'done'}},
               'upscale': {'c': {'status': 'error'}, 'e': {'status': 'interrupted'}}}
    assert 'e' in status._prune_finished(history['upscale'])
    assert not status._has_active_tasks(history)
    for task in ({'status': 'running'}, {'status': 'new-state'}, {}):
        assert status._has_active_tasks(dict(history, downloads={'d': task}))


def test_stream_retries_event_after_failed_snapshot_serialization(monkeypatch):
    from api import runtime
    from types import SimpleNamespace

    events = [{'seq': 1}]
    snapshots = iter([{'downloads': {'d': object()}}, {'downloads': {}}])
    monkeypatch.setattr(status, 'time', SimpleNamespace(monotonic=lambda: 0, sleep=lambda _: None))
    monkeypatch.setattr(status, '_all_status', lambda: next(snapshots))
    monkeypatch.setattr(runtime, 'get_sse_events_since', lambda seq: events[seq:])
    app = Flask(__name__)
    app.register_blueprint(status.status_bp, url_prefix='/api/status')
    with app.test_client().get('/api/status/stream?since=0', buffered=False) as response:
        assert b'_error' in next(response.response)
        assert b'events' in next(response.response)

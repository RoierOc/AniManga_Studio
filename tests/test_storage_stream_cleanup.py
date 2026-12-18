import threading
from types import SimpleNamespace
from flask import Flask
from api import storage


def test_stream_cleanup_preserves_active_session(monkeypatch,tmp_path):
    import sys
    active=tmp_path/'active';active.mkdir();(active/'seg').write_bytes(b'keep')
    stale=tmp_path/'stale';stale.mkdir();(stale/'seg').write_bytes(b'drop')
    import api
    stream=SimpleNamespace(_lock=threading.Lock(),_current={'sess':active})
    monkeypatch.setattr(api,'stream',stream,raising=False)
    monkeypatch.setitem(sys.modules,'api.stream',stream)
    monkeypatch.setattr(storage,'_stream_cache_root',lambda:tmp_path)
    app=Flask(__name__);app.register_blueprint(storage.storage_bp)
    result=app.test_client().post('/purge',json={'target':'stream_cache'})
    assert result.json['freed']==4 and (active/'seg').read_bytes()==b'keep' and not stale.exists()

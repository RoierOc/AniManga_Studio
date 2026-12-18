from flask import Flask
from api import subtitle_batch as B


def test_retries_only_failed_items_and_refuses_missing_runtime_inputs(monkeypatch):
    batch={'title':'Test','policy':'solo_buscar','engine':'cohere','target_lang':'spa','force':False,'translation':{},'status':'done',
           '_translation_settings':{'provider':'cohere'},'_items':[{'episode':1},{'episode':2}],
           'items':[{'episode':1,'status':'done'},{'episode':2,'status':'error'}]}
    monkeypatch.setattr(B,'_batches',{'old':batch});monkeypatch.setattr(B,'_save_batches',lambda:None)
    calls=[]
    class Thread:
        def __init__(self,target,args,**kwargs):calls.append(args)
        def start(self):pass
    monkeypatch.setattr(B.threading,'Thread',Thread)
    app=Flask(__name__);app.register_blueprint(B.subbatch_bp);c=app.test_client()
    result=c.post('/old/retry',json={});assert result.status_code==200
    new=B._batches[result.json['batch_id']]
    assert new['_items']==[{'episode':2}] and new['total']==1
    new['status']='done';batch['_items']=[]
    assert c.post('/old/retry',json={}).status_code==409


def test_restart_preserves_retry_inputs_without_persisting_provider_credentials(monkeypatch, tmp_path):
    import json
    from api import translation_settings as settings
    path = tmp_path / 'jobs.json'
    monkeypatch.setattr(B, '_state_path', lambda: str(path))
    monkeypatch.setattr(B, '_batches', {'job': {'batch_id': 'job', 'status': 'done',
        '_items': [{'anime_id': '42', 'episode': 1}, {'anime_id': '42', 'episode': 2}],
        '_translation_settings': {'provider': 'cohere', 'prompt': 'saved', 'cohere_key': 'DO_NOT_STORE', 'ollama_url': 'PRIVATE'},
        'items': [{'episode': 1, 'status': 'done'}, {'episode': 2, 'status': 'error'}]}})
    B._save_batches()
    assert 'DO_NOT_STORE' not in path.read_text() and 'PRIVATE' not in path.read_text()
    monkeypatch.setattr(settings, 'snapshot', lambda: {'provider': 'codex', 'prompt': 'new', 'cohere_key': 'current'})
    B._batches.clear(); B.load_batches()
    restored = B._batches['job']
    assert B._batch_public(restored)['can_retry']
    assert restored['_translation_settings'] == {'provider': 'cohere', 'prompt': 'saved', 'cohere_key': 'current'}
    assert all(not k.startswith('_') for k in B._batch_public(restored))
    assert [i['episode'] for i in restored['_items']] == [1, 2]

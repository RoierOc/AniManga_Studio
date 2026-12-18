import pytest
from api import subtitle_translation as T


def test_completed_blocks_survive_failure_and_new_checkpoint_instance(tmp_path, monkeypatch):
    from api import subtitle_checkpoint as C
    monkeypatch.setattr(C, 'ROOT', tmp_path)
    settings = {'provider': 'ollama', 'prompt': 'custom', 'glossary': 'work', 'ollama_model': 'test'}
    texts = ['This is a test.'] * 40
    def request(payload):
        rows = payload['translate']
        if rows[0]['id'] == 21:
            raise RuntimeError('offline')
        return {'translations': [{'id': r['id'], 'text': 'Esto es una prueba.'} for r in rows]}
    def checkpoint(): return C.Checkpoint(texts, None, None, settings, 'eng')
    with pytest.raises(RuntimeError):
        T.translate(texts, settings=settings, checkpoint=checkpoint(), request_batch=request)
    called = []
    def resume(payload):
        called.extend(r['id'] for r in payload['translate'])
        return {'translations': [{'id': r['id'], 'text': 'Esto es una prueba.'} for r in payload['translate']]}
    assert len(T.translate(texts, settings=settings, checkpoint=checkpoint(), request_batch=resume)) == 40
    assert called == list(range(21, 41))
    assert C.Checkpoint(texts, None, None, dict(settings, prompt='different'), 'eng').path != checkpoint().path


def test_only_unchanged_lines_are_repaired_then_reported_not_fatal():
    warnings = []; calls = []
    def request(payload):
        rows = payload['translate']; calls.append([r['id'] for r in rows])
        return {'translations': [{'id': r['id'], 'text': r['text'] if r['id'] in (1, 2, 3, 4) else 'Esto está traducido.'} for r in rows]}
    texts = ['This is actual English dialogue.'] * 50
    result = T.translate(texts, settings={'provider':'codex'}, request_batch=request, warning=warnings.extend)
    assert calls == [list(range(1, 51)), [1, 2, 3, 4]]
    assert warnings == [1, 2, 3, 4]
    assert result[:4] == texts[:4]
    assert result[4:] == ['Esto está traducido.'] * 46


def test_targeted_repair_can_finish_all_lines_without_warning():
    warnings = []
    def request(payload):
        repaired = payload.get('repair_reason') == 'unchanged_dialogue'
        return {'translations': [{'id': r['id'], 'text': 'Todo está traducido.' if repaired or r['id'] > 2 else r['text']} for r in payload['translate']]}
    result = T.translate(['This is actual English dialogue.'] * 50, settings={'provider':'codex'}, request_batch=request, warning=warnings.extend)
    assert result == ['Todo está traducido.'] * 50
    assert warnings == []


def test_invalid_repair_keeps_safe_original_line_and_warns():
    warnings = []
    def request(payload):
        return {'translations': [{'id':r['id'], 'text':'broken' if payload.get('repair_reason') else (r['text'] if r['id'] == 1 else 'Esto está traducido.')} for r in payload['translate']]}
    source = [r'This is\Nactual English dialogue.'] + ['This is actual English dialogue.'] * 49
    result = T.translate(source, settings={'provider':'codex'}, request_batch=request, warning=warnings.extend)
    assert result[0] == source[0]
    assert warnings == [1]


def test_checkpoint_has_no_credentials_and_corrupt_file_is_not_reused(tmp_path, monkeypatch):
    from api import subtitle_checkpoint as C
    monkeypatch.setattr(C, 'ROOT', tmp_path)
    settings = {'provider':'codex', 'cohere_key':'PRIVATE', 'prompt':'prompt'}
    cp = C.Checkpoint(['Hello'], None, None, settings, 'eng')
    part = [{'id':1, 'text':'Hello'}]
    cp.save(part, {1:'Hola'})
    assert 'PRIVATE' not in cp.path.read_text()
    assert C.Checkpoint(['Hello'], None, None, dict(settings, cohere_key='NEW'), 'eng').path == cp.path
    cp.path.write_text('{broken')
    assert cp.get(part) is None


def test_parallel_checkpoint_writes_do_not_lose_blocks(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from api import subtitle_checkpoint as C
    monkeypatch.setattr(C, 'ROOT', tmp_path)
    cp = C.Checkpoint(['Hello'] * 6, None, None, {}, 'eng')
    def save(i): cp.save([{'id':i}], {i:'Hola'})
    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(save, range(1,7)))
    assert all(cp.get([{'id':i}]) == {i:'Hola'} for i in range(1,7))


@pytest.mark.parametrize('error', [ValueError('invalid IDs'), TimeoutError('timeout')])
def test_failed_optional_repair_keeps_validated_translation(error):
    warnings = []
    def request(payload):
        if payload.get('repair_reason'):
            raise error
        return {'translations': [{'id':r['id'], 'text':r['text'] if r['id'] == 1 else 'Texto traducido.'} for r in payload['translate']]}
    result = T.translate(['This is actual English dialogue.'] * 50, settings={'provider':'codex'}, request_batch=request, warning=warnings.extend)
    assert warnings == [1]
    assert result[1:] == ['Texto traducido.'] * 49

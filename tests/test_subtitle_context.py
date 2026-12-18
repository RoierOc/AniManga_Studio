"""Compact, verified cast context; no live API or model calls."""
from concurrent.futures import ThreadPoolExecutor
import json
import threading

import pytest
from api import subtitle_context as C


def edge(ident, role, full, gender=None, aliases=()):
    return {'role': role, 'node': {'id': ident, 'gender': gender,
            'name': {'full': full, 'alternative': list(aliases)}}}


@pytest.fixture
def system(monkeypatch):
    from api import anime
    cache, calls = {}, []
    monkeypatch.setattr(C, 'cache_get', lambda namespace, key, ttl: cache.get((namespace, key)))
    monkeypatch.setattr(C, 'cache_set', lambda namespace, key, value, **kwargs: cache.update({(namespace, key): value}))
    monkeypatch.setattr(anime, '_lib_read', lambda: {'work': {'al_id': 42}})
    media = {'id': 42, 'title': {'english': 'Verified work'},
             'main': {'edges': [edge(1, 'MAIN', 'Akari Tanaka', 'Female', ['Aka'])]},
             'supporting': {'edges': [edge(2, 'SUPPORTING', 'Ren Sato', None, ['Ren']),
                                       edge(3, 'SUPPORTING', 'Unmentioned Person', 'Male'),
                                       edge(4, 'BACKGROUND', 'Ren Background', 'Male')]}}
    class Response:
        def raise_for_status(self): pass
        def json(self): return {'data': {'Media': media}}
    def post(*args, **kwargs):
        calls.append(kwargs)
        return Response()
    monkeypatch.setattr(C.http, 'post', post)
    return media, calls, cache


def test_compact_cast_selects_main_and_referenced_support_only_and_reuses_cache(system):
    _, calls, _ = system
    first = C.translation_context('work', ['Ren, are you ready?'])
    data = json.loads(first.split('\n', 1)[1])
    assert data['title'] == 'Verified work'
    assert [c['name'] for c in data['characters']] == ['Akari Tanaka', 'Ren Sato']
    assert data['characters'][0]['gender'] == 'Female'
    assert 'gender' not in data['characters'][1]
    assert len(first) <= C.MAX_CONTEXT_CHARS
    second = C.translation_context('work', ['No names here.'])
    assert 'Ren Sato' not in second and 'Akari Tanaka' in second
    assert len(calls) == 1
    assert calls[0]['retries'] == 1
    assert 'description' not in calls[0]['json']['query']
    assert 'alternativeSpoiler' not in calls[0]['json']['query']


def test_api_failure_is_optional_and_has_a_separate_short_cooldown(system, monkeypatch):
    _, calls, cache = system
    def failed(*args, **kwargs):
        calls.append({})
        raise RuntimeError('unavailable')
    monkeypatch.setattr(C.http, 'post', failed)
    assert C.translation_context('work', ['Ren']) == ''
    assert C.translation_context('work', ['Ren']) == ''
    assert len(calls) == 1
    assert cache[(C.FAILURE_CACHE, '42')] is True
    assert (C.PROFILE_CACHE, '42') not in cache


def test_missing_verified_id_does_not_guess_from_library_key(system, monkeypatch):
    from api import anime
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': {'title': 'Ambiguous title'}})
    assert C.translation_context('42', ['Ren']) == ''
    assert not system[1]


def test_context_budget_and_aliases_do_not_expand_with_entire_cast(system):
    media, _, _ = system
    media['main']['edges'] = [edge(i, 'MAIN', f'Character {i}', 'Female', [f'Alias {i}'] * 10) for i in range(70)]
    text = C.translation_context('work', ['Alias 3'])
    assert len(text) <= C.MAX_CONTEXT_CHARS
    chars = json.loads(text.split('\n', 1)[1])['characters']
    assert chars and all(c['role'] == 'MAIN' for c in chars)
    assert all(len(c.get('aliases', [])) <= 3 for c in chars)


def test_concurrent_episodes_share_one_pending_query(system, monkeypatch):
    original = C.http.post
    started, release = threading.Event(), threading.Event()
    def delayed(*args, **kwargs):
        started.set()
        assert release.wait(2)
        return original(*args, **kwargs)
    monkeypatch.setattr(C.http, 'post', delayed)
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(C.translation_context, 'work', ['Ren']) for _ in range(4)]
        assert started.wait(1)
        release.set()
        assert all(f.result() for f in futures)
    assert len(system[1]) == 1


def test_valid_empty_cast_is_cached_as_success_and_not_provider_failure(system):
    media, calls, cache = system
    media['main']['edges'] = media['supporting']['edges'] = []
    assert C.translation_context('work', []) == ''
    assert C.translation_context('work', []) == ''
    assert len(calls) == 1
    assert (C.PROFILE_CACHE, '42') in cache and (C.FAILURE_CACHE, '42') not in cache


def test_metadata_problem_cannot_abort_translation_context(system, monkeypatch):
    from api import anime
    monkeypatch.setattr(anime, '_lib_read', lambda: (_ for _ in ()).throw(ValueError('metadata')))
    assert C.translation_context('work', ['Hello']) == ''


def test_worker_adds_one_shared_context_without_mutating_captured_settings(monkeypatch, tmp_path):
    from api import subtitle as S, subtitle_translation as T, translation_providers as P, subtitle_review as R, anime_file_usage as U
    source = tmp_path / 'source.srt'
    source.write_text('1\n00:00:00,000 --> 00:00:01,000\nHello.\n')
    captured, contexts = [], []
    monkeypatch.setitem(S._tasks, 'context-test', {'anime_id': 'work', 'title': 'Work'})
    monkeypatch.setattr(P, 'ensure_ready', lambda _: None)
    monkeypatch.setattr(U, 'acquire_usage', lambda *a: None)
    monkeypatch.setattr(S, '_extract_sub', lambda *a: str(source))
    def context(ident, texts):
        contexts.append((ident, list(texts)))
        return 'VERIFIED_CAST'
    monkeypatch.setattr(C, 'translation_context', context)
    def translate(texts, **kwargs):
        captured.append(kwargs['settings']['glossary'])
        assert kwargs['checkpoint'] is not None
        kwargs['warning']([1])
        return ['Hola.']
    monkeypatch.setattr(T, 'translate', translate)
    monkeypatch.setattr(R, 'preserve', lambda *a: False)
    monkeypatch.setattr(R, 'mark_published', lambda *a: None)
    monkeypatch.setattr(S, '_inject_sub', lambda *a: '/fixture.mkv')
    settings = {'provider': 'codex', 'codex_model': 'fixture', 'glossary': 'USER_GLOSSARY'}
    S._do_translate('context-test', '/fixture.mkv', 0, 'subrip', 1, translation_settings=settings)
    assert S._tasks['context-test']['status'] == 'done'
    assert S._tasks['context-test']['untranslated_lines'] == [1]
    assert '1 líneas conservadas' in S._tasks['context-test']['message']
    assert contexts == [('work', ['Hello.'])]
    assert captured == ['USER_GLOSSARY\nObra: Work\nVERIFIED_CAST']
    assert settings['glossary'] == 'USER_GLOSSARY'


def test_every_parallel_block_receives_the_same_frozen_context(monkeypatch):
    from api import subtitle_translation as T, translation_providers as P
    prompts = []
    def codex(payload, settings, prompt, cancelled):
        prompts.append(prompt)
        return {'translations': [{'id': r['id'], 'text': 'Hola.'} for r in payload['translate']]}
    monkeypatch.setattr(P, '_codex', codex)
    settings = {'provider': 'codex', 'prompt': 'CUSTOM_PROMPT', 'glossary': 'USER_GLOSSARY\nVERIFIED_CAST'}
    result = T.translate(['Hello.'] * 55, settings=settings)
    assert result == ['Hola.'] * 55 and len(prompts) == 2
    assert prompts[0] == prompts[1]
    assert all(p.count('VERIFIED_CAST') == 1 and 'USER_GLOSSARY' in p for p in prompts)

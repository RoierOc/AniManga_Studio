import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

from api import subtitle_translation as T


def test_format_roundtrip_and_trailing_break_rejected():
    text = r'{\an8}Euph,{\i1} at B{\i0},\N missing A.'
    encoded, restore = T.protect(text)
    assert restore(encoded) == text
    with pytest.raises(ValueError):
        restore(encoded.replace('<x2/>', '') + '<x2/>')


def test_only_invalid_line_is_retried_and_results_keep_ids():
    calls = []
    def request(payload):
        calls.append([x['id'] for x in payload['translate']])
        return {'translations': [dict(id=x['id'], text=('Hola' if len(calls) == 1 and x['id'] == 1 else x['text'].replace('Hello', 'Hola'))) for x in payload['translate']]}
    out = T.translate([r'Hello\Nworld', 'Hello'], settings={'provider': 'codex', 'prompt': '', 'glossary': ''}, request_batch=request)
    assert out == [r'Hola\Nworld', 'Hola']
    assert calls == [[1, 2], [1]]


def test_repeated_nonoverlapping_dialogue_is_not_deduplicated():
    seen = []
    def request(payload):
        seen.extend(x['id'] for x in payload['translate'])
        return {'translations': [dict(id=x['id'], text='Sí' if x['id'] == 1 else 'Ya') for x in payload['translate']]}
    assert T.translate(['Yeah.', 'Yeah.'], settings={'provider': 'codex', 'prompt': '', 'glossary': ''}, request_batch=request) == ['Sí', 'Ya']
    assert seen == [1, 2]


def test_cancel_stops_before_provider_and_no_output_is_published():
    with pytest.raises(T.TranslationCancelled):
        T.translate(['Hello'], settings={'provider': 'codex', 'prompt': '', 'glossary': ''}, cancelled=lambda: True, request_batch=lambda _: pytest.fail('provider called'))


def test_invalid_ids_fail_instead_of_using_originals():
    with pytest.raises(ValueError):
        T.translate(['Hello'], settings={'provider': 'codex', 'prompt': '', 'glossary': ''}, request_batch=lambda _: {'translations': [{'id': 99, 'text': 'Hola'}]})


def test_frozen_prompt_and_context_reach_every_batch():
    payloads = []
    def request(payload):
        payloads.append(payload)
        return {'translations': [dict(id=x['id'], text='Hola') for x in payload['translate']]}
    T.translate(['Hello'] * 55, settings={'provider': 'codex', 'prompt': 'custom', 'glossary': 'school'}, request_batch=request)
    assert len(payloads) == 2
    assert payloads[0]['context_only'] and payloads[1]['context_only']


def test_drawing_is_never_sent_to_model():
    drawing = r'{\p1}m 0 0 l 1 1{\p0}'
    def request(payload):
        assert len(payload['translate']) == 1
        return {'translations': [{'id': 2, 'text': 'Hola'}]}
    assert T.translate([drawing, 'Hello'], settings={'provider': 'codex', 'prompt': '', 'glossary': ''}, request_batch=request) == [drawing, 'Hola']


def test_inline_styles_and_all_breaks_are_strict():
    source = r'{\pos(1,2)}One {\i1}two{\i0}\Nthree'
    encoded, restore = T.protect(source)
    assert restore(encoded.replace('One', 'Uno').replace('two', 'dos').replace('three', 'tres')) == r'{\pos(1,2)}Uno {\i1}dos{\i0}\Ntres'
    with pytest.raises(ValueError):
        restore(encoded.replace('<x0/>', ''))


def test_overlapping_animation_keeps_its_own_tags():
    texts = [r'{\pos(1,2)}Hello', r'{\pos(3,4)}Hello']
    def request(payload):
        assert len(payload['translate']) == 1
        return {'translations': [{'id': 1, 'text': 'Hola'}]}
    assert T.translate(texts, settings={'provider': 'codex', 'prompt': '', 'glossary': ''}, timings=[(1, 2), (1.5, 2.5)], request_batch=request) == [r'{\pos(1,2)}Hola', r'{\pos(3,4)}Hola']


def test_queue_starts_next_block_before_slowest_finishes():
    slow_started = threading.Event(); release = threading.Event(); seventh_started = threading.Event()
    def request(payload):
        first = payload['translate'][0]['id']
        if first == 1:
            slow_started.set()
            assert release.wait(3)
        if first == 301:
            seventh_started.set()
        return {'translations': [dict(id=x['id'], text='Hola') for x in payload['translate']]}
    with ThreadPoolExecutor(max_workers=1) as pool:
        job = pool.submit(T.translate, ['Hello'] * 350, settings={'provider': 'codex', 'prompt': '', 'glossary': ''}, request_batch=request)
        try:
            assert slow_started.wait(2) and seventh_started.wait(2)
        finally:
            release.set()
        assert len(job.result(timeout=3)) == 350


def test_codex_limit_is_shared_across_jobs(monkeypatch):
    from api import translation_providers as P
    # The same six permits are used by every job, not a separate pool per episode.
    acquired = [P.CODEX_SLOTS.acquire(blocking=False) for _ in range(7)]
    try:
        assert acquired == [True] * 6 + [False]
    finally:
        for value in acquired:
            if value: P.CODEX_SLOTS.release()


def test_provider_errors_never_fallback(monkeypatch):
    from api import translation_providers as P
    monkeypatch.setattr(P, '_codex', lambda *a: (_ for _ in ()).throw(RuntimeError('quota')))
    monkeypatch.setattr(P, '_http', lambda *a: pytest.fail('fallback called'))
    with pytest.raises(RuntimeError, match='quota'):
        P.request_batch({'source_language': 'eng'}, {'provider': 'codex', 'prompt': '', 'glossary': ''}, lambda: False)


def test_context_uses_filtered_dialogue_not_vector_coordinates():
    drawing = r'{\p1}m 0 0 l 1 1{\p0}'
    def request(payload):
        assert all('m 0 0' not in x['text'] for x in payload['context_only'])
        return {'translations': [dict(id=x['id'], text='Hola') for x in payload['translate']]}
    T.translate(['Hello'] * 50 + [drawing, 'Hello'], settings={'provider': 'codex', 'prompt': '', 'glossary': ''}, request_batch=request)


def test_alignment_guard_retries_before_accepting_shift(monkeypatch):
    from api import sub_align
    findings = iter([1, 0])
    monkeypatch.setattr(sub_align, 'hay_corrimiento', lambda *a: next(findings))
    calls = []
    def request(payload):
        calls.append(1)
        return {'translations': [dict(id=x['id'], text='Hola') for x in payload['translate']]}
    assert T.translate(['Hello'], settings={'provider': 'codex', 'prompt': '', 'glossary': ''}, request_batch=request) == ['Hola']
    assert len(calls) == 2


def test_invented_ass_or_html_is_rejected():
    encoded, restore = T.protect('Hello')
    for malicious in (r'{\p1}Hola', '<i>Hola</i>', r'Hola\h'):
        with pytest.raises(ValueError): restore(malicious)


@pytest.mark.parametrize('style', ['OP Romaji', 'ED Kanji', 'OP - Kana', 'Ending Romanji'])
def test_japanese_karaoke_layers_are_preserved(style):
    original = r'{\k20}to{\k20}na{\k20}eteku'
    def request(payload):
        assert [x['id'] for x in payload['translate']] == [2, 3]
        return {'translations': [{'id': 2, 'text': 'Canta en voz alta.'}, {'id': 3, 'text': 'Hola.'}]}
    out = T.translate([original, 'Sing out loud.', 'Hello.'], styles=[style, 'OP English', 'Default'],
                      settings={'provider': 'codex'}, request_batch=request)
    assert out == [original, 'Canta en voz alta.', 'Hola.']


def test_japanese_dialogue_is_not_excluded_without_karaoke_style():
    def request(payload):
        assert payload['translate'][0]['text'] == 'こんにちは'
        return {'translations': [{'id': 1, 'text': 'Hola.'}]}
    assert T.translate(['こんにちは'], styles=['Default'], src_lang='jpn',
                       settings={'provider': 'codex'}, request_batch=request) == ['Hola.']


def test_quality_failure_retries_smaller_blocks_with_the_same_ids(monkeypatch):
    from api import sub_align
    monkeypatch.setattr(sub_align, 'hay_corrimiento', lambda originals, translated: int('Desplazada' in translated))
    calls = []
    def request(payload):
        ids = [r['id'] for r in payload['translate']]
        calls.append(ids)
        return {'translations': [{'id': i, 'text': 'Desplazada' if len(ids) == 50 else 'Hola'} for i in ids]}
    result = T.translate(['Hello'] * 50, settings={'provider': 'codex'}, request_batch=request)
    assert result == ['Hola'] * 50
    assert [len(c) for c in calls] == [50, 50, 25, 25]
    assert calls[2] + calls[3] == list(range(1, 51))


def test_smaller_block_recovery_keeps_alignment_validation_and_is_bounded(monkeypatch):
    from api import sub_align
    monkeypatch.setattr(sub_align, 'hay_corrimiento', lambda *args: 1)
    calls = []
    def request(payload):
        calls.append(len(payload['translate']))
        return {'translations': [{'id': r['id'], 'text': 'Hola'} for r in payload['translate']]}
    with pytest.raises(ValueError, match='alineación'):
        T.translate(['Hello'] * 50, settings={'provider': 'codex'}, request_batch=request)
    assert calls == [50, 50, 25, 25]


def test_recovery_must_also_pass_the_original_full_block_quality_gate(monkeypatch):
    from api import sub_align
    monkeypatch.setattr(sub_align, 'hay_corrimiento', lambda *args: 0)
    unchanged = {1, 2, 3, 26, 27, 28}
    def request(payload):
        return {'translations': [{'id': r['id'], 'text': r['text'] if r['id'] in unchanged else 'Esta frase está traducida.'} for r in payload['translate']]}
    with pytest.raises(ValueError, match='diálogo sigue sin traducir'):
        T.translate(['This is untranslated dialogue.'] * 50, settings={'provider': 'codex'}, request_batch=request)


def test_ass_name_cards_can_stay_unchanged_without_blocking_translated_dialogue():
    name = r'{\pos(200, 300)\t(0, 500, \alpha&HFF&)}Akari Tanaka'
    originals = ['This is actual English dialogue.' if i % 2 else name for i in range(25)]
    def request(payload):
        return {'translations': [{'id': r['id'], 'text': 'Este diálogo sí está traducido.' if 'actual English' in r['text'] else r['text']} for r in payload['translate']]}
    result = T.translate(originals, settings={'provider': 'codex'}, request_batch=request)
    assert all(result[i] == name for i in range(0, 25, 2))
    assert all(result[i] == 'Este diálogo sí está traducido.' for i in range(1, 25, 2))


def test_adjacent_animation_frames_share_translation_but_keep_format():
    texts = [rf'{{\pos({i},2)}}Go Go Hot Pot' for i in range(25)]
    calls = []
    def request(payload):
        calls.extend(payload['translate'])
        return {'translations': [dict(id=x['id'], text=x['text']) for x in payload['translate']]}
    result = T.translate(texts, styles=['CrappySigns'] * 25,
                         timings=[(i * .04, (i + 1) * .04) for i in range(25)],
                         settings={'provider': 'codex'}, request_batch=request)
    assert result == texts
    assert len(calls) == 2


def test_clipped_repeated_glyph_texture_is_preserved_without_model():
    texture = r'{\fnPattern Font\clip(m 1 2 l 3 4)}HHHHHHHHHHHH\NHHHHHHHHHHHH\NHHHHHHHHHHHH\NHHHHHHHHHHHH'
    def request(payload):
        assert [x['id'] for x in payload['translate']] == [2]
        return {'translations': [{'id': 2, 'text': 'Hola'}]}
    assert T.translate([texture, 'Hello'], settings={'provider': 'codex'}, request_batch=request) == [texture, 'Hola']


def test_provider_timeout_splits_once_and_validates_combined_result():
    calls = []
    def request(payload):
        rows = payload['translate']; calls.append(len(rows))
        if len(rows) == 50:
            raise TimeoutError('Luna tardó demasiado')
        return {'translations': [dict(id=x['id'], text='Esta frase está traducida.') for x in rows]}
    assert len(T.translate(['This is English dialogue.'] * 50, settings={'provider': 'codex'}, request_batch=request)) == 50
    assert calls == [50, 25, 25]


def test_nonadjacent_short_frames_and_separate_speech_are_not_merged():
    calls = []
    def request(payload):
        calls.extend(x['id'] for x in payload['translate'])
        return {'translations': [dict(id=x['id'], text='Hola') for x in payload['translate']]}
    T.translate([r'{\pos(1,2)}Hello'] * 2 + ['Hello'] * 2,
                timings=[(0, .04), (1, 1.04), (2, 3), (3, 4)],
                settings={'provider': 'codex'}, request_batch=request)
    assert calls == [1, 2, 3, 4]


def test_timeout_repair_is_bounded():
    calls = []
    def request(payload):
        calls.append(len(payload['translate']))
        raise TimeoutError('timeout')
    with pytest.raises(TimeoutError):
        T.translate(['Hello'] * 50, settings={'provider': 'codex'}, request_batch=request)
    assert calls == [50, 25]


def test_timeout_repair_does_not_bypass_full_block_quality(monkeypatch):
    from api import sub_align
    monkeypatch.setattr(sub_align, 'hay_corrimiento', lambda *args: 0)
    def request(payload):
        rows = payload['translate']
        if len(rows) == 50:
            raise TimeoutError('timeout')
        return {'translations': [dict(id=x['id'], text=x['text'] if x['id'] in (1, 2, 3, 26, 27, 28) else 'Texto traducido.') for x in rows]}
    with pytest.raises((ValueError, TimeoutError)):
        T.translate(['This is untranslated dialogue.'] * 50, settings={'provider': 'codex'}, request_batch=request)

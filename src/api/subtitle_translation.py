"""Shared translation queue, strict IDs and reversible formatting; never edits a video."""
import re
import threading
from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED

_FORMAT = re.compile(r'\{[^}]*\}|<[^>]+>|\\[Nnh]|\r\n|\n|\r')
_TOKEN = re.compile(r'<x\d+\s*/>')
_TAGS = re.compile(r'\{[^}]*\}|<[^>]+>')
_JAPANESE_LYRICS = re.compile(r'(?:^|[^a-z])(?:romaji|romanji|kanji|kana|hiragana|katakana)(?:$|[^a-z])', re.I)
_BREAK = re.compile(r'\\[Nn]|\r\n|\n|\r')


class TranslationCancelled(Exception):
    pass


def check_cancelled(cancelled):
    if cancelled():
        raise TranslationCancelled()


def protect(text):
    lead = re.match(r'^(?:\{[^}]*\})+', text)
    lead = lead.group() if lead else ''
    body = text[len(lead):]
    tail = re.search(r'(?:\{[^}]*\})+$', body)
    tail = tail.group() if tail else ''
    if tail:
        body = body[:-len(tail)]
    formats = []
    def mask(match):
        token = f'<x{len(formats)}/>'
        formats.append(match.group())
        return token
    encoded = _FORMAT.sub(mask, body)
    def restore(translated):
        if not isinstance(translated, str) or '\n' in translated or '\r' in translated:
            raise ValueError('Saltos reales inesperados en la respuesta')
        if _TOKEN.findall(translated) != [f'<x{i}/>' for i in range(len(formats))]:
            raise ValueError('Marcadores perdidos, añadidos o reordenados')
        for i, value in enumerate(formats):
            translated = translated.replace(f'<x{i}/>', value)
        original_parts = _BREAK.split(_TAGS.sub('', text))
        restored = lead + translated + tail
        if _TAGS.findall(restored) != _TAGS.findall(text) or re.findall(r'\\[Nnh]', restored) != re.findall(r'\\[Nnh]', text):
            raise ValueError('La respuesta añadió o modificó formato no solicitado')
        restored_parts = _BREAK.split(_TAGS.sub('', restored))
        if len(original_parts) != len(restored_parts) or any(a.strip() and not b.strip() for a, b in zip(original_parts, restored_parts)):
            raise ValueError('Un salto se desplazó dejando un segmento vacío')
        if _TAGS.sub('', text).strip() and not _TAGS.sub('', restored).strip():
            raise ValueError('El texto traducido está vacío')
        return restored
    return encoded, restore


def translate(texts, *, settings, src_lang='eng', styles=None, timings=None, cancelled=lambda: False,
              progress=lambda done, total: None, request_batch=None, checkpoint=None, warning=lambda ids: None):
    from api.subtitle import is_ass_drawing, _es_tipografiado, untranslated_dialogue
    from api.sub_align import hay_corrimiento
    from api.translation_providers import request_batch as provider_request
    settings = dict(settings)
    original_cancelled = cancelled
    stopped = threading.Event()
    cancelled = lambda: stopped.is_set() or original_cancelled()
    request_batch = request_batch or (lambda payload: provider_request(payload, settings, cancelled))
    check_cancelled(cancelled)
    out = list(texts); records = []; restorers = {}; duplicates = {}; seen = {}
    positions = sorted(range(len(texts)), key=lambda i: (timings[i][0], i)) if timings else range(len(texts))
    for pos in positions:
        text = texts[pos]
        visible = _TAGS.sub('', text).strip()
        if is_ass_drawing(text) or not visible or not re.search(r'\w', visible, re.UNICODE):
            continue
        glyphs = re.sub(r'\s', '', _BREAK.sub('', visible))
        # Clipped font textures use repeated glyphs as artwork, not spoken words.
        if r'\clip(' in text and r'\fn' in text and len(glyphs) >= 12 and len(set(glyphs)) == 1:
            continue
        style = styles[pos] if styles else ''
        # These layers align Japanese syllables with karaoke timing; translate the English layer instead.
        if _JAPANESE_LYRICS.search(style) or _es_tipografiado(style, visible):
            continue
        encoded, restore = protect(text)
        fragments = [x.strip() for x in re.split(r'<x\d+/>', encoded) if x.strip()]
        # Animated lettering cannot be translated character by character without moving the art.
        if len(_TOKEN.findall(encoded)) >= 5 and fragments and max(map(len, fragments)) <= 3:
            continue
        restorers[pos + 1] = restore
        timing = timings[pos] if timings else None
        key = (style, encoded)
        previous = seen.get(key)
        frame = bool(timing and timing[1] - timing[0] <= .1 and re.search(r'\\(?:pos|move|clip|t)\(', text))
        # Adjacent short animation frames also share text; separate speech keeps its IDs.
        if timing and previous and timing[1] > previous['start'] and (timing[0] < previous['end'] or
                (frame and previous['frame'] and abs(timing[0] - previous['end']) <= .000001)):
            duplicates.setdefault(previous['id'], []).append(pos + 1)
            previous['end'] = max(previous['end'], timing[1])
            continue
        record = {'id': pos + 1, 'text': encoded}
        if timing:
            record['duration_seconds'] = round(max(0, timing[1] - timing[0]), 3)
            seen[key] = {'id': pos + 1, 'start': timing[0], 'end': timing[1], 'frame': frame}
        records.append(record)
    if timings:
        records.sort(key=lambda r: (timings[r['id'] - 1][0], r['id']))
    record_positions = {r['id']: i for i, r in enumerate(records)}
    total = len(records)
    if not total:
        return out
    size = 50 if settings['provider'] == 'codex' else 20
    workers = 6 if settings['provider'] == 'codex' else 1
    chunks = [records[i:i + size] for i in range(0, total, size)]
    def payload(part):
        ids = {r['id'] for r in part}
        positions = {record_positions[x] for x in ids}
        neighbors = sorted({i for x in positions for i in range(max(0, x - 2), min(total, x + 3))} - positions)
        return {'source_language': src_lang, 'translate': part,
                'context_only': [{'id': records[i]['id'], 'text': _TAGS.sub('', texts[records[i]['id'] - 1])} for i in neighbors]}
    retained = set()
    def call(part, repair=False):
        check_cancelled(cancelled)
        body = payload(part)
        if repair:
            body['repair_reason'] = 'unchanged_dialogue'
        data = request_batch(body)
        values = data.get('translations') if isinstance(data, dict) else None
        if not isinstance(values, list) or not all(isinstance(x, dict) for x in values) or [x.get('id') for x in values] != [x['id'] for x in part]:
            raise ValueError('La respuesta no conserva los identificadores de los subtítulos')
        good = {}; bad = []
        for source, value in zip(part, values):
            try:
                good[source['id']] = restorers[source['id']](value.get('text'))
            except ValueError:
                bad.append(source)
        return good, bad
    def run_block(part, split=True):
        try:
            good, bad = call(part)
        except TimeoutError:
            if not split or len(part) < 16:
                raise
            mid = len(part) // 2
            good, bad = {**block(part[:mid], split=False), **block(part[mid:], split=False)}, []
        except ValueError:
            good, bad = call(part)
        if bad:
            fixed, remaining = call(bad)
            if remaining:
                raise ValueError('No se pudo conservar el formato. La pista anterior no se ha modificado.')
            good.update(fixed)
        originals = [texts[x['id'] - 1] for x in part]
        def suspicious(values):
            translated = [values[x['id']] for x in part]
            if hay_corrimiento(originals, translated):
                return 'alineación sospechosa'
            return ''
        if suspicious(good):
            good, bad = call(part)
            reason = 'formato incompleto' if bad else suspicious(good)
            if reason:
                # One smaller-context repair; never evade the eight-line alignment minimum.
                if split and len(part) >= 16:
                    mid = len(part) // 2
                    repaired = {**block(part[:mid], split=False), **block(part[mid:], split=False)}
                    reason = suspicious(repaired)
                    if not reason:
                        check_cancelled(cancelled)
                        return repaired
                raise ValueError(f'No se pudo verificar la correspondencia o traducción de las líneas: '
                                 f'{reason}, bloque de {len(part)} líneas desde ID {part[0]["id"]}. '
                                 'No se ha publicado una pista nueva para este episodio.')
        unchanged = [x for x in part if untranslated_dialogue([texts[x['id'] - 1]], [good[x['id']]])]
        if unchanged:
            try:
                fixed, _ = call(unchanged, repair=True)
            except (ValueError, TimeoutError):
                fixed = {}
            # A malformed repair cannot replace the already format-safe original line.
            good.update(fixed)
            if suspicious(good):
                raise ValueError('La reparación no conserva la alineación; el trabajo validado se conserva.')
        check_cancelled(cancelled)
        return good
    def block(part, split=True):
        values = checkpoint.get(part) if checkpoint else None
        if values is not None:
            try:
                for r in part:
                    encoded, _ = protect(values[r['id']])
                    restorers[r['id']](encoded)
                if hay_corrimiento([texts[r['id'] - 1] for r in part], [values[r['id']] for r in part]):
                    values = None
                elif any(untranslated_dialogue([texts[r['id'] - 1]], [values[r['id']]]) for r in part):
                    values = None
            except ValueError:
                values = None
        if values is None:
            values = run_block(part, split)
            if checkpoint and not any(untranslated_dialogue([texts[r['id'] - 1]], [values[r['id']]]) for r in part):
                checkpoint.save(part, values)
        return values
    pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix='subtitle-translation')
    pending = {pool.submit(block, part) for part in chunks}; done = 0
    try:
        while pending:
            check_cancelled(cancelled)
            ready, pending = wait(pending, timeout=.2, return_when=FIRST_COMPLETED)
            for future in ready:
                values = future.result()
                unchanged = [idx for idx, text in values.items() if untranslated_dialogue([texts[idx - 1]], [text])]
                if unchanged:
                    retained.update(unchanged)
                    warning(unchanged)
                for idx, text in values.items():
                    out[idx - 1] = text
                    encoded, _ = protect(text)
                    for duplicate in duplicates.get(idx, []):
                        out[duplicate - 1] = restorers[duplicate](encoded)
                done += len(values)
                progress(done, total)
        check_cancelled(cancelled)
        if len(retained) > max(3, total * .1):
            raise ValueError(f'Demasiado diálogo sigue sin traducir ({len(retained)}/{total}). '
                             'Los bloques validados se conservan para reintentar sin repetirlos.')
        return out
    finally:
        stopped.set()
        pool.shutdown(wait=settings['provider'] == 'ollama', cancel_futures=True)

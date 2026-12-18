"""On-demand Japanese vocabulary with local Spanish and English lexicons."""
import importlib.util
from functools import lru_cache
from threading import BoundedSemaphore, Lock, Thread, local

from flask import Blueprint, jsonify, request

from api import study_dictionary_data as data
from api.observability import record_error

study_dictionary_bp = Blueprint('study_dictionary', __name__)
_thread = local()
_slots = BoundedSemaphore(16)
_lock = Lock()
_job = {'preparing': False, 'stage': '', 'downloaded': 0, 'total': 0, 'error': ''}


def hiragana(text):
    return ''.join(chr(ord(c) - 0x60) if '\u30a1' <= c <= '\u30f6' else c for c in text)


def _tokenizer():
    if not hasattr(_thread, 'tokenizer'):
        from sudachipy import dictionary
        _thread.dictionary = dictionary.Dictionary(dict='core')
        _thread.tokenizer = _thread.dictionary.create()
    return _thread.tokenizer


@lru_cache(maxsize=128)
def _analyze(text, version):
    from sudachipy import tokenizer
    engine = _tokenizer()
    tokens = []
    cursor = 0
    for word in engine.tokenize(text, tokenizer.Tokenizer.SplitMode.B):
        surface = word.surface()
        # Sudachi returns original surface offsets; preserve gaps and exact Unicode.
        start = word.begin()
        if start > cursor:
            tokens.append({'text': text[cursor:start], 'lemma': '', 'normalized': '', 'reading': '', 'dictionary_reading': '', 'known': False})
        known = not word.is_oov() and not surface.isspace()
        lemma = word.dictionary_form() if known else ''
        canonical = engine.tokenize(lemma, tokenizer.Tokenizer.SplitMode.C) if lemma else []
        dictionary_reading = hiragana(''.join(w.reading_form() for w in canonical)) if canonical and all(not w.is_oov() for w in canonical) else ''
        tokens.append({'text': surface, 'lemma': lemma, 'normalized': word.normalized_form() if known else '', 'reading': hiragana(word.reading_form()) if known else '', 'dictionary_reading': dictionary_reading, 'known': known})
        cursor = word.end()
    if cursor < len(text):
        tokens.append({'text': text[cursor:], 'lemma': '', 'normalized': '', 'reading': '', 'dictionary_reading': '', 'known': False})
    if ''.join(t['text'] for t in tokens) != text:
        raise ValueError('El analizador no conservó el texto original')
    return tuple(tokens)


def analyze(text, version='engine-0.6.11'):
    if not _slots.acquire(blocking=False):
        raise RuntimeError('Demasiadas consultas simultáneas')
    try:
        # Copies prevent mutation of cached tokens by callers.
        return [dict(t) for t in _analyze(text, version)]
    finally:
        _slots.release()


def _dependencies():
    return all(importlib.util.find_spec(name) is not None for name in ('sudachipy', 'sudachidict_core'))


def _status():
    with _lock:
        job = dict(_job)
    status = data.dictionary_status()
    # HTML licence is persisted with the data, not sent with every poll.
    status.pop('license_text', None)
    status['dependencies'] = _dependencies()
    return {**status, **job}


@study_dictionary_bp.get('/status')
def status():
    try:
        return jsonify(_status())
    except Exception as exc:
        record_error('study_dictionary', exc, op='status')
        return jsonify(error='El índice no se pudo leer. Prepara el diccionario de nuevo.', code='resource_invalid'), 503


def _progress(fields):
    with _lock:
        _job.update(fields)


def _prepare():
    try:
        _tokenizer()
        data.prepare_resources(_progress)
        _analyze.cache_clear()
        _progress({'stage': 'Listo', 'error': ''})
    except Exception as exc:
        record_error('study_dictionary', exc, op='prepare')
        _progress({'stage': 'No se pudo preparar', 'error': 'No se pudo descargar o preparar el diccionario. Reintenta; el índice anterior se conserva.'})
    finally:
        _progress({'preparing': False})


@study_dictionary_bp.post('/prepare')
def prepare():
    if request.get_json(silent=True) != {}:
        return jsonify(error='No se aceptan parámetros de preparación.'), 400
    if not _dependencies():
        return jsonify(error='Falta el motor japonés. Instala requirements-study.txt en el entorno del proyecto.', code='dependencies_missing'), 503
    with _lock:
        if _job['preparing']:
            return jsonify(error='El diccionario ya se está preparando.'), 409
        _job.update(preparing=True, stage='Preparando', downloaded=0, total=0, error='')
    try:
        Thread(target=_prepare, daemon=True, name='study-dictionary').start()
    except Exception as exc:
        _progress({'preparing': False})
        record_error('study_dictionary', exc, op='start')
        return jsonify(error='No se pudo iniciar la preparación.'), 503
    return jsonify(preparing=True), 202


def _body():
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or not isinstance(body.get('text'), str) or not 0 < len(body['text']) <= 2000:
        return None
    return body


def _query(lookup=False):
    body = _body()
    if body is None or (lookup and (type(body.get('index')) is not int or body['index'] < 0)):
        return jsonify(error='Texto o palabra inválidos (máximo 2.000 caracteres).'), 400
    try:
        resource = data.dictionary_status()
        if not resource['ready'] or not _dependencies():
            return jsonify(error='Prepara el diccionario japonés desde los ajustes de Estudio.', code='not_prepared'), 503
        tokens = analyze(body['text'], resource['version'])
        if not lookup:
            return jsonify(version=resource['version'], tokens=tokens)
        if body['index'] >= len(tokens):
            return jsonify(error='La palabra ya no está disponible.'), 400
        token = tokens[body['index']]
        entries = data.lookup(token['text'], token['lemma'], token['normalized'], token['dictionary_reading']) if token['known'] else []
        return jsonify(token=token, entries=entries, version=resource['version'])
    except Exception as exc:
        record_error('study_dictionary', exc, op='lookup' if lookup else 'analyze')
        return jsonify(error='No se pudo consultar el diccionario. Reintenta desde Estudio.', code='query_failed'), 503


@study_dictionary_bp.post('/analyze')
def analyze_route():
    return _query()


@study_dictionary_bp.post('/lookup')
def lookup_route():
    return _query(lookup=True)

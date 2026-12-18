import importlib
import io

import pytest
from flask import Flask

from test_study_dictionary_data import XML

pytest.importorskip('sudachipy', reason='Motor opcional: instalar requirements-study.txt')
pytest.importorskip('sudachidict_core', reason='Datos morfológicos opcionales: instalar requirements-study.txt')


def module():
    return importlib.import_module('api.study_dictionary')


def test_analysis_preserves_unicode_and_returns_lemma():
    study = module()
    tokens = study.analyze('𠮷 😃\n食べました。')
    assert ''.join(t['text'] for t in tokens) == '𠮷 😃\n食べました。'
    verb = next(t for t in tokens if t['lemma'] == '食べる')
    assert verb['reading'] == 'たべ'
    assert verb['dictionary_reading'] == 'たべる'
    unknown = next(t for t in tokens if t['text'] == '😃')
    assert unknown['reading'] == ''


def test_api_validates_inputs_and_lookup(tmp_path, monkeypatch):
    study = module()
    path = tmp_path / 'db.sqlite'
    monkeypatch.setattr(study.data, 'DB_PATH', path)
    spanish = importlib.import_module('api.study_dictionary_spanish')
    monkeypatch.setattr(spanish, 'DB_PATH', tmp_path / 'es.sqlite')
    app = Flask(__name__)
    app.register_blueprint(study.study_dictionary_bp, url_prefix='/api/language-study/dictionary')
    client = app.test_client()
    assert client.post('/api/language-study/dictionary/analyze', json={'text': 'x' * 2001}).status_code == 400
    assert client.post('/api/language-study/dictionary/analyze', json={'text': '食べる'}).status_code == 503
    study.data.import_xml(io.BytesIO(XML.encode()), path, {'version': 'test'})
    response = client.post('/api/language-study/dictionary/lookup', json={'text': '食べました', 'index': 0})
    assert response.status_code == 200
    assert response.json['entries'][0]['headword'] == '食べる'
    assert client.post('/api/language-study/dictionary/lookup', json={'text': '食べる', 'index': True}).status_code == 400
    assert client.post('/api/language-study/dictionary/prepare', json={'url': 'https://evil.test'}).status_code == 400
    assert client.post('/api/language-study/dictionary/lookup', json={'text': '😃', 'index': 0}).json['entries'] == []

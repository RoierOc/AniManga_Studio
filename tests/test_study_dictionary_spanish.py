import importlib
import io
import json

import pytest

from test_study_dictionary_data import XML


def test_spanish_prefers_exact_reading_and_keeps_english_fallback(tmp_path, monkeypatch):
    data = importlib.import_module('api.study_dictionary_data')
    spanish = importlib.import_module('api.study_dictionary_spanish')
    monkeypatch.setattr(data, 'DB_PATH', tmp_path / 'en.sqlite')
    monkeypatch.setattr(spanish, 'DB_PATH', tmp_path / 'es.sqlite')
    data.import_xml(io.BytesIO(XML.encode()), data.DB_PATH, {'version': 'en'})
    assert data.lookup('食べ', '食べる', '食べる', 'たべる')[0]['senses'][0]['language'] == 'en'
    text = '？？？？ /Hispadic Copyright 2010 Abel Camarena Bernabeu/Licencia Creative Commons BY-SA 3.0/\n食べる [たべる] /(v1) comer/ingerir/\n生 [せい] /(n) vida\n'
    spanish.import_resource('module.exports = ' + json.dumps(text, ensure_ascii=False) + ';', spanish.DB_PATH, 'es')
    assert data.lookup('食べ', '食べる', '食べる', 'たべる')[0]['senses'] == [{'language': 'es', 'glosses': ['comer', 'ingerir']}]
    assert data.lookup('生', '生', '生', 'なま')[0]['senses'][0] == {'language': 'en', 'glosses': ['raw']}
    assert data.dictionary_status()['languages'] == ['en', 'es']
    assert data.dictionary_status()['version'] != 'en'


def test_invalid_spanish_update_cannot_replace_accepted_resource(tmp_path):
    spanish = importlib.import_module('api.study_dictionary_spanish')
    path = tmp_path / 'es.sqlite'
    text = '？？？？ /Hispadic Copyright 2010 Abel Camarena Bernabeu/Licencia Creative Commons BY-SA 3.0/\n食べる [たべる] /(v1) comer/'
    spanish.import_resource('module.exports = ' + json.dumps(text) + ';', path, 'good')
    for source in ('module.exports = "sin licencia";', 'module.exports = process.exit();'):
        with pytest.raises(ValueError):
            spanish.import_resource(source, path, 'bad')
    data = importlib.import_module('api.study_dictionary_data')
    assert data.resource_status(path)['version'] == 'good'

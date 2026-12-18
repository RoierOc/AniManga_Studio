import importlib
import io
import sqlite3

import pytest

XML = '''<JMdict><entry><ent_seq>1</ent_seq><k_ele><keb>食べる</keb></k_ele><r_ele><reb>たべる</reb></r_ele><sense><gloss>to eat</gloss><gloss xml:lang="spa">comer</gloss></sense></entry><entry><ent_seq>2</ent_seq><k_ele><keb>生</keb></k_ele><r_ele><reb>せい</reb></r_ele><r_ele><reb>なま</reb></r_ele><sense><stagr>なま</stagr><gloss>raw</gloss></sense><sense><stagr>せい</stagr><gloss>life</gloss></sense></entry></JMdict>'''


def test_lookup_keeps_reading_restrictions_and_english_only(tmp_path):
    data = importlib.import_module('api.study_dictionary_data')
    path = tmp_path / 'dictionary.sqlite'
    data.import_xml(io.BytesIO(XML.encode()), path, {'version': 'fixture'})
    assert data.lookup('食べ', '食べる', '食べる', 'たべる', path)[0]['senses'] == [{'language': 'en', 'glosses': ['to eat']}]
    assert data.lookup('生', '生', '生', 'なま', path)[0]['senses'] == [{'language': 'en', 'glosses': ['raw']}]
    assert data.lookup('不存在', '不存在', '不存在', '', path) == []


def test_failed_import_preserves_previous_dictionary(tmp_path):
    data = importlib.import_module('api.study_dictionary_data')
    path = tmp_path / 'dictionary.sqlite'
    data.import_xml(io.BytesIO(XML.encode()), path, {'version': 'good'})
    with pytest.raises(Exception):
        data.import_xml(io.BytesIO(b'<JMdict><entry>broken'), path, {'version': 'bad'})
    assert data.resource_status(path)['version'] == 'good'
    assert data.resource_status(tmp_path / 'missing')['ready'] is False
    path.write_bytes(b'broken')
    with pytest.raises(sqlite3.DatabaseError):
        data.resource_status(path)


def test_reading_cannot_use_an_unrelated_written_form(tmp_path):
    data = importlib.import_module('api.study_dictionary_data')
    path = tmp_path / 'dictionary.sqlite'
    xml = '<JMdict><entry><ent_seq>3</ent_seq><k_ele><keb>甲</keb></k_ele><k_ele><keb>乙</keb></k_ele><r_ele><reb>こう</reb><re_restr>甲</re_restr></r_ele><sense><stagk>甲</stagk><gloss>first</gloss></sense></entry></JMdict>'
    data.import_xml(io.BytesIO(xml.encode()), path, {'version': 'fixture'})
    assert data.lookup('乙', '乙', '乙', 'こう', path) == []


def test_normalized_form_retains_its_own_restricted_sense(tmp_path):
    data = importlib.import_module('api.study_dictionary_data')
    path = tmp_path / 'dictionary.sqlite'
    xml = '<JMdict><entry><ent_seq>4</ent_seq><k_ele><keb>附属</keb></k_ele><k_ele><keb>付属</keb></k_ele><r_ele><reb>ふぞく</reb></r_ele><sense><stagk>付属</stagk><gloss>attached</gloss></sense></entry></JMdict>'
    data.import_xml(io.BytesIO(xml.encode()), path, {'version': 'fixture'})
    assert data.lookup('附属', '附属', '付属', 'ふぞく', path)[0]['headword'] == '付属'

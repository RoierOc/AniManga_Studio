"""Local vocabulary indexes; never accepts download URLs or paths from clients."""
import gzip
import hashlib
import json
import os
import sqlite3
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

import requests

from api.runtime import DATA_ROOT

DB_PATH = DATA_ROOT / 'study-dictionary' / 'jmdict-en.sqlite'
SOURCE = 'https://www.edrdg.org/pub/Nihongo/JMdict_e.gz'
LICENSE = 'https://www.edrdg.org/edrdg/licence.html'
MAX_DOWNLOAD = 32 * 1024 * 1024
MAX_XML = 256 * 1024 * 1024


def _connect(path):
    return sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True, timeout=5)


def resource_status(path=None):
    path = Path(path or DB_PATH)
    if not path.exists():
        return {'ready': False, 'version': '', 'bytes': 0}
    with _connect(path) as db:
        meta = json.loads(db.execute('SELECT value FROM metadata').fetchone()[0])
        if meta.get('schema') != 1 or not meta.get('entries'):
            raise ValueError('Índice de diccionario incompatible')
    return {**meta, 'ready': True, 'bytes': path.stat().st_size}


def dictionary_status():
    from api import study_dictionary_spanish as spanish
    status = resource_status()
    es = resource_status(spanish.DB_PATH)
    status['languages'] = ['en', 'es'] if es['ready'] else ['en']
    status['spanish_entries'] = es.get('entries', 0)
    if es['ready']:
        status['version'] += ':' + es['version']
    return status


def import_xml(stream, path, metadata):
    """Build in the same directory; failed/corrupt imports leave the old DB intact."""
    path = Path(path)
    language = metadata.get('language', 'en')
    xml_language = 'spa' if language == 'es' else 'eng'
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix='.dictionary-', suffix='.sqlite', dir=path.parent)
    os.close(fd)
    try:
        with sqlite3.connect(temporary) as db:
            db.executescript('CREATE TABLE entries(id INTEGER PRIMARY KEY, payload TEXT); CREATE TABLE forms(form TEXT, entry INTEGER); CREATE TABLE metadata(value TEXT);')
            parser = ET.iterparse(stream, events=('start', 'end'))
            _, root = next(parser)
            if root.tag != 'JMdict':
                raise ValueError('Formato de diccionario desconocido')
            count = 0
            for event, node in parser:
                if event != 'end' or node.tag != 'entry':
                    continue
                words = [n.text for n in node.findall('k_ele/keb') if n.text]
                readings = [{'text': n.findtext('reb'), 'restrictions': [r.text for r in n.findall('re_restr')], 'kana_only': n.find('re_nokanji') is not None} for n in node.findall('r_ele')]
                senses = []
                for sense in node.findall('sense'):
                    glosses = [g.text for g in sense.findall('gloss') if g.text and g.get('{http://www.w3.org/XML/1998/namespace}lang', 'eng') == xml_language]
                    if glosses:
                        senses.append({'language': language, 'glosses': glosses, 'words': [n.text for n in sense.findall('stagk')], 'readings': [n.text for n in sense.findall('stagr')]})
                if readings and senses:
                    count += 1
                    payload = {'words': words, 'readings': readings, 'senses': senses}
                    db.execute('INSERT INTO entries VALUES (?,?)', (count, json.dumps(payload, ensure_ascii=False)))
                    db.executemany('INSERT INTO forms VALUES (?,?)', [(f, count) for f in set(words + [r['text'] for r in readings]) if f])
                root.clear()
            if not count:
                raise ValueError('El diccionario no contiene entradas utilizables')
            db.execute('CREATE INDEX forms_key ON forms(form)')
            db.execute('INSERT INTO metadata VALUES (?)', (json.dumps({**metadata, 'schema': 1, 'entries': count, 'installed_at': time.time()}),))
        # Ensure a fully committed, readable index before replacing the accepted resource.
        resource_status(temporary)
        with open(temporary, 'rb') as output:
            os.fsync(output.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def lookup(surface, lemma, normalized, reading, path=None):
    if path is None:
        from api import study_dictionary_spanish as spanish
        if spanish.DB_PATH.exists():
            results = lookup(surface, lemma, normalized, reading, spanish.DB_PATH)
            if results:
                return results
    forms = list(dict.fromkeys(f for f in (surface, lemma, normalized) if f))
    if not forms:
        return []
    with _connect(path or DB_PATH) as db:
        rows = db.execute('SELECT DISTINCT entries.payload FROM entries JOIN forms ON entries.id=forms.entry WHERE forms.form IN (' + ','.join('?' for _ in forms) + ') ORDER BY entries.id LIMIT 32', forms).fetchall()
    results = []
    for row in rows:
        entry = json.loads(row[0])
        matched_words = [w for w in entry['words'] if w in forms]
        for r in entry['readings']:
            if reading and r['text'] != reading:
                continue
            words = [w for w in matched_words if not r['restrictions'] or w in r['restrictions']]
            if r['kana_only']:
                words = []
            if not words and r['text'] not in forms:
                continue
            for word in words or [r['text']]:
                senses = [{'language': s.get('language', 'en'), 'glosses': s['glosses']} for s in entry['senses'] if (not s['words'] or word in s['words']) and (not s['readings'] or r['text'] in s['readings'])][:8]
                if senses:
                    results.append({'headword': word, 'reading': r['text'], 'senses': senses})
                if len(results) == 8:
                    return results
    return results


def _download(url, path, limit, progress):
    started = time.monotonic()
    with requests.get(url, stream=True, timeout=(10, 20), allow_redirects=False) as response:
        response.raise_for_status()
        if response.status_code != 200:
            raise ValueError('La fuente no devolvió un archivo completo')
        total = int(response.headers.get('content-length') or 0)
        if total > limit:
            raise ValueError('Diccionario demasiado grande')
        size = 0
        with open(path, 'wb') as output:
            for chunk in response.iter_content(64 * 1024):
                size += len(chunk)
                if size > limit or time.monotonic() - started > 180:
                    raise ValueError('Descarga excedió el límite')
                output.write(chunk)
                progress({'stage': 'Descargando', 'downloaded': size, 'total': total})


def prepare_resources(progress):
    from api import study_dictionary_spanish as spanish
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.prepare-', dir=DB_PATH.parent) as directory:
        directory = Path(directory)
        compressed, xml, license_file = directory / 'dict.gz', directory / 'dict.xml', directory / 'license.html'
        _download(SOURCE, compressed, MAX_DOWNLOAD, progress)
        _download(LICENSE, license_file, 128 * 1024, lambda _: None)
        progress({'stage': 'Preparando índice', 'downloaded': compressed.stat().st_size, 'total': compressed.stat().st_size})
        digest = hashlib.sha256(compressed.read_bytes()).hexdigest()
        with gzip.open(compressed, 'rb') as source, open(xml, 'wb') as target:
            size = 0
            while chunk := source.read(64 * 1024):
                size += len(chunk)
                if size > MAX_XML:
                    raise ValueError('Diccionario descomprimido demasiado grande')
                target.write(chunk)
        with open(xml, 'rb') as source:
            import_xml(source, DB_PATH, {'version': digest, 'source': SOURCE, 'license': LICENSE, 'license_text': license_file.read_text(encoding='utf-8'), 'language': 'en'})
    spanish.prepare(progress)
    return dictionary_status()

"""HISPADIC Spanish data, decoded as text only; never execute its JS wrapper."""
import io
import json
import re
import xml.etree.ElementTree as ET

from api.runtime import DATA_ROOT

DB_PATH = DATA_ROOT / 'study-dictionary' / 'hispadic-es.sqlite'
SOURCE = 'https://raw.githubusercontent.com/mistval/kotoba/a0f8f984bf5dd8014527c6608d36b479ab622b07/cloud_functions/hispadic/hispadic.js'
LICENSE = 'https://creativecommons.org/licenses/by-sa/3.0/'
SHA256 = '87c4d60c37ab1a50a373501ae29ff4aaa0bac7ad58e6e4aad771306b4928c311'


def import_resource(source, path, version):
    from api.study_dictionary_data import import_xml
    match = re.fullmatch(r'\s*module\.exports\s*=\s*("(?:[^"\\]|\\.)*")\s*;\s*', source, re.S)
    if not match:
        raise ValueError('Formato HISPADIC desconocido')
    text = json.loads(match[1])
    notice, _, body = text.partition('\n')
    if 'Hispadic Copyright 2010 Abel Camarena Bernabeu' not in notice or 'Licencia Creative Commons BY-SA 3.0' not in notice:
        raise ValueError('Falta el aviso de licencia HISPADIC')
    root = ET.Element('JMdict')
    for line in body.splitlines():
        if not line.strip():
            continue
        match = re.fullmatch(r'(.+?)(?: \[([^\]]+)\])? /(.+)', line.rstrip('/'))
        if not match:
            raise ValueError('Entrada HISPADIC incompatible')
        word, reading, meanings = match.groups()
        # EDICT kana-only entries have no separate bracketed reading.
        reading = reading or word
        reading = ''.join(chr(ord(c) - 0x60) if '\u30a1' <= c <= '\u30f6' else c for c in reading)
        entry = ET.SubElement(root, 'entry')
        ET.SubElement(ET.SubElement(entry, 'k_ele'), 'keb').text = word
        ET.SubElement(ET.SubElement(entry, 'r_ele'), 'reb').text = reading
        sense = ET.SubElement(entry, 'sense')
        for gloss in meanings.split('/'):
            gloss = re.sub(r'^(?:\([^)]*\)\s*)+', '', gloss).strip()
            if gloss:
                ET.SubElement(sense, 'gloss', {'{http://www.w3.org/XML/1998/namespace}lang': 'spa'}).text = gloss
    import_xml(io.BytesIO(ET.tostring(root, encoding='utf-8')), path, {
        'version': version, 'source': SOURCE, 'license': LICENSE,
        'license_text': notice, 'language': 'es',
    })


def prepare(progress):
    import hashlib
    import tempfile
    from pathlib import Path
    from api.study_dictionary_data import _download, resource_status
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.hispadic-', dir=DB_PATH.parent) as directory:
        file = Path(directory) / 'hispadic.txt'
        _download(SOURCE, file, 4 * 1024 * 1024, progress)
        raw = file.read_bytes()
        if hashlib.sha256(raw).hexdigest() != SHA256:
            raise ValueError('La copia HISPADIC no coincide con la revisión verificada')
        progress({'stage': 'Preparando español'})
        import_resource(raw.decode('utf-8'), DB_PATH, hashlib.sha256(raw).hexdigest())
    return resource_status(DB_PATH)

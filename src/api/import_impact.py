"""Read-only chapter impact for staged manga imports."""
import re
from flask import jsonify, request
from api.observability import record_error


def chapter_number(value, importer):
    raw = str(value).strip()
    if len(raw) > 64 or not re.fullmatch(r'(?:\d+(?:\.\d*)?|\.\d+)', raw):
        raise ValueError('Número de capítulo no válido')
    return importer.normalize_chapter(raw)


def occupied_prefixes(folders):
    # One listing per folder; never stat every page on mounted Windows drives.
    return {m.group(1) for folder in folders for p in folder.iterdir()
            if (m := re.match(r'^(ch\d+(?:\.\d+)?)_', p.name))}


def impact(specs, importer):
    from api.roots import titulo_en_disco
    from api.import_write import series_titles
    if not isinstance(specs, list) or not specs or len(specs) > 100:
        raise ValueError('Selecciona entre 1 y 100 archivos')
    existing, occupied, claims, rows = series_titles(), {}, {}, []
    for spec in specs:
        if not isinstance(spec, dict):
            raise ValueError('Archivo no válido')
        token, title = spec.get('token', ''), str(spec.get('title') or '').strip()
        if not title or title != titulo_en_disco(title) or title.endswith('.') or '\0' in title:
            raise ValueError('Revisa el título de destino')
        if importer._staged_arc(token) is None:
            raise ValueError('Un archivo expiró; vuelve a seleccionarlo')
        if title not in occupied:
            occupied[title] = occupied_prefixes(existing.get(title, []))
        chapters = spec.get('chapters')
        if not isinstance(chapters, list) or len(chapters) > 10000:
            raise ValueError('Revisa los capítulos del archivo')
        for segment in chapters:
            if not isinstance(segment, dict):
                raise ValueError('Capítulo no válido')
            row = {'token': token, 'title': title, 'chapter': str(segment.get('chapter', '')), 'status': 'new'}
            try:
                row['chapter'] = chapter_number(segment.get('chapter', ''), importer)
                prefix = importer._chapter_file_prefix(row['chapter'])
                key = (title, prefix)
                if prefix in occupied[title]:
                    row['status'] = 'existing'
                if key in claims:
                    row['status'] = 'conflict'
                    claims[key]['status'] = 'conflict'
                else:
                    claims[key] = row
            except ValueError:
                row['status'] = 'invalid'
            rows.append(row)
    return {'rows': rows, 'counts': {status: sum(r['status'] == status for r in rows)
                                    for status in ('new', 'existing', 'conflict', 'invalid')}}


def impact_route():
    from api import import_cbz
    try:
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            raise ValueError('Solicitud no válida')
        return jsonify(impact(body.get('files'), import_cbz))
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    except Exception as exc:
        record_error('import', exc, op='impact')
        return jsonify(error='No se pudo comprobar la biblioteca de destino'), 500

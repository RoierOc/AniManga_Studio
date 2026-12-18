"""Calendario local: los mismos registros del historial, sin consultas externas."""
from flask import Blueprint, jsonify, request
from api import history_store
from api.observability import record_error

calendar_bp = Blueprint('history_calendar', __name__)


@calendar_bp.get('/calendar')
def calendar():
    try:
        start = int(request.args.get('start', ''))
        end = int(request.args.get('end', ''))
        if not 0 <= start < end <= 32503680000 or end - start > 32 * 86400:
            raise ValueError()
    except (ValueError, TypeError):
        return jsonify(error='Intervalo de fechas inválido'), 400
    try:
        entries = []
        for kind, media in [('watch', 'anime'), ('reading', 'manga'), ('novel', 'novel')]:
            ts = history_store.KINDS[kind][1]
            for entry in history_store.read_all(kind, since=start, until=end, strict=True):
                entries.append({'type': media, 'at': int(entry[ts]), 'record': entry})
        entries.sort(key=lambda e: e['at'], reverse=True)
        return jsonify(entries)
    except Exception as exc:
        record_error('history', exc, op='calendar')
        return jsonify(error='No se pudo cargar el calendario'), 500


@calendar_bp.post('/novel')
def record_novel():
    data = request.get_json(silent=True)
    fields = ('id', 'title', 'pluginId', 'path')
    if not isinstance(data, dict) or any(not isinstance(data.get(k), str) or not data[k].strip()
                                       or len(data[k]) > 2000 for k in fields):
        return jsonify(error='Novela inválida'), 400
    index = data.get('chapterIndex')
    if type(index) is not int or not 0 <= index <= 100000:
        return jsonify(error='Capítulo inválido'), 400
    entry = {k: data[k] for k in fields}
    entry.update(chapterIndex=index, chapterName=str(data.get('chapterName') or '')[:500],
                 cover=str(data.get('cover') or '')[:4000])
    try:
        history_store.append('novel', entry, dedup_keys=('id', 'chapterIndex'), strict=True)
        return jsonify(success=True)
    except Exception as exc:
        record_error('history', exc, op='novel_read')
        return jsonify(error='No se pudo guardar la lectura'), 500

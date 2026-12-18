"""Control del límite global de descarga, sin alterar la cola ni la subida."""
from flask import Blueprint, jsonify, request

from api.anime import _q
from api.observability import record_error

anime_bandwidth_bp = Blueprint('anime_bandwidth', __name__)


def _current_limit():
    response = _q('get', '/transfer/downloadLimit')
    response.raise_for_status()
    return max(0, int(response.text.strip()))


@anime_bandwidth_bp.route('/qbt/bandwidth', methods=['GET', 'POST'])
def bandwidth():
    if request.method == 'POST':
        data = request.get_json(silent=True)
        limit = data.get('limit_bytes') if isinstance(data, dict) else None
        if type(limit) is not int or not 0 <= limit <= 4 * 1024**3:
            return jsonify(error='El límite debe ser un número entero entre 0 y 4 GiB/s'), 400
    try:
        previous = _current_limit()
        if request.method == 'GET':
            return jsonify(limit_bytes=previous)
        response = _q('post', '/transfer/setDownloadLimit', data={'limit': str(limit)})
        response.raise_for_status()
        return jsonify(limit_bytes=_current_limit(), previous_limit_bytes=previous)
    except Exception as error:
        record_error('anime', error, op='qbt_bandwidth')
        return jsonify(error='No se pudo consultar o modificar el límite de qBittorrent'), 502

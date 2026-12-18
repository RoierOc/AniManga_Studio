"""Read-only space estimates for the actual torrent destination."""
import math
import re
import shutil
import socket
import struct
from pathlib import Path
from urllib.parse import urlparse

from flask import Blueprint, jsonify, request
from api import anime, anime_batch

anime_space_bp = Blueprint('anime_space', __name__)


def _local_qbt():
    host = urlparse(anime.get_secret('QBT_URL', 'http://localhost:8080')).hostname
    if host in {'localhost', '127.0.0.1', '::1'}:
        return True
    if anime._is_wsl():
        try:
            for row in Path('/proc/net/route').read_text().splitlines()[1:]:
                parts = row.split()
                if parts[1] == '00000000':
                    return host == socket.inet_ntoa(struct.pack('<I', int(parts[2], 16)))
        except (OSError, ValueError, IndexError):
            pass
    return False


def _free_space(destination):
    if not destination or not _local_qbt():
        return None
    path = Path(destination)
    if anime._is_wsl() and re.match(r'^[A-Za-z]:[/\\]', destination):
        path = Path(anime._win_to_wsl(destination))
        drive = Path('/mnt') / destination[0].lower()
        if not drive.is_mount():
            return None  # Nunca medir el disco Linux si la unidad Windows no está montada.
    if not path.is_absolute():
        return None
    try:
        while not path.exists():
            parent = path.parent
            if parent == path:
                return None
            path = parent
        return shutil.disk_usage(path).free
    except OSError:
        return None


@anime_space_bp.route('/qbt/space', methods=['POST'])
def download_space():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error='Se requiere una consulta de espacio válida.'), 400
    required = data.get('required_bytes')
    if required is not None and (type(required) is not int or not 0 < required < 2**63):
        return jsonify(error='Tamaño inválido.'), 400
    try:
        if data.get('hash'):
            if not isinstance(data['hash'], str):
                return jsonify(error='Hash inválido.'), 400
            info_hash = anime_batch._hash(data['hash'])
            ids = data.get('selected_file_ids')
            if not info_hash or not isinstance(ids, list) or not ids or any(type(i) is not int for i in ids):
                return jsonify(error='Selección inválida.'), 400
            info, files = anime_batch._raw_files(info_hash)
            if info is None:
                return jsonify(error='Torrent no encontrado.'), 404
            selected_ids = set(ids)
            selected = [f for f in files if f.get('index') in selected_ids]
            if {f['index'] for f in selected} != selected_ids:
                return jsonify(error='Los archivos no pertenecen al torrent.'), 400
            required = (sum(math.ceil(int(f['size']) * (1 - max(0, min(1, float(f.get('progress') or 0))))) for f in selected)
                        if all(f.get('size') is not None for f in selected) else None)
            destination = info.get('save_path') or ''
        else:
            title = data.get('anime_title', '')
            if not isinstance(title, str) or len(title) > 500:
                return jsonify(error='Título inválido.'), 400
            destination = anime._anime_save_dir(title)
        free = _free_space(destination)
        temporary = ''
        if free is not None:
            try:
                preferences = anime._q('get', '/app/preferences').json() or {}
                if preferences.get('temp_path_enabled'):
                    temporary = preferences.get('temp_path') or ''
                    temporary_free = _free_space(temporary)
                    free = min(free, temporary_free) if temporary_free is not None else None
            except Exception:
                free = None  # No asegurar espacio suficiente si se desconoce el destino temporal.
        return jsonify(destination=destination, required_bytes=required, free_bytes=free,
                       temporary_destination=temporary,
                       insufficient=required > free if required is not None and free is not None else None)
    except Exception as error:
        anime.record_error('anime', error, op='download_space')
        return jsonify(error='No se pudo consultar el espacio del destino.'), 502

"""Acciones personales de anime, separadas del progreso y de los archivos de vídeo."""
import time
from pathlib import Path
from threading import RLock

from flask import Blueprint, jsonify, request

from api.runtime import manga_dir, read_json_safe, write_json_atomic

anime_experience_bp = Blueprint('anime_experience', __name__)
_lock = RLock()


def _path():
    return Path(manga_dir()) / 'anime_experience.json'


def _read():
    path = _path()
    if not path.exists():
        return {'hidden': {}}
    value = read_json_safe(path, default=None, component='anime')
    if not isinstance(value, dict):
        raise ValueError('No se pudieron leer las preferencias de Seguir viendo')
    return value


@anime_experience_bp.route('/experience')
def get_experience():
    with _lock:
        return jsonify(hidden=_read().get('hidden', {}))


@anime_experience_bp.route('/experience/hide', methods=['POST'])
def hide_continue():
    from api.anime import _lib_read
    data = request.get_json(silent=True) or {}
    anime_id = str(data.get('anime_id') or '')
    anime = _lib_read().get(anime_id)
    if not anime:
        return jsonify(error='Serie no encontrada'), 404
    with _lock:
        state = _read()
        hidden = state.setdefault('hidden', {})
        if data.get('restore'):
            hidden.pop(anime_id, None)
        else:
            hidden[anime_id] = max(int(time.time()), int(anime.get('last_watched_at') or 0))
        write_json_atomic(_path(), state, indent=2, keep_backup=True)
        return jsonify(hidden=hidden)


@anime_experience_bp.route('/history/remove', methods=['POST'])
def remove_history():
    from api.history_store import remove_watch_entry
    data = request.get_json(silent=True) or {}
    try:
        timestamp = int(data.get('watched_at'))
        if timestamp <= 0 or timestamp > 4102444800:
            raise ValueError()
    except (ValueError, TypeError):
        return jsonify(error='Registro no válido'), 400
    anime_id = str(data.get('anime_id') or '')
    episode = data.get('episode')
    if not anime_id or episode is None:
        return jsonify(error='Registro no válido'), 400
    remove_watch_entry(anime_id, episode, timestamp)
    return jsonify(ok=True)

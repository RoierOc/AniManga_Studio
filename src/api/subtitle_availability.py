"""Explicit subtitle availability checks without requiring downloaded video."""
import threading
from flask import Blueprint, jsonify, request
from api.anilist import _ql
from api.runtime import cache_get, cache_set
from api.subtitle import _ext_find_spanish_subs, _resolve_video_path
from api.subtitle_identity import unique_titles

subtitle_availability_bp = Blueprint('subtitle_availability', __name__)
_lock = threading.Lock()


@subtitle_availability_bp.get('/availability')
def availability():
    try:
        al_id = int(request.args.get('al_id', ''))
        episode = int(request.args.get('episode', 1))
        if al_id < 1 or not 1 <= episode <= 9999:
            raise ValueError
    except ValueError:
        return jsonify(error='Obra o episodio inválido.'), 400
    with _lock:
        identity_key = f'identity:{al_id}'
        identity = cache_get('subtitle_availability', identity_key, 7 * 86400)
        if identity is None:
            data = _ql('''query($id:Int!){Media(id:$id,type:ANIME){
                id format title{english romaji native} synonyms}}''', {'id': al_id})
            if '_error' in data:
                return jsonify(error='No se pudo consultar AniList.'), 502
            identity = data.get('Media')
            if not identity:
                return jsonify(error='La obra no existe en AniList.'), 404
            cache_set('subtitle_availability', identity_key, identity, ttl=7 * 86400)
        effective = 0 if identity.get('format') == 'MOVIE' else episode
        key = f'{al_id}:{effective}'
        cached = cache_get('subtitle_availability', key, 600)
        if cached is not None:
            return jsonify(cached)
        title = identity.get('title') or {}
        titles = unique_titles([title.get('english'), title.get('romaji'), title.get('native'), *(identity.get('synonyms') or [])])
        report = []
        results = _ext_find_spanish_subs(titles, effective, report=report)
        result = {'results': results, 'sources': report, 'episode': effective}
        if not any(row.get('status') == 'error' for row in report):
            cache_set('subtitle_availability', key, result, ttl=600)
        return jsonify(result)


@subtitle_availability_bp.get('/managed')
def managed():
    try:
        episode = int(request.args.get('episode', 1))
    except ValueError:
        return jsonify(error='Episodio inválido.'), 400
    path = _resolve_video_path(request.args.get('info_hash', ''), episode,
                               request.args.get('anime_id', ''), request.args.get('local_path', ''))
    if not path:
        return jsonify(error='Vídeo no encontrado.'), 404
    return jsonify(managed_info(path))


def managed_info(path):
    from api.anime import _sidecar_subs, _video_to_win
    from pathlib import Path
    prefix = Path(path).stem + '.spa.'
    tracks = [track for track in _sidecar_subs(path)
              if Path(track['win_path'].replace('\\', '/')).name.startswith(prefix)]
    return {'video': _video_to_win(path), 'subtitle': tracks[0]['win_path'] if tracks else None}

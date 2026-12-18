"""Confirmed, per-episode reconciliation for offline playback."""
import math
import time
from flask import Blueprint, jsonify, request
from api.anime_storage import mutate_document

progress_bp = Blueprint('anime_progress', __name__)


def marcar_fecha(entrada, episodio, cuando=None):
    fechas = entrada.setdefault('progress_ts', {})
    fechas[episodio] = (max(int(time.time() * 1000), int(fechas.get(episodio, 0)) + 1)
                        if cuando is None else cuando)
    entrada['last_progress_ts'] = max(int(entrada.get('last_progress_ts',0)),fechas[episodio])


@progress_bp.post('/sync')
def sincronizar_progreso():
    from api import anime
    from api.runtime import push_sse_event
    cuerpo = request.get_json(silent=True)
    if not isinstance(cuerpo, dict):
        return jsonify(error='Se espera un objeto JSON'), 400
    registros = cuerpo.get('episodes')
    ahora = int(time.time() * 1000)
    reloj = cuerpo.get('client_now', ahora)
    if type(reloj) is not int or abs(reloj - ahora) > 120_000:
        return jsonify(error='Activa la fecha y hora automáticas del móvil y del PC'), 400
    if not isinstance(registros, list) or len(registros) > 100:
        return jsonify(error='Se esperan hasta 100 episodios'), 400
    datos = []
    try:
        for r in registros:
            aid, ep, ts = r['anime_id'], r['episode'], r['ts']
            pos, dur = float(r['position']), float(r['duration'])
            if (not isinstance(aid, str) or not aid or len(aid) > 200 or
                    type(ep) is not int or ep < 1 or ep > 100_000 or type(ts) is not int or
                    ts < 1 or ts > ahora + 120_000 or
                    not math.isfinite(pos) or pos < 0 or not math.isfinite(dur) or dur <= 0 or dur > 604_800 or
                    type(r.get('ended', False)) is not bool):
                raise ValueError()
            datos.append((aid, str(ep), min(ts, ahora), min(pos, dur), dur, r.get('ended', False)))
    except (KeyError, TypeError, ValueError, OverflowError):
        return jsonify(error='Progreso inválido o reloj del móvil adelantado más de dos minutos'), 400

    eventos, historico = [], []
    def cambiar(lib):
        respuestas = []
        for aid, ep, ts, pos, dur, ended in datos:
            entrada = lib.get(aid)
            if entrada is None:
                respuestas.append(dict(anime_id=aid, episode=int(ep), missing=True))
                continue
            fecha = int(entrada.get('progress_ts', {}).get(ep, 0))
            # Sin fecha histórica por episodio, proteger conservadoramente su estado existente.
            if not fecha and (ep in entrada.get('positions', {}) or ep in entrada.get('watched', {})):
                fecha = int(entrada.get('last_watched_at', 0) * 1000)
            aplicado = ts > fecha
            if aplicado:
                ancla = int(entrada.get('last_progress_ts') or entrada.get('last_watched_at',0) * 1000)
                visto = ended or anime._is_watched(pos, dur)
                antes = bool(entrada.get('watched', {}).get(ep))
                anime._guardar_posicion(entrada, ep, 0 if visto else int(pos),cuando=ts)
                entrada.setdefault('durations', {})[ep] = int(dur)
                if visto:
                    entrada.setdefault('watched', {})[ep] = True
                    if not antes:
                        historico.append((aid, entrada.get('title', aid), int(ep), entrada.get('cover', ''),ts // 1000))
                if ts >= ancla:
                    entrada['last_ep'] = ep
                    entrada['last_watched_at'] = ts // 1000
                eventos.append(dict(anime_id=aid, ep_str=ep,
                    watched=bool(entrada.get('watched', {}).get(ep)),
                    position=entrada.get('positions', {}).get(ep, 0), duration=int(dur),
                    last_watched_at=entrada.get('last_watched_at', 0),last_ep=entrada.get('last_ep')))
            respuestas.append(dict(anime_id=aid, episode=int(ep), applied=aplicado,
                ts=int(entrada.get('progress_ts', {}).get(ep, fecha)),
                position=entrada.get('positions', {}).get(ep, 0),
                duration=entrada.get('durations', {}).get(ep) or int(dur),
                watched=bool(entrada.get('watched', {}).get(ep))))
        return respuestas

    respuestas = mutate_document(anime._lib_path(), cambiar)
    for args in historico:
        anime._history_append(*args)
    for evento in eventos:
        push_sse_event('watched' if evento['watched'] else 'position', **evento)
    return jsonify(episodes=respuestas)

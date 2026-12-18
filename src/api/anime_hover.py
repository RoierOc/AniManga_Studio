"""Clips de episodio pequeños, persistentes y generados de uno en uno bajo demanda."""
import hashlib
import json
import subprocess
import threading
import time
from pathlib import Path
from flask import Blueprint, jsonify, request
from api.anime import resolve_episode_video, _PREVIEW_DIR
from api.observability import record_error
from api.anime_file_usage import acquire_usage, release_usage

anime_hover_bp = Blueprint('anime_hover', __name__)
_lock = threading.Lock()
_active = None
_failures = {}


def _generate(video, key, out):
    global _active
    tmp = out.with_suffix('.tmp.mp4')
    usage_token = None
    try:
        usage_token = acquire_usage('vista previa', [Path(video)])
        out.parent.mkdir(parents=True, exist_ok=True)
        probe = subprocess.run(['ffprobe', '-v', 'error', '-show_format', '-of', 'json', video],
                               capture_output=True, text=True, timeout=20)
        duration = float((json.loads(probe.stdout or '{}').get('format') or {}).get('duration') or 0)
        if duration <= 0:
            raise ValueError('No se pudo medir el episodio.')
        inputs, filters = [], []
        for index, fraction in enumerate((.15, .35, .55, .75)):
            start = min(duration * fraction, max(0, duration - 2))
            inputs.extend(['-threads', '1', '-ss', str(start), '-t', '2', '-i', video])
            filters.append(f"[{index}:v:0]fps=12,scale=w='min(854,iw)':h='min(480,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p,setsar=1,setpts=PTS-STARTPTS[v{index}]")
        filters.append('[v0][v1][v2][v3]concat=n=4:v=1:a=0[out]')
        result = subprocess.run(
            ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
             *inputs, '-filter_complex_threads', '1', '-filter_complex', ';'.join(filters),
             '-map', '[out]', '-an', '-sn', '-dn', '-c:v', 'libx264', '-threads', '2',
             '-preset', 'ultrafast', '-crf', '25', '-movflags', '+faststart', str(tmp)],
            capture_output=True, text=True, timeout=120)
        if result.returncode or not tmp.is_file() or not tmp.stat().st_size:
            raise RuntimeError('No se pudo generar la vista previa del episodio.')
        tmp.replace(out)
    except Exception as error:
        record_error('anime_hover', error, op='generate')
        with _lock:
            if len(_failures) >= 32:
                _failures.pop(next(iter(_failures)))
            _failures[key] = time.monotonic()
    finally:
        if usage_token:
            release_usage(usage_token)
        try:
            tmp.unlink(missing_ok=True)
        except OSError as error:
            record_error('anime_hover', error, op='cleanup')
        with _lock:
            _active = None


@anime_hover_bp.post('/episode_preview')
def episode_preview():
    global _active
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get('episode'), int):
        return jsonify(error='Episodio inválido.'), 400
    # La misma resolución/contención de rutas que el reproductor; nunca abrir rutas arbitrarias.
    try:
        video, error = resolve_episode_video(data)
        if error:
            return jsonify(error=error[0]), error[1]
        source = Path(video)
        stat = source.stat()
    except (TypeError, ValueError, AttributeError):
        return jsonify(error='Referencia de episodio inválida.'), 400
    except OSError as error:
        record_error('anime_hover', error, op='source')
        return jsonify(error='El archivo del episodio no está disponible.'), 404
    # Cambiar/reemplazar el original o elegir el horneado invalida el clip sin tocar el hero.
    key = hashlib.sha256(f'{source.resolve()}:{stat.st_size}:{stat.st_mtime_ns}'.encode()).hexdigest()[:32]
    out = _PREVIEW_DIR / f'hover_v2_{key}.mp4'
    if out.is_file():
        return jsonify(status='ready', url=f'/api/anime/preview_file/{out.name}')
    with _lock:
        if key in _failures and time.monotonic() - _failures[key] < 60:
            return jsonify(error='No se pudo preparar la vista previa. Puedes reintentarlo más tarde.'), 502
        if _active:
            return jsonify(status='generating' if _active == key else 'busy'), 202
        # ponytail: un trabajador sin cola; el hover aún vigente reintenta cuando queda libre.
        _active = key
        try:
            threading.Thread(target=_generate, args=(str(source), key, out), daemon=True).start()
        except Exception as error:
            _active = None
            record_error('anime_hover', error, op='start')
            return jsonify(error='No se pudo iniciar la vista previa.'), 503
    return jsonify(status='generating'), 202

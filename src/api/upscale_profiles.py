"""Preferencias por obra; consultar o guardar nunca toca el trabajador GPU."""
from pathlib import Path
from threading import RLock

from flask import Blueprint, jsonify, request

from api.runtime import manga_dir, read_json_safe, write_json_atomic

upscale_profiles_bp = Blueprint('upscale_profiles', __name__)
_lock = RLock()


def _path():
    return Path(manga_dir()) / 'upscale_profiles.json'


def _read(path=None):
    path = path if path is not None else _path()
    if not path.exists():
        return {}
    value = read_json_safe(path, default=None, component='upscale')
    if not isinstance(value, dict) or any(not isinstance(v, dict) for v in value.values()):
        raise OSError('No se pudieron leer los perfiles de escalado. Restaura su copia de seguridad.')
    return value


def get_profile(title):
    with _lock:
        profile = _read().get(title)
        return dict(profile) if profile is not None else None


def _validate(settings, *, color=False):
    from api.upscale import MODEL_REGISTRY
    if type(settings.get('eco')) is not bool:
        raise ValueError('El modo eco debe ser verdadero o falso')
    key = settings.get('color_model' if color else 'model')
    cfg = MODEL_REGISTRY.get(key) if isinstance(key, str) else None
    if not cfg or (color and not cfg.get('color')):
        raise ValueError('Selecciona un modelo a color válido' if color else 'Selecciona un modelo válido')
    weights = cfg.get('models') or []
    if not weights or not all(Path(m['file']).is_file() for m in weights):
        raise ValueError(f'El modelo {cfg["label"]} no está instalado')


def job_settings(title, data, default_model, *, color=False):
    from api.upscale import MODEL_REGISTRY
    profile = get_profile(title)
    settings = profile if profile is not None else {
        'model': default_model,
        'color_model': data.get('model') or next((k for k, v in MODEL_REGISTRY.items() if v.get('color')), None),
        'eco': data.get('mode') == 'eco' if data.get('mode') else bool(data.get('eco', False)),
    }
    _validate(settings, color=color)
    return settings


def rename_profile(old, new):
    with _lock:
        path = _path()
        profiles = _read(path)
        if old in profiles:
            profiles[new] = profiles.pop(old)
            write_json_atomic(path, profiles, indent=2, keep_backup=True)


def _canonical_title(title):
    from api.roots import series_titles
    from api.manga_covers import tracked_entry
    if not isinstance(title, str) or not title.strip() or len(title) > 255:
        return None
    for name in series_titles():
        if name.casefold() == title.casefold():
            return name
    entry = tracked_entry(title)
    return (entry.get('title') or entry.get('name')) if entry else None


@upscale_profiles_bp.route('/profile', methods=['GET', 'POST', 'DELETE'])
def profile():
    try:
        title = _canonical_title(request.args.get('title'))
        if title is None:
            return jsonify(error='Manga no encontrado en esta biblioteca'), 404
        with _lock:
            path = _path()
            profiles = _read(path)
            if request.method == 'POST':
                data = request.get_json(silent=True)
                if not isinstance(data, dict):
                    raise ValueError('Configuración de escalado no válida')
                settings = {key: data.get(key) for key in ('model', 'color_model', 'eco')}
                _validate(settings)
                if settings['color_model'] is not None:
                    _validate(settings, color=True)
                profiles[title] = settings
            elif request.method == 'DELETE':
                profiles.pop(title, None)
            if request.method != 'GET':
                write_json_atomic(path, profiles, indent=2, keep_backup=True)
            return jsonify(profile=profiles.get(title))
    except ValueError as error:
        return jsonify(error=str(error)), 400
    except OSError as error:
        return jsonify(error=str(error)), 500

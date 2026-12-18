"""Local translation preferences; credentials remain in the existing secret store."""
import os
import re
import shutil
import subprocess
import threading
from pathlib import Path

from flask import Blueprint, jsonify, request
from api.config_store import get_secret, set_secrets

translation_bp = Blueprint('translation', __name__)
DEFAULT_PROMPT = Path(__file__).with_name('prompts').joinpath('subtitle_translation.txt').read_text(encoding='utf-8')
DEFAULTS = {'provider': 'codex', 'codex_model': 'gpt-6-luna', 'cohere_model': 'north-small-translate-1.0',
            'prompt': DEFAULT_PROMPT, 'glossary': ''}
KEYS = {k: 'SUB_TRANSLATION_' + k.upper() for k in DEFAULTS}
_LOGIN = {'status': 'idle'}
_LOGIN_LOCK = threading.Lock()


def snapshot():
    values = {k: get_secret(KEYS[k], default) for k, default in DEFAULTS.items()}
    values.update(cohere_key=get_secret('COHERE_API_KEY'), ollama_url=get_secret('OLLAMA_URL', 'http://localhost:11434'),
                  ollama_model=get_secret('OLLAMA_MODEL', 'qwen2.5:14b'),
                  ollama_pause=float(get_secret('OLLAMA_BATCH_PAUSE_SECS', '0')))
    return values


def public_settings():
    s = snapshot()
    return {**{k: s[k] for k in DEFAULTS}, 'default_prompt': DEFAULT_PROMPT,
            'ollama_url': s['ollama_url'], 'ollama_model': s['ollama_model'], 'cohere_key_set': bool(s['cohere_key'])}


def save_settings(data):
    if not isinstance(data, dict):
        raise ValueError('Configuración inválida')
    values = {}
    for k in DEFAULTS:
        if k not in data:
            continue
        value = data[k]
        if not isinstance(value, str):
            raise ValueError('Los ajustes deben ser texto')
        if k == 'provider' and value not in ('codex', 'cohere', 'ollama'):
            raise ValueError('Proveedor no válido')
        if k.endswith('_model') and not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:/-]{0,120}', value):
            raise ValueError('Nombre de modelo no válido')
        if k in ('prompt', 'glossary') and len(value) > 16000:
            raise ValueError('El prompt y el glosario admiten hasta 16.000 caracteres cada uno')
        values[KEYS[k]] = value.strip() if k != 'prompt' else value
    for k in ('COHERE_API_KEY', 'OLLAMA_URL', 'OLLAMA_MODEL'):
        if k in data:
            if not isinstance(data[k], str) or len(data[k]) > 2000:
                raise ValueError('Valor de conexión no válido')
            values[k] = data[k].strip()
    set_secrets(values)


def codex_environment():
    # Never let an inherited API key silently switch subscription work to paid API usage.
    return {k: v for k, v in os.environ.items() if not k.upper().endswith(('_KEY', '_TOKEN', '_PASSWORD', '_SECRET'))}


def codex_status():
    binary = shutil.which('codex')
    if not binary:
        return {'installed': False, 'connected': False, 'message': 'Instala Codex CLI en el equipo donde se ejecuta AniManga.'}
    try:
        result = subprocess.run([binary, 'login', 'status'], capture_output=True, text=True, timeout=10, env=codex_environment())
        connected = result.returncode == 0 and 'chatgpt' in (result.stdout + result.stderr).lower()
        return {'installed': True, 'connected': connected, 'message': 'Sesión ChatGPT conectada' if connected else 'Conecta una cuenta de ChatGPT; una API key no utiliza tu suscripción.'}
    except (OSError, subprocess.TimeoutExpired):
        return {'installed': True, 'connected': False, 'message': 'No se pudo comprobar Codex. Vuelve a intentarlo.'}


def _login_worker():
    global _LOGIN
    try:
        with subprocess.Popen([shutil.which('codex'), 'login', '--device-auth'], stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, text=True, env=codex_environment()) as proc:
            def timeout():
                if proc.poll() is None:
                    proc.terminate()
            timer = threading.Timer(600, timeout)
            timer.start()
            try:
                for line in proc.stdout:
                    clean = re.sub(r'\x1b\[[0-9;]*m', '', line)
                    code = re.search(r'\b[A-Z0-9]{4,6}-[A-Z0-9]{4,6}\b', clean)
                    if code:
                        with _LOGIN_LOCK:
                            _LOGIN.update(code=code.group(), url='https://auth.openai.com/codex/device')
                proc.wait(timeout=5)
            finally:
                timer.cancel()
        with _LOGIN_LOCK:
            _LOGIN = {'status': 'done' if proc.returncode == 0 else 'error'}
    except (OSError, subprocess.TimeoutExpired):
        with _LOGIN_LOCK:
            _LOGIN = {'status': 'error'}


@translation_bp.before_request
def local_settings_only():
    from api.auth import peticion_local
    if not peticion_local():
        return jsonify(error='Configura la traducción desde el equipo de AniManga.'), 403


@translation_bp.route('/settings', methods=['GET', 'POST'])
def settings():
    if request.method == 'POST':
        try:
            save_settings(request.get_json(silent=True))
        except ValueError as error:
            return jsonify(error=str(error)), 400
    return jsonify(public_settings())


@translation_bp.get('/session')
def session_status():
    with _LOGIN_LOCK:
        login = dict(_LOGIN)
    return jsonify({**codex_status(), 'login': login})


@translation_bp.post('/login')
def login():
    global _LOGIN
    if not shutil.which('codex'):
        return jsonify(error='Instala Codex CLI antes de conectar tu suscripción.'), 400
    if codex_status()['connected']:
        return jsonify(status='done')
    with _LOGIN_LOCK:
        if _LOGIN.get('status') != 'waiting':
            _LOGIN = {'status': 'waiting'}
            threading.Thread(target=_login_worker, daemon=True).start()
    return jsonify(status='waiting')


def provider_info(settings=None):
    s = settings or snapshot()
    key = {'codex': 'codex_model', 'cohere': 'cohere_model', 'ollama': 'ollama_model'}[s['provider']]
    return {'provider': s['provider'], 'model': s[key],
            'label': {'codex': 'ChatGPT · Luna Max' if s.get('codex_model') == 'gpt-6-luna' else 'ChatGPT · Codex', 'cohere': 'Cohere', 'ollama': 'Ollama local'}[s['provider']]}


_TEST = {'status': 'idle'}
_TEST_LOCK = threading.Lock()


def _run_test(texts, settings):
    from contextlib import nullcontext
    from api import subtitle as S
    from api.subtitle_translation import translate
    try:
        with S._OLLAMA_JOB_LOCK if settings['provider'] == 'ollama' else nullcontext():
            try:
                translated = translate(texts, settings=settings,
                    progress=lambda done, total: _TEST.update(done=done, total=total))
                _TEST.update(status='done', lines=[{'source': a, 'translation': b} for a, b in zip(texts, translated)])
            finally:
                if settings['provider'] == 'ollama':
                    S._ollama_unload(settings)
    except Exception as error:
        _TEST.update(status='error', error=str(error))


@translation_bp.route('/test', methods=['GET', 'POST'])
def test_translation():
    if request.method == 'POST':
        from api.translation_providers import ensure_ready
        body = request.get_json(silent=True) or {}
        text = body.get('text', '')
        if not isinstance(text, str) or not text.strip() or len(text) > 1000 or len(text.splitlines()) > 8:
            return jsonify(error='La prueba admite entre una y ocho líneas, hasta 1.000 caracteres.'), 400
        settings = snapshot()
        try:
            ensure_ready(settings)
        except ValueError as error:
            return jsonify(error=str(error)), 400
        with _TEST_LOCK:
            if _TEST['status'] == 'running':
                return jsonify(error='Ya hay una prueba en curso.'), 409
            _TEST.clear()
            _TEST.update(status='running', **provider_info(settings))
            threading.Thread(target=_run_test, args=(text.splitlines(), settings), daemon=True).start()
    return jsonify(dict(_TEST))

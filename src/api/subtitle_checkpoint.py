"""Private, atomic recovery of validated translation blocks; never stores credentials."""
import hashlib
import json
import threading

from api.runtime import DATA_ROOT, write_json_atomic
from api.observability import record_error

ROOT = DATA_ROOT / 'subtitle_checkpoints'
_LOCK = threading.RLock()
_FIELDS = ('provider', 'prompt', 'glossary', 'codex_model', 'cohere_model', 'ollama_model', 'ollama_url')


class Checkpoint:
    def __init__(self, texts, styles, timings, settings, language):
        identity = [1, texts, styles, timings, language, {k: settings.get(k) for k in _FIELDS}]
        digest = hashlib.sha256(json.dumps(identity, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        self.path = ROOT / (digest + '.json')

    def _read(self):
        try:
            data = json.loads(self.path.read_text())
            return data if isinstance(data, dict) else {}
        except FileNotFoundError:
            return {}
        except (OSError, ValueError) as exc:
            record_error('subtitle', exc, op='checkpoint_read')
            return {}

    def get(self, part):
        key = ','.join(str(r['id']) for r in part)
        with _LOCK:
            values = self._read().get(key)
        if not isinstance(values, dict) or set(values) != {str(r['id']) for r in part}:
            return None
        if not all(isinstance(v, str) for v in values.values()):
            return None
        return {int(k): v for k, v in values.items()}

    def save(self, part, values):
        key = ','.join(str(r['id']) for r in part)
        with _LOCK:
            data = self._read()
            data[key] = {str(k): v for k, v in values.items()}
            self.path.parent.mkdir(parents=True, exist_ok=True)
            write_json_atomic(self.path, data)

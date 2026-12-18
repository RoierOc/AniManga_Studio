"""Local, precomputed model comparisons; never runs inference on a request."""
import re
from api.runtime import PROJECT_ROOT

PREVIEW_DIR = PROJECT_ROOT / 'data' / 'model-previews' / 'ui'


def preview_path(key, view, side):
    if not re.fullmatch(r'[A-Za-z0-9_-]+', key) or view not in ('detail', 'page') or side not in ('before', 'after'):
        return None
    root = PREVIEW_DIR.resolve()
    path = (root / f'{key}-{view}-{side}.webp').resolve()
    return path if path.is_relative_to(root) and path.is_file() else None


def preview_catalog(registry):
    result = {}
    for key in registry:
        paths = {(view, side): preview_path(key, view, side) for view in ('detail', 'page') for side in ('before', 'after')}
        if not all(paths.values()):
            continue
        revision = max(path.stat().st_mtime_ns for path in paths.values())
        result[key] = {view: {side: f'/api/upscale/preview/{key}/{view}/{side}?v={revision}' for side in ('before', 'after')} for view in ('detail', 'page')}
    return result

"""Portada de biblioteca con respaldo oficial y caché compartida por PC y móvil."""
import hashlib
import io
from urllib.parse import quote, urlparse

from PIL import Image

from api import imgproxy, runtime


def tracked_entry(title):
    from api.mangadex import load_local_library
    return next((row for row in load_local_library()
                 if (row.get('title') or row.get('name') or '').strip().casefold() == title.strip().casefold()), {})


def cover_url(title, primary, al_id=None):
    revision = hashlib.sha256(f'{primary or ""}|{al_id or ""}'.encode()).hexdigest()[:12]
    return f'/api/library/thumb/{quote(title, safe="")}?v={revision}'


def valid_cover(raw):
    try:
        with Image.open(io.BytesIO(raw)) as image:
            image.verify()
        return True
    except (OSError, ValueError, SyntaxError):
        return False


def remote_cover(title, primary=None):
    from api.anilist import cover_by_al_id
    from api.library_overview import _identity
    from api.library import _remote_cover_url

    entry = tracked_entry(title)
    primary = primary or entry.get('cover')
    al_id = entry.get('al_id') or _identity(title).get('al_id')
    key = f'{runtime.get_library_mode()}:{title}:{primary or ""}:{al_id or ""}'
    chosen = runtime.cache_get('manga_cover_fallback', key, 86400)

    def fetch(url):
        parsed = urlparse(url or '')
        if parsed.scheme not in ('http', 'https') or parsed.netloc.lower() not in imgproxy._ALLOWED_HOSTS:
            return None
        path = imgproxy._fetch_and_cache(url)
        if path is not None:
            try:
                if valid_cover(path.read_bytes()):
                    runtime.cache_set('manga_cover_fallback', key, url, ttl=86400)
                    return path
            except OSError:
                pass
        return None

    for url in dict.fromkeys((chosen, primary)):
        if url:
            path = fetch(url)
            if path is not None:
                return path
    # La identidad conocida evita buscar por un título ambiguo y traer otra obra.
    official = cover_by_al_id(al_id) if al_id else _remote_cover_url(title)
    return fetch(official) if official else None

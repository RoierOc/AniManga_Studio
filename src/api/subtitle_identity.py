"""Verified title aliases and work identity for external subtitle searches."""
import re
import threading
import unicodedata

from api.observability import record_error
from api.runtime import cache_get, cache_set

_lock = threading.Lock()
_TTL = 7 * 86400


def normalized(value):
    text = unicodedata.normalize('NFKD', str(value or '')).casefold()
    return ' '.join(re.findall(r'[^\W_]+', ''.join(c for c in text if not unicodedata.combining(c))))


def unique_titles(values):
    result, seen = [], set()
    for value in values:
        if not isinstance(value, str):
            continue
        key = normalized(value)
        if key and key not in seen:
            seen.add(key)
            result.append(value.strip())
    return result


def title_matches(titles, *candidates):
    candidates = [normalized(candidate) for candidate in candidates if candidate]
    for title in titles:
        alias = normalized(title)
        if not alias:
            continue
        for candidate in candidates:
            if candidate == alias:
                return True
            # Short aliases are ambiguous: "Liz" must not match "Liz and Dick".
            if len(alias.split()) > 1 and f' {alias} ' in f' {candidate} ':
                return True
    return False


def anime_titles(entry):
    local = [entry.get(field) for field in ('title', 'title_romaji', 'title_english', 'title_es', 'title_native')]
    local.extend(entry.get('synonyms') or [])
    al_id = entry.get('al_id')
    if not al_id:
        return unique_titles(local)
    key = str(al_id)
    with _lock:
        aliases = cache_get('subtitle_aliases', key, _TTL)
        if aliases is None:
            from api.anilist import _ql
            data = _ql('''query($id:Int!){Media(id:$id,type:ANIME){
                title{english romaji native} synonyms}}''', {'id': int(al_id)})
            media = data.get('Media')
            if not media:
                record_error('subtitle', RuntimeError('No se pudieron ampliar los títulos verificados de AniList'), op='title_aliases', al_id=al_id)
                return unique_titles(local)
            title = media.get('title') or {}
            aliases = unique_titles([title.get('english'), title.get('romaji'), title.get('native'), *(media.get('synonyms') or [])])
            cache_set('subtitle_aliases', key, aliases, ttl=_TTL)
    return unique_titles([*local, *aliases])


def search_episode(anime_id, episode, ep_type='episode', format_=''):
    if anime_id:
        from api.anime import _lib_read
        format_ = (_lib_read().get(str(anime_id)) or {}).get('format') or format_
    return 0 if ep_type == 'special' or str(format_).upper() == 'MOVIE' else episode

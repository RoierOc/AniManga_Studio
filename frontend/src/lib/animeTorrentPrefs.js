// Sólo preferencias de búsqueda: nunca inicia ni modifica una descarga.
export const TORRENT_PREF_DEFAULTS = Object.freeze({ lang: 'all', quality: '', group: '' })

function key(anime, hidden) {
  if (!anime) return ''
  const identity = anime.al_id ? `al:${anime.al_id}` : anime.mal_id ? `mal:${anime.mal_id}`
    : anime.id ? `local:${anime.id}` : `title:${String(anime.title_romaji || anime.title || '').trim().toLowerCase()}`
  if (identity === 'title:') return ''
  return `anime-torrent-prefs-v1:${hidden ? 'hidden' : 'normal'}:${identity}`
}

function normalize(value) {
  return {
    lang: ['all', 'esp', 'eng', 'other'].includes(value?.lang) ? value.lang : 'all',
    quality: typeof value?.quality === 'string' ? value.quality.slice(0, 32) : '',
    group: typeof value?.group === 'string' ? value.group.slice(0, 120) : '',
  }
}

export function readTorrentPrefs(anime, hidden = false, storage = globalThis.localStorage) {
  try {
    const name = key(anime, hidden)
    return name ? normalize(JSON.parse(storage?.getItem(name) || '{}')) : { ...TORRENT_PREF_DEFAULTS }
  } catch (_) { return { ...TORRENT_PREF_DEFAULTS } }
}

export function writeTorrentPrefs(anime, value, hidden = false, storage = globalThis.localStorage) {
  try {
    const name = key(anime, hidden)
    if (!name || !storage?.setItem) return false
    storage.setItem(name, JSON.stringify(normalize(value)))
    return true
  } catch (_) { return false }
}

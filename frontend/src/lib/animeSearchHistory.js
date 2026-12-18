const storageKey = hidden => `anime-search-history-v1:${hidden ? 'hidden' : 'normal'}`

export function cleanSearchHistory(entries) {
  const seen = new Set()
  return (Array.isArray(entries) ? entries : []).filter(entry => {
    if (typeof entry !== 'string' || entry.trim().length < 2 || entry.length > 200) return false
    const key = entry.trim().toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 10).map(entry => entry.trim())
}

export function readAnimeSearchHistory(hidden = false, storage = globalThis.localStorage) {
  try { return cleanSearchHistory(JSON.parse(storage?.getItem(storageKey(hidden)) || '[]')) }
  catch (_) { return [] }
}

export function writeAnimeSearchHistory(entries, hidden = false, storage = globalThis.localStorage) {
  try {
    if (!storage?.setItem) return false
    storage.setItem(storageKey(hidden), JSON.stringify(cleanSearchHistory(entries)))
    return true
  } catch (_) { return false }
}

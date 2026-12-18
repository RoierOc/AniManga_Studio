import { api } from '@/lib/api'

const KEY = 'animanga-counterparts-v1'
const TTL = 7 * 86400000
const requests = new Map()

export function readCounterpart(key) {
  try {
    const entry = JSON.parse(localStorage.getItem(KEY) || '{}')[key]
    return entry && Date.now() - entry.ts < TTL ? entry.data : null
  } catch { return null }
}

export function loadCounterpart(key, path) {
  if (requests.has(key)) return requests.get(key)
  const request = api.get(path).then(data => {
    try {
      const entries = JSON.parse(localStorage.getItem(KEY) || '{}')
      entries[key] = { ts: Date.now(), data }
      const recent = Object.entries(entries).filter(([, entry]) => Date.now() - entry.ts < TTL)
        .sort((a, b) => b[1].ts - a[1].ts).slice(0, 200)
      localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(recent)))
    } catch { /* La caché opcional no debe impedir mostrar los resultados. */ }
    return data
  }).finally(() => requests.delete(key))
  requests.set(key, request)
  return request
}

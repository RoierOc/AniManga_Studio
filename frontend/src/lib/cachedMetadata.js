import { api } from '@/lib/api'

const values = new Map()
const flights = new Map()
export function loadMetadata(path) {
  const cached = values.get(path)
  if (cached && Date.now() - cached.ts < 7 * 86400000) return Promise.resolve(cached.data)
  if (flights.has(path)) return flights.get(path)
  const pending = api.get(path).then(data => {
    if (!Object.keys(data.errors || {}).length) {
      if (values.size >= 200) values.delete(values.keys().next().value)
      values.set(path, { data, ts: Date.now() })
    }
    return data
  }).finally(() => flights.delete(path))
  flights.set(path, pending)
  return pending
}

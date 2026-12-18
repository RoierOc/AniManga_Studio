const keys = values => [...new Set(values.filter(v => String(v).trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0).map(v => String(Number(v))))]

export function unreadMangaUpdates(item, progress) {
  const available = keys(item.available_chapters || []).sort((a, b) => Number(a) - Number(b))
  if (!available.length || progress?.deleted_ts) return []
  const marks = progress ? Object.keys(progress.read || {}).filter(ch => progress.read[ch]) : item.read_chapters || []
  const read = new Set(keys(marks))
  const frontier = available.filter(ch => read.has(ch)).at(-1)
  if (frontier == null) return []
  const count = available.filter(ch => Number(ch) <= Number(frontier)).length
  const caughtUp = read.has(available.at(-1)) || (item.follow_anchor != null && read.has(String(Number(item.follow_anchor))))
  if (count * 10 <= available.length * 7 && !caughtUp) return []
  return available.filter(ch => Number(ch) > Number(frontier))
}

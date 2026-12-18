export function groupAnimeDownloads(rows) {
  const groups = new Map()
  for (const row of rows) {
    const title = row.anime?.title || row.r.title
    const key = JSON.stringify([row.anime?.id || title.toLowerCase(), row.r.season ?? null])
    if (!groups.has(key)) groups.set(key, { key, title, season: row.r.season,
      cover: row.cover || '', rows: [], speed: 0, active: 0, size: 0, downloaded: 0, progress: null })
    const group = groups.get(key)
    const size = Math.max(0, Number(row.t.size) || 0)
    const progress = Math.max(0, Math.min(100, Number(row.t.progress) || 0))
    group.size += size
    group.downloaded += size * progress / 100
    group.progress = group.size ? Math.round(group.downloaded / group.size * 100) : null
    group.rows.push(row)
    group.speed += Number(row.t.dlspeed) || 0
    if (row.t.progress < 100) group.active++
  }
  return [...groups.values()]
}

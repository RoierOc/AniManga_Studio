export function seasonQueries(aliases) {
  const queries = new Set()
  for (const alias of aliases) {
    const match = alias.match(/^(.+?)\s+(?:(\d{1,2})(?:st|nd|rd|th)\s+Season|Season\s+(\d{1,2})|S(\d{1,2})|(\d{1,2}))$/i)
    if (!match || /\b(?:Part|Cour|Vol(?:ume)?)$/i.test(match[1])) continue
    const season = Number(match[2] || match[3] || match[4] || match[5])
    if (!season) continue
    for (const suffix of [String(season), `S${season}`, `S${String(season).padStart(2, '0')}`]) {
      const query = `${match[1]} ${suffix}`
      if (!aliases.some(a => a.toLowerCase() === query.toLowerCase())) queries.add(query)
    }
  }
  return [...queries]
}

export async function inspectTorrentContent(rows, { get, update, signal, progress = () => {} }) {
  if (signal?.aborted) return
  const candidates = rows.filter(row => row.episode <= 0 && row.content_status !== 'verified')
    .map(row => ({ row, id: row.torrent_url?.match(/^https:\/\/(?:nyaa\.si|nyaa\.land)\/download\/(\d+)\.torrent$/)?.[1] }))
    .filter(({ row, id }) => id && /^[a-f\d]{40}$/i.test(row.info_hash || ''))
    .sort((a, b) => b.row.seeders - a.row.seeders)
  const total = candidates.length
  let done = 0, failed = 0
  progress({ done, total, failed })
  async function worker() {
    while (!signal?.aborted && candidates.length) {
      const { row, id } = candidates.shift()
      try {
        const content = await get(`/api/anime/torrents/inspect/${id}?hash=${row.info_hash}`, { signal })
        if (signal?.aborted) return
        const patch = { content_kind: content.kind, content_status: 'verified',
          video_count: content.video_count, episode_count: content.episode_count }
        if (content.kind === 'batch' || content.kind === 'package') patch.episode = 0
        else if (content.kind === 'episode') patch.episode = content.episode ?? -1
        else patch.episode = -1
        update(row, patch)
      } catch (_) {
        if (!signal?.aborted) {
          failed++
          update(row, { content_status: 'unavailable' })
        }
      } finally {
        if (!signal?.aborted) progress({ done: ++done, total, failed })
      }
    }
  }
  await Promise.all([worker(), worker()])
}

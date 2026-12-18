export function taskOutcome(kind, status, raw) {
  if (kind === 'subtitle_batch') {
    const items = raw.items || [], completed = items.filter(i => ['done','skipped'].includes(i.status)).length
    const failed = items.filter(i => i.status === 'error')
    const failedEpisodes = failed.filter(i => i.anime_id || (i.series_id && i.episode_id))
      .map(i => ({
        animeId: i.anime_id, episode: i.episode, episodeKey: i.episode_key, epType: i.ep_type,
        seriesId: i.series_id, episodeId: i.episode_id, season: i.season,
      }))
    return { completed, total: items.length || Number(raw.total) || 0, unit: 'episodios',
      failed: failed.map(i => `E${i.episode}: ${i.message || 'Error'}`), failedEpisodes,
      retry: raw.can_retry ? 'pending' : null }
  }
  const total = Number(raw.lines_total ?? raw.total ?? raw.chapterTotal) || 0
  const completed = status === 'done' ? total : Math.min(total, Math.max(0, Number(raw.lines_done ?? raw.progress ?? raw.current ?? (raw.chapterTotal ? Math.max(0, (raw.chapterDone || 0) - 1) : 0)) || 0))
  return { total, completed, unit: raw.lines_total ? 'líneas' : raw.chapterTotal ? 'capítulos' : 'elementos', failed: [],
    retry: kind === 'export' && ['error','cancelled'].includes(status) ? 'export' : null }
}

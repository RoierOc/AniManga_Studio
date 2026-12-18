// Mantener los identificadores numéricos de la primera temporada para lotes antiguos.
export function subtitleBatchKey(item) {
  const raw = item.episode_key || item.episode
  const episode = typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : raw
  return Number(item.season) > 1 ? `${Number(item.season)}:${episode}` : episode
}

export function subtitleBatchLabel(item) {
  if (item.ep_type === 'special' || String(item.episode_key || '').startsWith('sp')) return `Extra ${item.episode}`
  return `${item.season > 1 ? `T${item.season} · ` : ''}E${String(item.episode).padStart(2, '0')}`
}

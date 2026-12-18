const LABELS = { PREQUEL: 'Precuela', SEQUEL: 'Secuela', PARENT: 'Obra principal', SIDE_STORY: 'Historia paralela', ALTERNATIVE: 'Alternativa', SPIN_OFF: 'Derivado' }
const REVERSE = { PREQUEL: 'Secuela', SEQUEL: 'Precuela', PARENT: 'Historia paralela', SIDE_STORY: 'Obra principal', SPIN_OFF: 'Obra principal', ALTERNATIVE: 'Alternativa' }

export function franchiseLane(item, links) {
  if (item.format === 'MOVIE') return 'films'
  if (links.some(link => link.to === item.al_id && ['SIDE_STORY', 'SPIN_OFF'].includes(link.type))) return 'extras'
  return ['TV', 'TV_SHORT', 'ONA'].includes(item.format) ? 'series' : 'extras'
}

export function franchiseConnections(id, links, items) {
  const related = new Map()
  for (const link of links) {
    if (link.from !== id && link.to !== id) continue
    const otherId = link.from === id ? link.to : link.from
    const other = items.find(item => item.al_id === otherId)
    if (!other || otherId === id) continue
    if (!related.has(otherId) || link.from === id)
      related.set(otherId, { id: otherId, title: other.title, label: (link.from === id ? LABELS : REVERSE)[link.type] || 'Relacionada' })
  }
  return [...related.values()]
}

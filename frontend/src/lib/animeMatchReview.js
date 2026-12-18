export function matchFor(file, edits) {
  return { episode: file.episode ?? null, season: file.season ?? null, ep_type: file.ep_type || 'episode', ...edits[String(file.id)] }
}

export function numberingOffset(files, selected, edits, first, last, start) {
  if (![first, last, start].every(Number.isInteger) || first < 1 || last < first || start < 1 || start + last - first > 9999) {
    throw new Error('Revisa el rango y el primer episodio de la nueva numeración')
  }
  const next = { ...edits }
  for (const file of files) {
    const row = matchFor(file, edits)
    if (selected.includes(file.id) && row.ep_type === 'episode' && row.episode >= first && row.episode <= last) {
      next[file.id] = { ...row, episode: row.episode + start - first }
    }
  }
  return next
}

export function matchIssues(files, selected, edits) {
  const issues = {}, slots = new Map()
  for (const file of files) {
    if (!selected.includes(file.id) || !file.is_video) continue
    const row = matchFor(file, edits)
    if (!Number.isInteger(row.episode) || row.episode < 1 || row.episode > 9999) issues[file.id] = 'Indica el episodio'
    else if (row.season != null && (!Number.isInteger(row.season) || row.season < 1 || row.season > 99)) issues[file.id] = 'Revisa la temporada'
    else {
      const key = `${row.ep_type}:${row.season ?? ''}:${row.episode}`
      if (slots.has(key)) issues[file.id] = issues[slots.get(key)] = 'Asociación duplicada'
      else slots.set(key, file.id)
    }
  }
  return issues
}

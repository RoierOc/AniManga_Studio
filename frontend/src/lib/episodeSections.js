// These labels organize already-classified specials; they never renumber or reclassify files.
export function specialEpisodeSections(episodes) {
  const groups = new Map()
  for (const episode of episodes) {
    const title = episode.title || episode.filename || ''
    const label = /\b(?:OVA|OAD)\b/i.test(title) ? 'OVA y OAD'
      : /\b(?:movie|película|pelicula)\b/i.test(title) ? 'Películas' : 'Especiales y extras'
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label).push(episode)
  }
  return [...groups].map(([label, items]) => ({ label, items }))
}

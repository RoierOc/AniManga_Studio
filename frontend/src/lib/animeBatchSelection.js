import { matchIssues } from './animeMatchReview'

export function batchFolders(files) {
  const groups = new Map()
  for (const file of files) {
    const name = file.name.replaceAll('\\', '/').split('/').slice(0, -1).join('/') || 'Archivos'
    if (!groups.has(name)) groups.set(name, { name, files: [] })
    groups.get(name).files.push(file)
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
}

export function batchMatches(files, selected, total) {
  const assigned = new Map(files.filter(file => file.assigned).map(file => [file.id, file]))
  files = files.map(file => ({ ...file, season: file.source_season ?? file.season, episode: file.source_episode ?? file.episode, ep_type: file.source_ep_type ?? file.ep_type }))
  const videos = files.filter(file => selected.includes(file.id) && file.is_video)
  const seasons = new Set(videos.map(file => file.season ?? null))
  if (seasons.size > 1) throw new Error('Selecciona una sola temporada para esta ficha. Añade las demás desde sus propias fichas.')
  const season = videos[0]?.season ?? null
  const regular = files.filter(file => file.is_video && (file.season ?? null) === season && (file.ep_type || 'episode') === 'episode')
  const numbers = regular.map(file => file.episode).sort((a, b) => a - b)
  const offset = total > 0 && numbers.length === total && numbers[0] > total &&
    numbers.every((number, index) => number === numbers[0] + index) ? numbers[0] - 1 : 0
  const matches = Object.fromEntries(videos.map(source => {
    const file = assigned.get(source.id) || source
    return [file.id, {
      season: assigned.has(file.id) ? file.season ?? null : null,
      episode: file.episode == null ? null : file.episode - (assigned.has(file.id) || file.ep_type === 'special' ? 0 : offset),
      ep_type: file.ep_type || 'episode',
    }]
  }))
  const issues = matchIssues(files, selected, matches)
  if (Object.keys(issues).length) {
    const error = new Error('Revisa los archivos señalados: hay archivos sin un número claro o repetidos.')
    error.issues = issues
    throw error
  }
  return matches
}

const id = value => value == null || value === '' || String(value) === '0' ? '' : String(value)
const titles = work => [work.title, work.name, work.title_romaji, work.title_english, ...(work.synonyms || [])]
  .flatMap(value => value && typeof value === 'object' ? Object.values(value) : [value])
  .filter(value => typeof value === 'string')
  .map(value => value.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, ''))
  .filter(Boolean)

export function recommendationsOutsideLibrary(items, library) {
  const owned = library.map(work => ({
    al: id(work.al_id || work.ids?.anilist), mal: id(work.mal_id || work.ids?.mal), titles: new Set(titles(work)),
  }))
  return items.filter(work => {
    const al = id(work.al_id || work.ids?.anilist), mal = id(work.mal_id || work.ids?.mal)
    const names = titles(work)
    return !owned.some(other => {
      if ((al && al === other.al) || (mal && mal === other.mal)) return true
      // IDs distintos identifican obras distintas aunque compartan título.
      if ((al && other.al) || (mal && other.mal)) return false
      return names.some(name => other.titles.has(name))
    })
  })
}

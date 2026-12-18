// Navigation context only: never replay downloads, playback or library mutations.
const FIELDS = [
  'torrentAnime', 'targetEp', 'torrentQuery', 'torrentVariants', 'torrentAllVariants', 'torrentCategory', 'flt', 'torrents', 'epFetch',
  'exploreLoading', 'seasonalLoading', 'searchLoading', 'searchQuery', 'searchResults', 'searchCompleted', 'searchError',
  'explore', 'exploreSort', 'exploreGenres', 'exploreReference', 'exploreShorter', 'exploreExcludedGenres', 'exploreTags', 'exploreTagRank', 'exploreExcludedTags', 'exploreStatus', 'exploreYearFrom', 'exploreYearTo', 'exploreMinScore', 'exploreEpisodeLimit', 'exploreFormat', 'explorePage', 'exploreHasNext',
  'season', 'year', 'seasonSort', 'seasonal',
  'stackBrowse', 'stackBrowseMeta', 'stackBrowseAnime', 'stackBrowseState',
  'tagBrowse', 'tagBrowseSource', 'tagBrowseRank', 'tagBrowseAnime', 'tagBrowseState',
]
export function animeNavigationSnapshot(store) {
  return Object.fromEntries(FIELDS.filter(key => store[key] !== undefined).map(key => [key, store[key]]))
}
export function restoreAnimeNavigation(store, context) {
  for (const key of FIELDS) if (Object.hasOwn(context, key)) store[key] = context[key]
  store.epFetch = Object.fromEntries(Object.entries(store.epFetch || {}).filter(([, state]) => state !== 'loading'))
  store.exploreLoading = false; store.seasonalLoading = false; store.searchLoading = false
}

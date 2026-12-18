import { api } from '@/lib/api'
import { buildSimilarityReference } from '@/lib/animeSimilarity'
import { vtGo } from '@/lib/vt'
import { useUiStore } from './ui'

const seasonalFlights = new WeakMap()
const exploreFlights = new WeakMap()
const airingFlights = new WeakMap()
const airingFreshness = new WeakMap()
function airingKey(store) {
  return [useUiStore().hiddenModeActive, ...store.library.map(a => a.al_id)].join(':')
}
const genreFlights = new WeakMap()

export function invalidateDiscoveryNavigation(store) {
  for (const flights of [seasonalFlights, exploreFlights, airingFlights, genreFlights]) flights.delete(store)
  airingFreshness.delete(store)
  store._searchReqId++
  clearTimeout(store._searchTimer)
}

function latestRequest(flights, store, key, run, onStart = () => {}, onFinish = () => {}) {
  const active = flights.get(store)
  if (active?.key === key) return active.promise

  const entry = { key, promise: null }
  flights.set(store, entry)
  onStart()
  entry.promise = (async () => {
    try { return await run(() => flights.get(store) === entry) }
    finally {
      if (flights.get(store) === entry) {
        onFinish()
        flights.delete(store)
      }
    }
  })()
  return entry.promise
}

export const animeDiscoveryActions = {
  async findSimilar(anime) {
    if (!anime?.al_id || this.similarityLoading) return
    this.similarityLoading = true
    try {
      await this.loadTags(anime)
      const reference = buildSimilarityReference(anime, this.tags[anime.al_id] || [])
      await vtGo(() => {
        this._resetDetail()
        this.exploreReference = reference
        this.exploreGenres = reference.tags.length ? [] : reference.genres.slice(0, 1)
        this.exploreTags = reference.tags.slice(0, 1).map(tag => tag.name)
        this.exploreExcludedTags = []; this.exploreExcludedGenres = []
        this.exploreShorter = false; this.exploreTagRank = 60
        this.exploreMinScore = 0; this.exploreYearFrom = 0; this.exploreYearTo = 0
        this.exploreEpisodeLimit = ''; this.exploreStatus = ''; this.exploreFormat = ''
        this.exploreSort = 'score'; this.sub = 'explore'; this.persist()
        useUiStore().pushNav()
      })
      return await this.loadExplore(false)
    } finally { this.similarityLoading = false }
  },
  clearSimilarity() {
    this.exploreReference = null; this.exploreShorter = false
    return this.loadExplore(false)
  },
  async loadAiring() {
    const key = airingKey(this)
    const hidden = useUiStore().hiddenModeActive
    const cached = airingFreshness.get(this)
    if (cached?.key === key && Date.now() < cached.until && !this.airingError) return
    return latestRequest(airingFlights, this, key, async current => {
      airingFreshness.delete(this)
      this.airingError = ''
      try {
        const data = await api.get('/api/anime/airing')
        if (!current()) return
        if (hidden !== useUiStore().hiddenModeActive) return
        this.airing = data || {}
        // Una emisión programada invalida la ventana corta de navegación.
        const now = Date.now()
        let until = now + 60_000
        for (const entry of Object.values(this.airing)) {
          const at = entry?.next_airing_at * 1000
          if (at > now && at < until) until = at
        }
        if (data && key === airingKey(this)) airingFreshness.set(this, { key, until })
      } catch (e) {
        if (current()) this.airingError = e?.body || e?.message || 'No se pudo consultar AniList.'
      }
    }, () => { this.airingLoading = true }, () => { this.airingLoading = false })
  },

  async loadForYou() {
    if (this.forYou.length || this._forYouLoading) return
    this._forYouLoading = true
    try {
      const r = await api.get('/api/for_you/anime')
      if (Array.isArray(r)) { this.forYou = r; this.forYouReason = '' }
      else { this.forYou = r?.items || []; this.forYouReason = r?.reason || '' }
    } catch {
      this.forYou = []
      this.forYouReason = ''
    } finally { this._forYouLoading = false }
  },

  needsAnimeMetadataBackfill() {
    return this.library.some(anime =>
      !anime.banner || !anime.genres?.length || !anime.total_episodes || !anime.cover_xl || !anime.synopsis)
  },

  async loadSeasonal() {
    const params = new URLSearchParams({ sort: this.seasonSort })
    if (this.season) params.set('season', this.season)
    if (this.year) params.set('year', String(this.year))
    const key = params.toString()

    return latestRequest(seasonalFlights, this, key, async current => {
      this.seasonalError = ''
      try {
        const data = await api.get(`/api/anime/seasonal?${params}`)
        if (!current()) return
        this.seasonal = data.results || []
        if (!this.season) this.season = data.season || ''
        if (!this.year) this.year = data.year || 0
      } catch (e) {
        if (!current()) return
        this.seasonal = []
        this.seasonalError = e?.body || e?.message || 'Error desconocido'
      }
    }, () => { this.seasonalLoading = true }, () => { this.seasonalLoading = false })
  },

  seasonNav(dir) {
    const seasons = ['WINTER', 'SPRING', 'SUMMER', 'FALL']
    const index = seasons.indexOf(this.season)
    if (index === -1) return this.loadSeasonal()
    let next = index + dir
    if (next < 0) { next = 3; this.year-- }
    else if (next > 3) { next = 0; this.year++ }
    this.season = seasons[next]
    return this.loadSeasonal()
  },

  isInLibrary(anime) {
    return !!this.findLibraryAnime(anime)
  },
  findLibraryAnime(anime) {
    if (!anime) return false
    return this.library.find(item =>
      (anime.al_id && item.al_id === anime.al_id) ||
      (anime.mal_id && item.mal_id === anime.mal_id) ||
      (anime.title && item.title === anime.title))
  },
  openDiscoveryDetail(anime) {
    const owned = this.findLibraryAnime(anime)
    if (owned) this.openDetail(owned)
    else this.openPreview(anime)
  },

  _exploreSortKey() {
    return { score: 'SCORE_DESC', popularity: 'POPULARITY_DESC', trending: 'TRENDING_DESC', favourites: 'FAVOURITES_DESC', newest: 'START_DATE_DESC' }[this.exploreSort] || 'SCORE_DESC'
  },

  async loadExplore(append = false) {
    if (!append) { this.explorePage = 1; this.explore = []; this.exploreHasNext = false }
    const page = append ? this.explorePage + 1 : 1
    const params = new URLSearchParams({ sort: this._exploreSortKey(), page: String(page) })
    if (this.exploreYearFrom) params.set('year_from', String(this.exploreYearFrom))
    if (this.exploreYearTo) params.set('year_to', String(this.exploreYearTo))
    if (this.exploreMinScore) params.set('min_score', String(this.exploreMinScore))
    if (this.exploreEpisodeLimit) params.set('episode_limit', this.exploreEpisodeLimit)
    if (this.exploreFormat) params.set('format', this.exploreFormat)
    if (this.exploreStatus) params.set('status', this.exploreStatus)
    if (this.exploreReference) params.set('exclude_id', String(this.exploreReference.al_id))
    if (this.exploreShorter && this.exploreReference?.episodes > 1) params.set('episodes_max', String(this.exploreReference.episodes - 1))
    for (const genre of [...new Set(this.exploreExcludedGenres || [])].sort()) params.append('exclude_genre', genre)
    for (const genre of [...new Set(this.exploreGenres)].sort()) params.append('genre', genre)
    for (const tag of [...new Set(this.exploreTags)].sort()) params.append('tag', tag)
    params.set('tag_rank', String(this.exploreTagRank))
    for (const tag of [...new Set(this.exploreExcludedTags)].sort()) params.append('exclude_tag', tag)
    const key = `${append ? 'append' : 'replace'}:${params}`

    return latestRequest(exploreFlights, this, key, async current => {
      this.exploreError = ''
      try {
        if (this.exploreYearFrom && this.exploreYearTo && this.exploreYearFrom > this.exploreYearTo) throw new Error('El rango de años debe ir del menor al mayor.')
        if (params.getAll('tag').some(t => this.exploreExcludedTags.includes(t))) throw new Error('No puedes incluir y excluir la misma temática.')
        const data = await api.get(`/api/anilist/anime_top?${params}`)
        if (!current()) return
        if (data.error) throw new Error(data.error)
        const rows = data.results || []
        const combined = append ? [...this.explore, ...rows] : rows
        this.explore = [...new Map(combined.map(row => [row.al_id, row])).values()]
        this.explorePage = page
        this.exploreHasNext = !!data.hasNextPage
      } catch (e) {
        if (!current()) return
        if (!append) this.explore = []
        this.exploreError = e?.body || e?.message || 'Error desconocido'
      }
    }, () => { this.exploreLoading = true }, () => { this.exploreLoading = false })
  },

  async loadExploreMore() {
    if (this.exploreLoading || !this.exploreHasNext) return
    return this.loadExplore(true)
  },

  async loadExploreGenres() {
    if (this.exploreGenreList.length) return
    return latestRequest(genreFlights, this, 'genres', async current => {
      this.exploreGenreError = ''
      try {
        const genres = await api.get('/api/anilist/genres')
        if (!Array.isArray(genres) || !genres.length) throw new Error('No se pudieron obtener los géneros y temáticas de AniList.')
        if (current()) this.exploreGenreList = genres
      } catch (e) {
        if (current()) { this.exploreGenreList = []; this.exploreGenreError = e.message || 'No se pudieron cargar los filtros.' }
      }
    })
  },
}

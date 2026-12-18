import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn().mockResolvedValue({}), del: vi.fn() },
}))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))
vi.mock('./ui', () => ({ useUiStore: () => ({ pushNav: vi.fn() }) }))

const storage = new Map()
vi.stubGlobal('localStorage', {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
  clear: () => storage.clear(),
})

import { api } from '@/lib/api'
import { useAnimeStore } from './anime'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((ok, no) => { resolve = ok; reject = no })
  return { promise, resolve, reject }
}

let store

beforeEach(() => {
  storage.clear()
  setActivePinia(createPinia())
  vi.clearAllMocks()
  api.get.mockResolvedValue({ results: [] })
  store = useAnimeStore()
})

afterEach(() => vi.restoreAllMocks())

describe('solicitudes de descubrimiento de anime', () => {
  it('espera las etiquetas que ya están en curso al preparar similares', async () => {
    const response = deferred()
    api.get.mockReturnValueOnce(response.promise).mockResolvedValue({ results: [] })
    const tags = store.loadTags({ al_id: 43 })
    const similar = store.findSimilar({ al_id: 43, title: 'Referencia', genres: ['Drama'] })
    expect(api.get).toHaveBeenCalledTimes(1)
    response.resolve({ tags: [{ name: 'Mystery', rank: 90 }] })
    await Promise.all([tags, similar])
    expect(store.exploreTags).toEqual(['Mystery'])
  })
  it('explora desde una referencia sin arrastrar filtros anteriores ni incluirla en resultados', async () => {
    store.tags[42] = [{ name: 'Mystery', rank: 90 }]
    store.exploreMinScore = 90; store.exploreStatus = 'FINISHED'
    await store.findSimilar({ al_id: 42, title: 'Referencia', genres: ['Drama'], total_episodes: 24 })
    expect(store.sub).toBe('explore')
    expect(store.exploreReference.al_id).toBe(42)
    expect(store.exploreTags).toEqual(['Mystery'])
    expect(store.exploreGenres).toEqual([])
    expect(store.exploreMinScore).toBe(0)
    expect(store.exploreStatus).toBe('')
    store.exploreShorter = true
    await store.loadExplore()
    const params = new URL(api.get.mock.calls.at(-1)[0], 'http://localhost').searchParams
    expect(params.get('exclude_id')).toBe('42')
    expect(params.get('episodes_max')).toBe('23')
  })
  it('reutiliza la franquicia completa al abrir otra entrega de la saga', async () => {
    api.get.mockResolvedValue({ shared: true, items: [{ al_id: 1, is_current: true }, { al_id: 2, is_current: false }] })
    await store.loadFranchise({ al_id: 1 })
    await store.loadFranchise({ al_id: 2 })
    expect(api.get).toHaveBeenCalledTimes(1)
    expect(store.franchise[2].find(item => item.is_current).al_id).toBe(2)
  })
  it('combina varias categorías y conserva la relevancia al paginar', async () => {
    store.exploreGenres = ['Drama', 'Romance']; store.exploreTags = ['Josei', 'School']
    store.exploreTagRank = 80
    api.get.mockResolvedValue({ results: [], hasNextPage: true })
    await store.loadExplore(); await store.loadExploreMore()
    for (const [url] of api.get.mock.calls) {
      const params = new URL(url, 'http://localhost').searchParams
      expect(params.getAll('genre')).toEqual(['Drama', 'Romance'])
      expect(params.getAll('tag')).toEqual(['Josei', 'School'])
      expect(params.get('tag_rank')).toBe('80')
    }
  })
  it('conserva los filtros numéricos al cargar la página siguiente', async () => {
    store.exploreMinScore = 80; store.exploreEpisodeLimit = '13'
    store.exploreYearFrom = 1990; store.exploreYearTo = 2005
    api.get.mockResolvedValue({ results: [], hasNextPage: true })
    await store.loadExplore(); await store.loadExploreMore()
    for (const [url] of api.get.mock.calls) {
      expect(Object.fromEntries(new URL(url, 'http://localhost').searchParams)).toMatchObject({
        min_score: '80', episode_limit: '13', year_from: '1990', year_to: '2005',
      })
    }
    store.exploreYearFrom = 2006
    await store.loadExplore()
    expect(store.exploreError).toContain('rango de años')
    expect(api.get).toHaveBeenCalledTimes(2)
  })
  it('envía exclusiones a AniList también al paginar y rechaza incluir la misma temática', async () => {
    store.exploreExcludedTags = ['Isekai', 'School']
    api.get.mockResolvedValue({ results: [{ al_id: 1 }], hasNextPage: true })
    await store.loadExplore()
    await store.loadExploreMore()
    for (const [url] of api.get.mock.calls) {
      expect(new URL(url, 'http://localhost').searchParams.getAll('exclude_tag')).toEqual(['Isekai', 'School'])
    }
    store.exploreTags = ['Isekai']
    await store.loadExplore()
    expect(store.exploreError).toContain('incluir y excluir')
    expect(api.get).toHaveBeenCalledTimes(2)
  })
  it('combina género, temática y estado para un ranking consultado en AniList', async () => {
    store.exploreGenres = ['Romance']
    store.exploreTags = ['Josei']
    store.exploreStatus = 'FINISHED'
    store.exploreSort = 'favourites'
    await store.loadExplore()
    const params = new URL(api.get.mock.calls[0][0], 'http://localhost').searchParams
    expect(Object.fromEntries(params)).toMatchObject({ genre: 'Romance', tag: 'Josei', status: 'FINISHED', sort: 'FAVOURITES_DESC' })
  })

  it('no salta una página al reintentar y no confunde un error GraphQL con un ranking vacío', async () => {
    store.explore = [{ al_id: 1 }]
    store.exploreHasNext = true
    api.get.mockResolvedValueOnce({ error: 'AniList no disponible' })
    await store.loadExploreMore()
    expect(store.explorePage).toBe(1)
    expect(store.exploreError).toContain('AniList no disponible')
    api.get.mockResolvedValueOnce({ results: [{ al_id: 1 }, { al_id: 2 }], hasNextPage: false })
    await store.loadExploreMore()
    expect(api.get.mock.calls[1][0]).toContain('page=2')
    expect(store.explore.map(a => a.al_id)).toEqual([1, 2])
  })
  it('ignora una temporada anterior que responde después de la seleccionada', async () => {
    const winter = deferred()
    const spring = deferred()
    api.get.mockReturnValueOnce(winter.promise).mockReturnValueOnce(spring.promise)

    store.season = 'WINTER'
    store.year = 2026
    const oldRequest = store.loadSeasonal()
    store.season = 'SPRING'
    const currentRequest = store.loadSeasonal()

    spring.resolve({ season: 'SPRING', year: 2026, results: [{ al_id: 2, title: 'Spring' }] })
    await currentRequest
    winter.resolve({ season: 'WINTER', year: 2026, results: [{ al_id: 1, title: 'Winter' }] })
    await oldRequest

    expect(store.seasonal).toEqual([{ al_id: 2, title: 'Spring' }])
  })

  it('comparte la misma petición de temporada mientras sigue en vuelo', async () => {
    const pending = deferred()
    api.get.mockReturnValueOnce(pending.promise)

    const first = store.loadSeasonal()
    const duplicate = store.loadSeasonal()

    expect(api.get).toHaveBeenCalledTimes(1)
    pending.resolve({ season: 'SUMMER', year: 2026, results: [] })
    await Promise.all([first, duplicate])
  })

  it('no mezcla resultados de explorar de filtros anteriores', async () => {
    const popular = deferred()
    const trending = deferred()
    api.get.mockReturnValueOnce(popular.promise).mockReturnValueOnce(trending.promise)

    store.exploreSort = 'popularity'
    const oldRequest = store.loadExplore()
    store.exploreSort = 'trending'
    const currentRequest = store.loadExplore()

    trending.resolve({ results: [{ al_id: 22, title: 'Tendencia' }], hasNextPage: false })
    await currentRequest
    popular.resolve({ results: [{ al_id: 11, title: 'Popular' }], hasNextPage: true })
    await oldRequest

    expect(store.explore).toEqual([{ al_id: 22, title: 'Tendencia' }])
    expect(store.exploreHasNext).toBe(false)
  })

  it('conserva el calendario anterior y registra el error si falla airing', async () => {
    store.airing = { 7: { next_episode: 3 } }
    api.get.mockRejectedValueOnce(new Error('AniList no responde'))

    await store.loadAiring()

    expect(store.airing).toEqual({ 7: { next_episode: 3 } })
    expect(store.airingError).toContain('AniList no responde')
  })

  it('indica si a la biblioteca le falta metadato que todavía está procesando el backfill', () => {
    const complete = {
      banner: 'banner.jpg', genres: ['Drama'], total_episodes: 12, cover_xl: 'cover.jpg',
      synopsis: 'Sinopsis', gen_tags: [],
    }
    store.library = [complete]
    expect(store.needsAnimeMetadataBackfill?.()).toBe(false)

    store.library = [{ ...complete, banner: '' }]
    expect(store.needsAnimeMetadataBackfill?.()).toBe(true)
  })

  it('no fija en caché la respuesta vacía antes de que el backfill TMDB de AniList termine', async () => {
    const anime = { id: '42', al_id: 42, title: 'Serie añadida desde AniList' }
    const still = 'https://image.tmdb.org/t/p/original/episode-1.jpg'
    api.get.mockResolvedValueOnce({ source: null, meta: {} })
      .mockResolvedValueOnce({ source: 'tmdb', meta: { 1: { still } } })

    await store.loadEpMeta(anime)
    expect(store.epMeta['42']).toBeUndefined()

    await store.loadEpMeta({ ...anime, tmdb_id: 123 })

    expect(api.get).toHaveBeenNthCalledWith(1, '/api/anime/episode_meta/42')
    expect(api.get).toHaveBeenNthCalledWith(2, '/api/anime/episode_meta/42')
    expect(store.epMeta['42'][1].still).toBe(still)
  })

  it('reintenta con la ficha enriquecida si llega mientras se usa el fallback MAL', async () => {
    const pending = deferred()
    const anime = { id: '43', al_id: 43, mal_id: 430, title: 'Serie AniList en enriquecimiento' }
    const still = 'https://image.tmdb.org/t/p/original/episode-2.jpg'
    api.get.mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ titles: { 2: { title: 'Título provisional MAL' } } })
      .mockResolvedValueOnce({ source: 'tmdb', meta: { 2: { still } } })

    const first = store.loadEpMeta(anime)
    const enriched = store.loadEpMeta({ ...anime, tmdb_id: 456 })
    pending.resolve({ source: null, meta: {} })
    await Promise.all([first, enriched])

    expect(api.get).toHaveBeenCalledTimes(3)
    expect(store.epMeta['43'][2].still).toBe(still)
  })

  it('actualiza el fallback de títulos MAL cuando llega el vínculo TMDB de AniList', async () => {
    const anime = { id: '44', al_id: 44, mal_id: 440 }
    const still = 'https://image.tmdb.org/t/p/original/episode-3.jpg'
    api.get.mockResolvedValueOnce({ source: null, meta: {} })
      .mockResolvedValueOnce({ titles: { 1: { title: 'Título de MAL' } } })
      .mockResolvedValueOnce({ source: 'tmdb', meta: { 1: { title: 'Título TMDB', still } } })

    await store.loadEpMeta(anime)
    expect(store.epMeta['44'][1].title).toBe('Título de MAL')

    await store.loadEpMeta({ ...anime, tmdb_id: 789 })

    expect(store.epMeta['44'][1]).toEqual({ title: 'Título TMDB', still })
    expect(api.get).toHaveBeenCalledTimes(3)
  })
})

it('conserva los metadatos ya visibles mientras mejora la fuente y si falla el refresco', async () => {
  const old = { 1: { title: 'Título ya visible', still: '/still' } }
  store.epMeta['upgrade'] = old; store.epMetaNeedsTmdb['upgrade'] = true
  const pending = deferred()
  api.get.mockReturnValueOnce(pending.promise)
  const request = store.loadEpMeta({ id: 'upgrade', tmdb_id: 7 })
  expect(store.epMeta['upgrade']).toEqual(old)
  pending.reject(new Error('offline')); await request
  expect(store.epMeta['upgrade']).toEqual(old)
})

it('no pierde imágenes previas si la actualización de imágenes cae a títulos de reserva', async () => {
  store.epMeta['fallback'] = { 1: { title: 'Anterior', still: '/still' } }
  store.epMetaNeedsTmdb['fallback'] = true
  api.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ titles: { 1: { title: 'Título de reserva' } } })
  await store.loadEpMeta({ id: 'fallback', tmdb_id: 8, mal_id: 9 })
  expect(store.epMeta['fallback'][1].still).toBe('/still')
  expect(store.epMetaNeedsTmdb['fallback']).toBe(true)
})

it('reutiliza incluso un calendario vacío y renueva al cambiar la biblioteca o emitirse un episodio', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000)
  api.get.mockResolvedValueOnce({}).mockResolvedValueOnce({ 42: { next_airing_at: 103 } })
  await store.loadAiring()
  await store.loadAiring()
  expect(api.get).toHaveBeenCalledTimes(1)
  store.library.push({ al_id: 42 })
  await store.loadAiring()
  clock.mockReturnValue(102_000)
  await store.loadAiring()
  expect(api.get).toHaveBeenCalledTimes(2)
  clock.mockReturnValue(103_000)
  api.get.mockRejectedValueOnce(new Error('Temporal'))
  await store.loadAiring()
  expect(store.airingError).toContain('Temporal')
  await store.loadAiring()
  expect(api.get).toHaveBeenCalledTimes(4)
  expect(store.airingError).toBe('')
  clock.mockReturnValue(163_000)
  await store.loadAiring()
  expect(api.get).toHaveBeenCalledTimes(5)
})

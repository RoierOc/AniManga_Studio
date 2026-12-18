// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'
import { useAnimeStore } from './anime'
import { api } from '@/lib/api'
import { readAnimeSearchHistory, writeAnimeSearchHistory } from '@/lib/animeSearchHistory'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), del: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))
vi.mock('./ui', () => ({ useUiStore: () => ({ hiddenModeActive: false, replaceNav: vi.fn(), toast: vi.fn() }) }))
beforeEach(() => {
  const values = new Map()
  vi.stubGlobal('localStorage', { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) })
  setActivePinia(createPinia()); vi.clearAllMocks()
  api.get.mockResolvedValue([])
})

it('guarda búsquedas confirmadas, no fragmentos ni fallos, y las recupera al volver', async () => {
  const store = useAnimeStore()
  store.loadAnimeSearchHistory()
  store.searchQuery = 'Nar'
  await store.searchAnime()
  expect(store.recentAnimeSearches).toEqual([])
  store.searchQuery = 'Naruto'
  await store.submitSearch()
  expect(store.recentAnimeSearches).toEqual(['Naruto'])
  store.searchQuery = 'NARUTO'
  await store.submitSearch()
  expect(store.recentAnimeSearches).toEqual(['NARUTO'])
  api.get.mockRejectedValue(new Error('Sin conexión'))
  store.searchQuery = 'Falló'
  await store.submitSearch()
  expect(store.recentAnimeSearches).toEqual(['NARUTO'])
  store.recentAnimeSearches = []; store.loadAnimeSearchHistory()
  expect(store.recentAnimeSearches).toEqual(['NARUTO'])
})

it('limita el historial a diez consultas y separa la biblioteca oculta', () => {
  writeAnimeSearchHistory(Array.from({ length: 15 }, (_, i) => `Anime ${i}`))
  writeAnimeSearchHistory(['Otra consulta'], true)
  expect(readAnimeSearchHistory()).toHaveLength(10)
  expect(readAnimeSearchHistory(true)).toEqual(['Otra consulta'])
})

it('reutiliza la ficha de biblioteca o abre una previa, sin añadir ni buscar torrents', () => {
  const store = useAnimeStore()
  const owned = { id: 'local', al_id: 42, title: 'Serie' }
  store.library = [owned]
  store.openDetail = vi.fn(); store.openPreview = vi.fn()
  store.addToLibrary = vi.fn(); store.openTorrents = vi.fn()
  store.openDiscoveryDetail({ al_id: 42, title: 'Serie' })
  expect(store.openDetail).toHaveBeenCalledWith(owned)
  const other = { al_id: 7, title: 'Otra' }
  store.openDiscoveryDetail(other)
  expect(store.openPreview).toHaveBeenCalledWith(other)
  expect(store.addToLibrary).not.toHaveBeenCalled()
  expect(store.openTorrents).not.toHaveBeenCalled()
})


it('abre recomendaciones y listas MAL con el mismo flujo de ficha, sin torrents ni altas automáticas', () => {
  const store = useAnimeStore()
  const owned = { id: 'local', al_id: 42, mal_id: 100, title: 'Serie de biblioteca' }
  store.library = [owned]
  store.openDetail = vi.fn(); store.openPreview = vi.fn()
  store.openTorrents = vi.fn(); store.addToLibrary = vi.fn()
  store.openRec({ mal_id: 100, title: 'Título alternativo MAL' })
  expect(store.openDetail).toHaveBeenCalledWith(owned)
  const recommendation = { al_id: 7, title: 'Recomendada' }
  const malEntry = { mal_id: 200, title: 'Entrada MAL' }
  store.openRec(recommendation)
  store.openRec(malEntry)
  expect(store.openPreview).toHaveBeenNthCalledWith(1, recommendation)
  expect(store.openPreview).toHaveBeenNthCalledWith(2, malEntry)
  expect(store.openTorrents).not.toHaveBeenCalled()
  expect(store.addToLibrary).not.toHaveBeenCalled()
})

it('activa la ficha guardada antes de que la biblioteca se vuelva a cargar', async () => {
  const store = useAnimeStore()
  store.previewAnime = { id: 42, al_id: 42, title: 'Estreno', episodes: [] }
  vi.spyOn(store, 'loadLibrary').mockImplementation(() => new Promise(() => {}))
  const metadata = vi.spyOn(store, 'loadEpMeta').mockResolvedValue()
  const entry = { id: 'local-42', al_id: 42, title: 'Estreno', episodes: [] }
  api.post.mockResolvedValueOnce({ ok: true, id: entry.id, entry })

  await store.addToLibrary(store.previewAnime)

  expect(store.previewAnime).toBeNull()
  expect(store.detail).toMatchObject(entry)
  expect(metadata).toHaveBeenCalledWith(expect.objectContaining({ id: entry.id }))
})

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { api } from '@/lib/api'
import { useAnimeStore } from './anime'
import { useMangaStore } from './manga'
import { useUiStore } from './ui'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), del: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn(), onStatus: vi.fn() }))
const storage = new Map()
vi.stubGlobal('localStorage', {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
  clear: () => storage.clear(),
})

beforeEach(() => { localStorage.clear(); setActivePinia(createPinia()) })
afterEach(() => vi.resetAllMocks())

describe('recomendaciones reactivas de anime', () => {
  it('filtra Para ti y fichas incluso después de cargar la caché', () => {
    const store = useAnimeStore()
    store.forYou = [{ al_id: 1 }, { al_id: 2 }]
    store.recs[10] = [...store.forYou]
    expect(store.visibleForYou).toHaveLength(2)
    store.library.push({ al_id: '1', status: 'completed' })
    expect(store.visibleForYou).toEqual([{ al_id: 2 }])
    expect(store.visibleRecs(10)).toEqual([{ al_id: 2 }])
    expect(store.recs[10]).toHaveLength(2)
    store.library = []
    expect(store.visibleForYou).toHaveLength(2)
  })
})

describe('recomendaciones de manga y biblioteca completa', () => {
  it('incluye seguidos sin descargar y carpetas con título alternativo', () => {
    const store = useMangaStore()
    store.forYou = [{ al_id: 1, title: 'English' }, { title: 'Romaji' }, { al_id: 3 }]
    store.recs = [...store.forYou]
    expect(store.visibleForYou).toEqual([])
    store.recommendationLibrary = [{ al_id: '1', trackedOnly: true }, { name: 'ROMAJI', status: 'dropped' }]
    store.recommendationLibraryMode = false
    expect(store.visibleForYou).toEqual([{ al_id: 3 }])
    expect(store.visibleRecs).toEqual([{ al_id: 3 }])
    store.recommendationLibrary.push({ al_id: 3 })
    expect(store.visibleRecs).toEqual([])
    expect(store.recs).toHaveLength(3)
  })

  it('comparte la consulta local entre Para ti y la ficha', async () => {
    const store = useMangaStore()
    api.get.mockImplementation(async path => path === '/api/library/overview' ? [{ al_id: 1 }] : [{ al_id: 1 }, { al_id: 2 }])
    await Promise.all([store.loadForYou(), store.loadRecs('Obra')])
    expect(api.get.mock.calls.filter(([path]) => path === '/api/library/overview')).toHaveLength(1)
    expect(store.visibleForYou).toEqual([{ al_id: 2 }])
    expect(store.visibleRecs).toEqual([{ al_id: 2 }])
  })

  it('revalida la biblioteca sin volver a pedir recomendaciones cacheadas', async () => {
    const store = useMangaStore()
    store.forYou = [{ al_id: 1 }, { al_id: 2 }]; store.forYouLoaded = true
    store.recs = [...store.forYou]; store.recsFor = 'Obra'
    api.get.mockResolvedValue([{ al_id: 1 }, { al_id: 2 }])
    await Promise.all([store.loadForYou(), store.loadRecs('Obra')])
    expect(api.get).toHaveBeenCalledTimes(1)
    expect(api.get).toHaveBeenCalledWith('/api/library/overview')
    expect(store.visibleForYou).toEqual([])
    expect(store.visibleRecs).toEqual([])
  })

  it('no muestra recomendaciones sin poder comprobar la biblioteca', async () => {
    const store = useMangaStore()
    store.recommendationLibrary = []; store.recommendationLibraryMode = false
    store.forYou = [{ al_id: 1 }]
    api.get.mockRejectedValue(new Error('offline'))
    await expect(store.loadRecommendationLibrary()).rejects.toThrow('offline')
    expect(store.visibleForYou).toEqual([])
  })

  it('descarta una respuesta del otro modo de biblioteca', async () => {
    const store = useMangaStore(), ui = useUiStore()
    let resolve
    api.get.mockReturnValue(new Promise(ok => { resolve = ok }))
    const pending = store.loadRecommendationLibrary()
    ui.hiddenModeActive = true
    resolve([{ al_id: 1 }])
    await pending
    expect(store.recommendationLibrary).toBeNull()
    expect(store.visibleRecs).toEqual([])
  })
})

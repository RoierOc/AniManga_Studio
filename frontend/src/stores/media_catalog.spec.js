import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useMediaStore } from './media'
import { api } from '@/lib/api'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/lib/vt', () => ({ vtGo: fn => fn() }))
vi.mock('@/stores/ui', () => ({ useUiStore: () => ({ pushNav: vi.fn(), replaceNav: vi.fn(), toast: vi.fn() }) }))

beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })

describe('consulta del catálogo de cine', () => {
  it('abrir una obra no la añade ni consulta episodios', () => {
    const s = useMediaStore()
    s.openCatalog({ ext_id: 12, kind: 'series', title: 'Serie' })
    expect(s.detail).toMatchObject({ catalog: true, id: 'ext:12', kind: 'series' })
    expect(api.get).not.toHaveBeenCalled()
    expect(api.post).not.toHaveBeenCalled()
  })
  it('abre la ficha local por identidad exacta sin confundir películas y series', () => {
    const s = useMediaStore()
    s.movies = [{ id: 8, kind: 'movie', tmdb_id: 12 }]
    s.series = [{ id: 3, kind: 'series', tmdb_id: 12 }]
    s.openCatalog({ tmdb_id: 12 }, 'movie')
    expect(s.detail).toEqual(s.movies[0])
  })
  it('solo añade mediante la acción explícita y conserva la ficha si falla', async () => {
    const s = useMediaStore()
    s.openCatalog({ ext_id: 12, kind: 'series' })
    const add = vi.spyOn(s, 'add').mockResolvedValue(false)
    await s.addCatalog(s.detail)
    expect(add).toHaveBeenCalledWith(12, 'series')
    expect(s.detail.catalog).toBe(true)
  })
  it('tras el alta cambia a la ficha local sin abrir torrents', async () => {
    const s = useMediaStore()
    s.openCatalog({ tmdb_id: 12, kind: 'movie' })
    vi.spyOn(s, 'addFromTmdb').mockImplementation(async () => {
      s.movies = [{ id: 8, kind: 'movie', tmdb_id: 12 }]
      return true
    })
    await s.addCatalog(s.detail)
    expect(s.detail.id).toBe(8)
    expect(s.detail.catalog).toBeUndefined()
    expect(s.picker).toBeNull()
  })
  it('un alta que termina tarde no reabre una ficha que el usuario cerró', async () => {
    const s = useMediaStore()
    s.openCatalog({ ext_id: 12, kind: 'series' })
    let finish
    vi.spyOn(s, 'add').mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const pending = s.addCatalog(s.detail)
    s.closeDetail()
    s.series = [{ id: 3, kind: 'series', ext_id: 12 }]
    finish(true)
    await pending
    expect(s.detail).toBeNull()
  })
  it('el acceso rápido a torrents elige la primera temporada incompleta', async () => {
    const s = useMediaStore()
    api.get.mockResolvedValue({ episodes: [
      { id: 11, season: 1, num: 1, has_file: true },
      { id: 21, season: 2, num: 1, has_file: false },
      { id: 1, season: 0, num: 1, has_file: false },
    ] })
    await s.openPicker({ id: 3, title: 'Serie', kind: 'series' })
    expect(s.picker).toMatchObject({ kind: 'season', id: 3, season: 2, query: 'Serie S02' })
    expect(api.post).not.toHaveBeenCalled()
  })
})

it('confirma el alta y activa la ficha local mientras la recarga sigue pendiente', async () => {
  const s = useMediaStore()
  s.openCatalog({ ext_id: 12, kind: 'series', title: 'Serie' })
  let finish
  api.get.mockImplementation(() => new Promise(resolve => { finish ??= []; finish.push(resolve) }))
  const oldLoad = s.load()
  api.post.mockResolvedValue({ ok: true, entry: { id: 8, kind: 'series', ext_id: '12', title: 'Serie' } })
  vi.spyOn(s, 'load').mockImplementation(() => new Promise(() => {}))
  await s.addCatalog(s.detail)
  for (const resolve of finish) resolve({ series: [], movies: [] })
  await oldLoad
  expect(s.detail).toMatchObject({ id: 8, kind: 'series' })
  expect(s.series.map(item => item.id)).toEqual([8])
})

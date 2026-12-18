// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'

const { api, playNative, confirm, toast } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), del: vi.fn() },
  playNative: vi.fn(), confirm: vi.fn(), toast: vi.fn(),
}))

vi.mock('@/lib/api', () => ({ api }))
vi.mock('@/stores/anime', () => ({ useAnimeStore: () => ({ nativePlayer: {}, player: null, playNative }) }))
vi.mock('@/lib/useAmbientMotion', () => ({ useAmbientMotion: () => ({ value: false }) }))
vi.mock('@/lib/useHeroAccent', () => ({ useHeroAccent: () => () => {} }))

import { useMediaStore } from '@/stores/media'
import { useTagsStore } from '@/stores/tags'
import { useUiStore } from '@/stores/ui'
import MediaHome from '@/views/media/MediaHome.vue'
import MediaDiscover from '@/views/media/MediaDiscover.vue'

let pinia, store, ui
const mounted = []
const series = (id = 4, extra = {}) => ({
  id, kind: 'series', title: `Serie ${id}`, have: 2, total: 6, banner: `/banner-${id}.jpg`, poster: `/poster-${id}.jpg`,
  ext_id: `tvdb:${id}`, genres: ['Drama'], year: 2024, ...extra,
})
const movie = (id = 7, extra = {}) => ({
  id, kind: 'movie', title: `Película ${id}`, have: 1, total: 1, banner: `/banner-m-${id}.jpg`, poster: `/poster-m-${id}.jpg`,
  ext_id: `tmdb:${id}`, genres: ['Drama'], ...extra,
})

function setup({ library = [], continueItems = [], loaded = true } = {}) {
  pinia = createPinia()
  setActivePinia(pinia)
  store = useMediaStore(pinia)
  ui = useUiStore(pinia)
  vi.spyOn(ui, 'confirm').mockImplementation(confirm)
  vi.spyOn(ui, 'toast').mockImplementation(toast)
  store.series = library.filter(x => x.kind === 'series')
  store.movies = library.filter(x => x.kind === 'movie')
  store.continueItems = continueItems
  store.loaded = loaded
  store.historyLoaded = store.artLoaded = store.forYouLoaded = true
  const tags = useTagsStore(pinia)
  tags.loaded = true
  return { tags }
}

function view(component, props = {}) {
  const wrapper = mount(component, { props, global: { plugins: [pinia] } })
  mounted.push(wrapper)
  return wrapper
}

function button(wrapper, label) {
  const found = wrapper.findAll('button').find(el => {
    const text = el.text().replace(/\s+/g, ' ').trim()
    return text === label || text.startsWith(`${label} `)
  })
  if (!found) throw new Error(`No se encontró «${label}»`)
  return found
}

async function selectOption(wrapper, label, option) {
  const select = wrapper.findAll('button[aria-haspopup="listbox"]').find(c => c.attributes('aria-label') === label)
  if (!select) throw new Error(`No se encontró el selector «${label}»`)
  await select.trigger('click')
  await flushPromises()
  const choice = [...document.querySelectorAll('[role="option"]')]
    .find(el => el.querySelector('.usel__opt-l')?.textContent.replace(/\s+/g, ' ').trim() === option)
  if (!choice) throw new Error(`No se encontró la opción «${option}»`)
  choice.querySelector('button').click()
  await flushPromises()
}

async function cardMenu(wrapper, title) {
  await wrapper.findAll('.mcard').find(c => c.text().includes(title)).trigger('contextmenu', { clientX: 30, clientY: 40 })
  await flushPromises()
  return document.querySelector('[role="menu"]')
}

async function menuAction(wrapper, title, action) {
  const menu = await cardMenu(wrapper, title)
  const item = [...menu.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.trim() === action)
  if (!item) throw new Error(`No se encontró la acción «${action}»`)
  item.click()
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  api.get.mockReset().mockImplementation(async url => {
    if (url === '/api/media/status') return {}
    if (url === '/api/media/library') return { series: [], movies: [] }
    if (url === '/api/media/continue') return { items: [] }
    if (url === '/api/media/history?limit=80') return { watched: [], grabs: [] }
    if (url === '/api/media/art') return { art: {} }
    if (url === '/api/tags') return { media: {} }
    if (url.startsWith('/api/media/genres?')) return [{ id: 18, name: 'Drama' }]
    if (url.startsWith('/api/media/discover?')) return { results: [{ tmdb_id: 88, title: 'Catálogo', year: 2025 }], total_pages: 1 }
    return {}
  })
  api.post.mockResolvedValue({})
  api.del.mockResolvedValue({})
  confirm.mockReset().mockResolvedValue(true)
  toast.mockReset()
  playNative.mockReset()
})

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount())
  document.body.querySelectorAll('[role="menu"]').forEach(el => el.remove())
  vi.restoreAllMocks()
})

describe('Cine · biblioteca y descubrimiento · auditoría Prisma', () => {
  it('fila 3: hero de película y serie ejecuta reproducir, continuar e información', async () => {
    setup({
      library: [series(4), movie(7)],
      continueItems: [
        { kind: 'movie', movie_id: 7, title: 'Película 7', duration: 100, pos: 40 },
        { kind: 'series', series_id: 4, season: 2, num: 3, title: 'Serie 4', has_file: true },
      ],
    })
    api.get.mockImplementation(async url => url === '/api/media/continue'
      ? { items: [
        { kind: 'movie', movie_id: 7, title: 'Película 7', duration: 100, pos: 40 },
        { kind: 'series', series_id: 4, season: 2, num: 3, title: 'Serie 4', has_file: true },
      ] }
      : url === '/api/media/status' ? {} : url === '/api/media/library'
        ? { series: [series(4)], movies: [movie(7)] } : {})
    const playMovie = vi.spyOn(store, 'playMovie').mockResolvedValue()
    const playContinue = vi.spyOn(store, 'playContinue').mockResolvedValue()
    const openDetail = vi.spyOn(store, 'openDetail').mockImplementation(() => {})
    const wrapper = view(MediaHome)
    await flushPromises()
    expect(wrapper.find('.hero__title').text()).toContain('Película 7')
    await wrapper.findAll('.hero__btns button')[0].trigger('click')
    expect(playMovie).toHaveBeenCalledWith(store.movies[0])
    await wrapper.find('.hero__name').trigger('click')
    expect(openDetail).toHaveBeenCalledWith(store.movies[0])
    await wrapper.get('[aria-label="Siguiente"]').trigger('click')
    expect(wrapper.find('.hero__title').text()).toContain('Serie 4')
    await wrapper.findAll('.hero__btns button')[0].trigger('click')
    expect(playContinue).toHaveBeenCalledWith(store.continueItems[1])
    await wrapper.findAll('.hero__btns button')[1].trigger('click')
    expect(openDetail).toHaveBeenLastCalledWith(store.series[0])
  })

  it('fila 4: combina tipo, género, etiquetas, estado, búsqueda, orden y densidad', async () => {
    const { tags } = setup({ library: [series(4, { title: 'Beta', year: 2020 }), movie(7, { title: 'Alfa', year: 2024, genres: ['Adventure'] })] })
    tags.media = { 'series:4': ['Favorita'], 'movie:7': ['Cine'] }
    store.continueItems = [{ kind: 'series', series_id: 4 }]
    const wrapper = view(MediaHome)
    await flushPromises()
    expect(wrapper.findAll('.mcard')).toHaveLength(2)
    await button(wrapper, 'Incompletas').trigger('click')
    expect(wrapper.findAll('.mcard')).toHaveLength(1)
    await button(wrapper, 'Todo').trigger('click')
    await selectOption(wrapper, 'Tipo de contenido', 'Películas')
    expect(wrapper.findAll('.mcard').map(c => c.text()).join(' ')).toContain('Alfa')
    expect(wrapper.findAll('.mcard')).toHaveLength(1)
    await selectOption(wrapper, 'Género de biblioteca', 'Aventura')
    await selectOption(wrapper, 'Ordenar biblioteca', 'A–Z')
    await selectOption(wrapper, 'Filtrar por etiqueta', 'Cine')
    expect(wrapper.findAll('.mcard')).toHaveLength(1)
    const search = wrapper.get('input[placeholder="Buscar en tu biblioteca…"]')
    await search.setValue('sin coincidencias')
    await flushPromises()
    expect(wrapper.text()).toContain('Nada coincide con estos filtros')
    await button(wrapper, 'Limpiar filtros').trigger('click')
    expect(store.search).toBe('')
    expect(store.libraryKind).toBe('all')
    expect(store.libraryGenre).toBe('')
    expect(wrapper.findAll('.mcard').map(c => c.get('.mcard__title').text())).toEqual(['Alfa', 'Beta'])
    const density = wrapper.get('[aria-label="Tamaño de las tarjetas"] [aria-label="Más por fila"]')
    await density.trigger('click')
    expect(density.attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('.mcard')).toHaveLength(2)
  })

  it('fila 5: prioriza esqueletos y errores, distingue servicio parcial, filtros vacíos y biblioteca vacía', async () => {
    setup()
    store.loading = true
    const loading = view(MediaHome)
    expect(loading.findAll('.skel')).toHaveLength(12)
    loading.unmount(); mounted.splice(mounted.indexOf(loading), 1)

    store.loading = false
    store.loadError = 'Servidor no disponible'
    const failed = view(MediaHome)
    expect(failed.text()).toContain('No se pudo cargar tu biblioteca.')
    expect(failed.text()).not.toContain('Tu biblioteca está vacía')
    store.loadError = ''
    store.errors = { sonarr: 'fallo parcial' }
    const partial = view(MediaHome)
    expect(partial.text()).toContain('Series: no se pudo actualizar la biblioteca.')
    await button(partial, 'Reintentar').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith('/api/media/library')
    partial.unmount(); mounted.splice(mounted.indexOf(partial), 1)

    store.errors = {}
    store.series = [series()]
    store.search = 'no existe'
    const filtered = view(MediaHome)
    expect(filtered.text()).toContain('Nada coincide con estos filtros')
    filtered.unmount(); mounted.splice(mounted.indexOf(filtered), 1)
    store.series = []; store.search = ''
    const empty = view(MediaHome)
    expect(empty.text()).toContain('Tu biblioteca está vacía')
    await button(empty, 'Buscar').trigger('click')
    expect(store.sub).toBe('search')
  })

  it('fila 6: menú contextual abre, reproduce, muestra subtítulos, torrent y etiquetas con identidad propia', async () => {
    const { tags } = setup({ library: [movie(7), series(4)] })
    const openDetail = vi.spyOn(store, 'openDetail').mockImplementation(() => {})
    const playMovie = vi.spyOn(store, 'playMovie').mockResolvedValue()
    const movieSubs = vi.spyOn(store, 'movieSubs').mockResolvedValue()
    const openPicker = vi.spyOn(store, 'openPicker').mockResolvedValue()
    const wrapper = view(MediaHome)
    await flushPromises()
    await menuAction(wrapper, 'Película 7', 'Abrir')
    expect(openDetail).toHaveBeenCalledWith(store.movies[0])
    await menuAction(wrapper, 'Película 7', 'Ver ahora')
    expect(playMovie).toHaveBeenCalledWith(store.movies[0])
    await menuAction(wrapper, 'Película 7', 'Subtítulos en español')
    expect(movieSubs).toHaveBeenCalledWith(store.movies[0])
    await menuAction(wrapper, 'Serie 4', 'Elegir torrent')
    expect(openPicker).toHaveBeenCalledWith(store.series[0])
    await menuAction(wrapper, 'Serie 4', 'Etiquetas…')
    expect(tags.picker).toMatchObject({ kind: 'media', id: 'series:4', title: 'Serie 4' })
    const menu = await cardMenu(wrapper, 'Serie 4')
    expect([...menu.querySelectorAll('[role="menuitem"]')].map(el => el.textContent.trim())).not.toContain('Subtítulos en español')
  })

  it('fila 7: confirma el borrado irreversible y solo ofrece Deshacer cuando existe ext_id', async () => {
    setup({ library: [series(4), movie(7, { ext_id: '' })] })
    api.get.mockImplementation(async url => url === '/api/media/library'
      ? { series: [series(4)], movies: [movie(7, { ext_id: '' })] }
      : url === '/api/media/status' ? {} : url === '/api/media/continue' ? { items: [] } : {})
    const wrapper = view(MediaHome)
    await flushPromises()
    await menuAction(wrapper, 'Serie 4', 'Eliminar CON los archivos')
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Eliminar con archivos', danger: true }))
    expect(api.del).toHaveBeenCalledWith('/api/media/library/series/4', { body: { delete_files: true } })

    confirm.mockResolvedValueOnce(false)
    await menuAction(wrapper, 'Película 7', 'Eliminar CON los archivos')
    expect(api.del).toHaveBeenCalledTimes(1)

    await menuAction(wrapper, 'Serie 4', 'Quitar de la biblioteca')
    expect(api.del).toHaveBeenLastCalledWith('/api/media/library/series/4', { body: { delete_files: false } })
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('Serie 4'), 'info', 7000, expect.objectContaining({ label: 'Deshacer' }))
    await menuAction(wrapper, 'Película 7', 'Quitar de la biblioteca')
    const lastToast = toast.mock.calls.at(-1)
    expect(lastToast[3]).toBeNull()
  })

  it('fila 11: catálogo, alta pendiente, paginación protegida y estados de error/vacío de Descubrir', async () => {
    setup()
    api.get.mockImplementation(async url => url.startsWith('/api/media/discover?')
      ? { results: [
        { tmdb_id: 88, title: 'Catálogo', year: 2025 },
        { tmdb_id: 90, title: 'Ya existente', already: true },
      ], total_pages: 1 }
      : url.startsWith('/api/media/genres?') ? [{ id: 18, name: 'Drama' }] : {})
    const wrapper = view(MediaDiscover)
    await flushPromises()
    expect(wrapper.findAll('.mcard')).toHaveLength(2)
    expect(wrapper.findAll('.mcard__act--play').find(el => el.text().includes('Ya la tienes')).element.disabled).toBe(true)
    await wrapper.findAll('.mcard').find(el => el.text().includes('Catálogo')).trigger('click')
    expect(store.detail).toMatchObject({ catalog: true, kind: 'series', id: 'tmdb:88' })
    store.closeDetail()

    api.get.mockImplementation(async url => {
      if (url.startsWith('/api/media/resolve?')) return { match: { ext_id: 'tvdb:88' } }
      if (url.startsWith('/api/media/discover?')) return { results: [{ tmdb_id: 88, title: 'Catálogo', year: 2025 }], total_pages: 1 }
      if (url === '/api/media/library') return { series: [series(88)], movies: [] }
      if (url === '/api/media/status') return {}
      return {}
    })
    api.post.mockResolvedValue({ title: 'Catálogo', entry: series(88) })
    await button(wrapper, 'Añadir').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith(expect.stringContaining('tmdb_id=88'))
    expect(api.post).toHaveBeenCalledWith('/api/media/add', { kind: 'series', id: 'tvdb:88' })
    expect(wrapper.text()).toContain('Ya la tienes')

    store.discoverTotalPages = 2
    store.discoverPage = 1
    store.discoverLoading = false
    store.discoverLoadingMore = false
    await flushPromises()
    expect(store.discoverHasMore, `page=${store.discoverPage}, total=${store.discoverTotalPages}, loading=${store.discoverLoading}, error=${store.discoverErr}, items=${store.discover.length}`).toBe(true)
    let resolvePage
    api.get.mockImplementation(url => url.includes('page=2') ? new Promise(resolve => { resolvePage = resolve }) : Promise.resolve({}))
    await button(wrapper, 'Cargar más').trigger('click')
    await flushPromises()
    expect(wrapper.find('.mdisc__more button').exists()).toBe(false)
    expect(api.get).toHaveBeenCalledWith(expect.stringContaining('page=2'))
    await store.loadMoreDiscover()
    expect(api.get.mock.calls.filter(([url]) => url.includes('page=2'))).toHaveLength(1)
    resolvePage({ page: 2, total_pages: 2, results: [{ tmdb_id: 89, title: 'Página dos' }] })
    await flushPromises()
    expect(wrapper.text()).toContain('Página dos')
    expect(wrapper.findAll('button').some(el => el.text().trim() === 'Cargar más')).toBe(false)

    api.get.mockImplementation(async url => url.startsWith('/api/media/discover?') ? { results: [], total_pages: 1 } : [])
    await store.loadDiscover()
    await flushPromises()
    expect(wrapper.text()).toContain('Sin coincidencias')
    api.get.mockImplementation(async url => { if (url.startsWith('/api/media/discover?')) throw new Error('TMDB sin conexión'); return [] })
    await store.loadDiscover()
    await flushPromises()
    expect(wrapper.text()).toContain('TMDB sin conexión')
    await button(wrapper, 'Reintentar').trigger('click')
    await flushPromises()
    expect(api.get.mock.calls.filter(([url]) => url.startsWith('/api/media/discover?')).length).toBeGreaterThanOrEqual(3)
  })
})

// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { api } from '@/lib/api'
import { MANGA_STATUS } from '@/lib/manga'
import { rememberedRef } from '@/lib/viewMemory'
import { useDiscoveryStore } from '@/stores/discovery'
import { useMangaStore } from '@/stores/manga'
import { useNovelsStore } from '@/stores/novels'
import { useTagsStore } from '@/stores/tags'
import { useUiStore } from '@/stores/ui'
import Select from '@/components/ui/Select.vue'
import LibraryHub from '@/views/LibraryHub.vue'
import LibraryView from '@/views/LibraryView.vue'
import MangaModal from '@/components/manga/MangaModal.vue'
import NovelModal from '@/components/manga/NovelModal.vue'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), del: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn(() => () => {}), onStatus: vi.fn(() => () => {}) }))

const wrappers = []

beforeEach(() => {
  vi.clearAllMocks()
  api.get.mockResolvedValue({})
  api.post.mockResolvedValue({})
  api.del.mockResolvedValue({})
  setActivePinia(createPinia())
  rememberedRef('library:search', '').value = ''
  rememberedRef('library:status', 'all').value = 'all'
  rememberedRef('library:sort', 'title').value = 'title'
  document.documentElement.dataset.theme = 'prisma'
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('data-theme')
})

function newPinia() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return pinia
}

function mountIn(pinia, component) {
  setActivePinia(pinia)
  const wrapper = mount(component, { global: { plugins: [pinia], stubs: { teleport: true } } })
  wrappers.push(wrapper)
  return wrapper
}

function libraryStore(pinia, items) {
  const manga = useMangaStore(pinia)
  useTagsStore(pinia).loaded = true
  vi.spyOn(manga, 'loadRecommendationLibrary').mockResolvedValue(items)
  vi.spyOn(manga, 'loadUpdates').mockResolvedValue()
  vi.spyOn(manga, 'loadForYou').mockResolvedValue()
  return manga
}

function gridIds(wrapper) {
  return wrapper.findAll('[role="gridcell"]').map(cell => cell.attributes('data-grid-key'))
}

function pickByText(wrapper, selector, text) {
  return wrapper.findAll(selector).find(node => node.text().includes(text))
}

function mangaModal(pinia, options = {}) {
  const manga = useMangaStore(pinia)
  manga.current = { id: 'Estante', name: 'Estante', ...(options.current || {}) }
  manga.chapters = options.chapters || [{ chapter: '1', page_count: 12 }]
  manga.upscaled = options.upscaled || {}
  manga.sourceChapters = options.sourceChapters || []
  manga.modalLoading = false
  if (options.progress) manga.progress = options.progress
  if (options.models) manga.models = options.models
  if (options.modelsColor) manga.modelsColor = options.modelsColor
  if (options.colorModel) manga.colorModel = options.colorModel
  for (const name of ['loadModels', 'loadHealth', 'loadColorStatus', 'loadRecs', 'loadWorkInfo', 'loadExportPreview', 'loadDestinations'])
    vi.spyOn(manga, name).mockResolvedValue()
  return { manga, wrapper: mountIn(pinia, MangaModal) }
}

it('fila 2: abre la ficha real de manga y la ficha de novela desde sus tarjetas', async () => {
  const pinia = newPinia()
  libraryStore(pinia, [
    { id: 'manga-1', name: 'Manga de prueba', chapter_count: 1 },
    { id: 'novel-1', name: 'Novela de prueba', kind: 'novel', trackedId: 'novel-key', novel: { pluginId: 'skynovels', path: '/novela', sourceName: 'SkyNovels' } },
  ])
  const grid = mountIn(pinia, LibraryView)
  const mangaModalView = mountIn(pinia, MangaModal)
  const novelModalView = mountIn(pinia, NovelModal)
  api.post.mockImplementation(async (url) => url === '/api/novels/novel'
    ? { name: 'Novela de prueba', author: 'Autora', chapters: [{ name: 'Capítulo 1' }] }
    : {})
  await flushPromises()

  await grid.get('[data-grid-key="manga-1"]').trigger('click')
  await flushPromises()
  expect(mangaModalView.get('.modal__title').text()).toBe('Manga de prueba')
  expect(useMangaStore(pinia).current.id).toBe('manga-1')

  await mangaModalView.get('[aria-label="Cerrar ficha"]').trigger('click')
  await grid.get('[data-grid-key="novel-1"]').trigger('click')
  await flushPromises()
  expect(novelModalView.get('.modal__title').text()).toBe('Novela de prueba')
  expect(novelModalView.text()).toContain('1 capítulos')
  expect(useNovelsStore(pinia).detail).toMatchObject({ pluginId: 'skynovels', path: '/novela' })
})

it('fila 3: Todo excluye finalizadas; la etiqueta las recupera y la búsqueda refina esa selección', async () => {
  const pinia = newPinia()
  libraryStore(pinia, [
    { id: 'activa', name: 'Activa', status: 'reading' },
    { id: 'terminada', name: 'Terminada', status: 'completed' },
    { id: 'abandonada', name: 'Abandonada favorita', status: 'dropped' },
  ])
  const tags = useTagsStore(pinia)
  tags.loaded = true
  tags.manga = { terminada: ['Favorita'], abandonada: ['Favorita'], activa: ['Otra'] }
  const wrapper = mountIn(pinia, LibraryView)
  await flushPromises()
  expect(gridIds(wrapper)).toEqual(['activa'])

  const tagSelect = wrapper.findAllComponents(Select).find(select => select.props('ariaLabel') === 'Filtrar por etiqueta')
  tagSelect.vm.$emit('update:modelValue', 'Favorita')
  await nextTick()
  expect(gridIds(wrapper)).toEqual(['abandonada', 'terminada'])
  await wrapper.get('input[placeholder="Buscar en mi manga…"]').setValue('abandonada')
  await nextTick()
  expect(gridIds(wrapper)).toEqual(['abandonada'])
})

it('fila 4: aplica los cinco órdenes y pide tamaños solo al seleccionar Tamaño', async () => {
  const pinia = newPinia()
  const manga = libraryStore(pinia, [
    { id: 'A', name: 'A', status: 'reading', chapter_count: 4 },
    { id: 'B', name: 'B', status: 'reading', chapter_count: 8 },
  ])
  manga.progress = {
    A: { lastChapter: '3', lastPage: 1, lastTotal: 5, ts: 100, read: { 1: true, 2: true, 3: true } },
    B: { lastChapter: '4', lastPage: 0, lastTotal: 5, ts: 200, read: { 1: true } },
  }
  manga.updates = [{ title: 'A', new_count: 5 }, { title: 'B', new_count: 1 }]
  api.get.mockImplementation(async url => url === '/api/storage/summary'
    ? { series: [{ name: 'A', original_bytes: 100 }, { name: 'B', original_bytes: 300 }] }
    : {})
  const wrapper = mountIn(pinia, LibraryView)
  await flushPromises()
  expect(gridIds(wrapper)).toEqual(['A', 'B'])
  const sort = wrapper.findAllComponents(Select).find(select => select.props('ariaLabel') === 'Ordenar la biblioteca')
  expect(api.get).not.toHaveBeenCalledWith('/api/storage/summary')

  for (const [value, order] of [
    ['recent', ['B', 'A']], ['pending', ['B', 'A']], ['chapters', ['B', 'A']], ['updates', ['A', 'B']], ['size', ['B', 'A']],
  ]) {
    sort.vm.$emit('update:modelValue', value)
    await flushPromises()
    expect(gridIds(wrapper), `orden ${value}`).toEqual(order)
  }
  expect(api.get.mock.calls.filter(([url]) => url === '/api/storage/summary')).toHaveLength(1)
})

it('fila 5: reintenta el error, limpia búsqueda y estado vacíos y lleva una biblioteca vacía a Explorar', async () => {
  const pinia = newPinia()
  const manga = libraryStore(pinia, [])
  let calls = 0
  manga.loadRecommendationLibrary.mockImplementation(async () => {
    if (++calls === 1) throw new Error('Biblioteca fuera de línea')
    return [{ id: 'activa', name: 'Serie activa', status: 'reading' }, { id: 'terminada', name: 'Serie terminada', status: 'completed' }]
  })
  const wrapper = mountIn(pinia, LibraryView)
  await flushPromises()
  expect(wrapper.text()).toContain('Biblioteca fuera de línea')
  await pickByText(wrapper, 'button', 'Reintentar').trigger('click')
  await flushPromises()
  expect(gridIds(wrapper)).toEqual(['activa'])

  await pickByText(wrapper, '.pill', MANGA_STATUS.completed.label).trigger('click')
  await wrapper.get('input[placeholder="Buscar en mi manga…"]').setValue('sin coincidencias')
  await nextTick()
  expect(wrapper.text()).toContain('Sin resultados para ese filtro.')
  await pickByText(wrapper, 'button', 'Quitar filtros').trigger('click')
  await nextTick()
  expect(wrapper.get('input[placeholder="Buscar en mi manga…"]').element.value).toBe('')
  expect(gridIds(wrapper)).toEqual(['activa'])

  const emptyPinia = newPinia()
  const emptyManga = libraryStore(emptyPinia, [])
  const ui = useUiStore(emptyPinia)
  const goto = vi.spyOn(ui, 'goto')
  emptyManga.loadRecommendationLibrary.mockResolvedValue([])
  const empty = mountIn(emptyPinia, LibraryView)
  await flushPromises()
  await pickByText(empty, 'button', 'Explorar fuentes').trigger('click')
  expect(goto).toHaveBeenCalledWith('explore')
})

it('fila 7: revisa duplicados, repite la consulta y abre el registro elegido en MangaModal', async () => {
  const pinia = newPinia()
  const manga = libraryStore(pinia, [])
  api.get.mockImplementation(async url => url === '/api/library/duplicates'
    ? { count: 1, checked: { folders: 1, tracking: 0 }, groups: [{ id: 'g1', confidence: 'exact', scope: 'folders', reason: 'ID coincidente', records: [{ id: 'r1', kind: 'folder', name: 'Serie duplicada', chapter_count: 2 }] }] }
    : url.startsWith('/api/library/') ? { chapters: [{ chapter: '1', page_count: 5 }] } : {})
  const library = mountIn(pinia, LibraryView)
  const detail = mountIn(pinia, MangaModal)
  await flushPromises()
  await library.get('[aria-label="Más herramientas de la biblioteca"]').trigger('click')
  await pickByText(library, '.cm__it', 'Revisar duplicados').trigger('click')
  await flushPromises()
  expect(library.text()).toContain('Serie duplicada')
  await library.get('[aria-label="Volver a revisar"]').trigger('click')
  await flushPromises()
  expect(api.get.mock.calls.filter(([url]) => url === '/api/library/duplicates')).toHaveLength(2)
  await library.get('[aria-label="Abrir en la biblioteca"]').trigger('click')
  await flushPromises()
  expect(manga.current).toMatchObject({ id: 'Serie duplicada', name: 'Serie duplicada' })
  expect(detail.get('.modal__title').text()).toBe('Serie duplicada')
})

it('fila 8: Locales distingue el escaneo fallido, reintenta, abre volúmenes y solicita la lectura', async () => {
  const pinia = newPinia()
  libraryStore(pinia, [])
  const ui = useUiStore(pinia)
  ui.currentView = 'library'
  ui.tabs.lib = 'downloaded'
  let scans = 0
  api.get.mockImplementation(async url => {
    if (url === '/api/cbz/list' && ++scans === 1) throw new Error('Escaneo interrumpido')
    if (url === '/api/cbz/list') return [{ title: 'Colección local', volume_count: 1 }]
    if (url.startsWith('/api/cbz/volumes?')) return [{ name: 'Tomo 1.cbz', page_count: 12, ext: '.cbz' }]
    if (url.startsWith('/api/cbz/pages?')) return { pages: ['/pagina-1.jpg'] }
    return {}
  })
  const wrapper = mountIn(pinia, LibraryHub)
  await flushPromises()
  await pickByText(wrapper, '.subnav__tab', 'Locales').trigger('click')
  await vi.dynamicImportSettled()
  await flushPromises()
  await nextTick()
  expect(wrapper.text()).toContain('No se pudo leer la carpeta de Mangas.')
  expect(wrapper.text()).not.toContain('No hay archivos CBZ/CBR')
  await pickByText(wrapper, 'button', 'Reintentar').trigger('click')
  await flushPromises()
  await wrapper.get('.lc').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('Tomo 1.cbz')
  await wrapper.get('.vol').trigger('click')
  await flushPromises()
  expect(api.get).toHaveBeenCalledWith('/api/cbz/pages?manga=Colecci%C3%B3n%20local&volume=Tomo%201.cbz')
  expect(useMangaStore(pinia).reader).toBeTruthy()
  expect(useMangaStore(pinia).pages).toEqual(['/pagina-1.jpg'])
})

it('fila 9: empieza en el primer capítulo disponible cuando no hay progreso', async () => {
  const pinia = newPinia()
  const { manga, wrapper } = mangaModal(pinia, { chapters: [{ chapter: '3' }, { chapter: '1' }], progress: {} })
  expect(wrapper.text()).toContain('Empezar a leer')
  await wrapper.get('.hgo').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/reader/read_chapter', { title: 'Estante', chapter: '1', source: 'auto' })
  expect(manga.reader).toMatchObject({ title: 'Estante', chapter: '1' })
})

it('fila 10: bloquea el alta en curso o duplicada y aplica el estado elegido', async () => {
  const pinia = newPinia()
  const { manga, wrapper } = mangaModal(pinia, { current: { id: 'md-77', name: 'Obra externa', trackedOnly: true, trackedId: 'tracked-77', al_id: 77 } })
  const discovery = useDiscoveryStore(pinia)
  discovery.libraryTitles = []
  let finishAdd
  api.get.mockImplementation(async url => url === '/api/mangadex/local_library' ? [] : {})
  api.post.mockImplementation(url => url === '/api/mangadex/local_library/add'
    ? new Promise(resolve => { finishAdd = () => resolve({ success: true }) })
    : Promise.resolve({}))
  await flushPromises()

  const add = () => pickByText(wrapper, 'button', 'Añadir a biblioteca') || pickByText(wrapper, 'button', 'Añadiendo…') || pickByText(wrapper, 'button', 'En biblioteca')
  await add().trigger('click')
  await flushPromises()
  expect(pickByText(wrapper, 'button', 'Añadiendo…').element.disabled).toBe(true)
  finishAdd()
  await flushPromises()
  expect(pickByText(wrapper, 'button', 'En biblioteca').element.disabled).toBe(true)

  const status = wrapper.findAllComponents(Select).find(select => select.props('ariaLabel') === 'Estado de lectura')
  status.vm.$emit('change', 'reading')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/mangadex/local_library/status', { manga_id: 'tracked-77', status: 'reading' })
  expect(manga.current.status).toBe('reading')
  expect(api.post.mock.calls.filter(([url]) => url === '/api/mangadex/local_library/add')).toHaveLength(1)
})

it('fila 11: alterna el leído y abre el capítulo explícitamente en original', async () => {
  const pinia = newPinia()
  const { manga, wrapper } = mangaModal(pinia)
  const row = wrapper.get('li[data-manga-chapter="1"]')
  await row.get('button[data-tip="Marcar leído"]').trigger('click')
  expect(manga.isChapterRead('1')).toBe(true)
  await row.get('button[data-tip="Marcar no leído"]').trigger('click')
  expect(manga.isChapterRead('1')).toBe(false)
  await row.get('button[data-tip="Leer el arte original (sin escalar ni traducir)"]').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/reader/read_chapter', { title: 'Estante', chapter: '1', source: 'original' })
})

it('fila 12: ofrece 4K, reparación parcial y cancelación de un trabajo activo', async () => {
  const pinia = newPinia()
  const { manga, wrapper } = mangaModal(pinia, { chapters: [{ chapter: '1' }, { chapter: '2' }, { chapter: '3' }], upscaled: { 1: 'partial' } })
  manga.upTasks = { 3: 'task-3' }
  manga.upscale = { 'task-3': { status: 'upscaling', title: 'Estante', chapter: '3', progress: 2, total: 5 } }
  const upscale = vi.spyOn(manga, 'upscaleChapter').mockResolvedValue(true)
  const repair = vi.spyOn(manga, 'repairChapter').mockResolvedValue()
  const cancel = vi.spyOn(manga, 'cancelUpscale').mockResolvedValue()
  await nextTick()

  await wrapper.get('li[data-manga-chapter="2"] [data-tip="Escalar a 4K"]').trigger('click')
  await wrapper.get('li[data-manga-chapter="1"] [data-tip="Reparar upscale"]').trigger('click')
  await wrapper.get('li[data-manga-chapter="3"] [data-tip="Cancelar"]').trigger('click')
  expect(upscale).toHaveBeenCalledWith('2', {})
  expect(repair).toHaveBeenCalledWith('1')
  expect(cancel).toHaveBeenCalledWith('3')
})

it('fila 14: selecciona páginas y modelo, inicia el escalado y permite cancelar el selector', async () => {
  const pinia = newPinia()
  const { manga, wrapper } = mangaModal(pinia, {
    models: { colorA: 'APISR', colorB: 'APISR detallado' }, modelsColor: { colorA: true, colorB: true }, colorModel: 'colorA',
  })
  api.get.mockImplementation(async url => url.includes('/api/upscale/color_pages?')
    ? { folder: '/serie', pages: [{ name: 'p1.jpg', url: '/p1.jpg' }, { name: 'p2.jpg', url: '/p2.jpg' }] }
    : {})
  await wrapper.get('li[data-manga-chapter="1"] .ib--color').trigger('click')
  await flushPromises()
  await wrapper.get('.cpk__cancel').trigger('click')
  expect(manga.colorPicker.open).toBe(false)

  await wrapper.get('li[data-manga-chapter="1"] .ib--color').trigger('click')
  await flushPromises()
  await wrapper.findAll('.cpk__pg')[0].trigger('click')
  await wrapper.findAll('.cpk__pg')[1].trigger('click')
  expect(wrapper.get('.cpk__run').element.disabled).toBe(true)
  await wrapper.findAll('.cpk__pg')[1].trigger('click')
  const model = wrapper.findAllComponents(Select).find(select => select.props('ariaLabel') === 'Modelo a color')
  model.vm.$emit('change', 'colorB')
  await wrapper.get('.cpk__run').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/upscale/upscale_pages', expect.objectContaining({
    title: 'Estante', chapter: '1', model: 'colorB', pages: ['p2.jpg'],
  }))
})

it('fila 15: limita descarga y escalado a candidatos, marca leídos y limpia la selección', async () => {
  const pinia = newPinia()
  const { manga, wrapper } = mangaModal(pinia, {
    chapters: [{ chapter: '1', page_count: 12 }],
    sourceChapters: [{ id: 'source-2', chapterNorm: '2', pageCount: 10 }],
  })
  const download = vi.spyOn(manga, 'downloadChapters').mockResolvedValue(['2'])
  const upscale = vi.spyOn(manga, 'upscaleChapters').mockResolvedValue()
  await wrapper.get('.batchhead__all').trigger('click')
  expect(wrapper.text()).toContain('1 descargados · 1 por descargar')
  expect(wrapper.find('.batchbar__acts .hbtn--accent').exists()).toBe(true)
  expect(pickByText(wrapper, '.batchbar__acts .hbtn', 'Escalar 4K').exists()).toBe(true)
  await wrapper.get('.batchbar__acts .hbtn--accent').trigger('click')
  expect(download).toHaveBeenCalledWith(['2'], expect.any(Object))

  await wrapper.get('.batchhead__all').trigger('click')
  await pickByText(wrapper, '.batchbar__acts button', 'Marcar leídos').trigger('click')
  expect(manga.isChapterRead('1')).toBe(true)
  expect(manga.isChapterRead('2')).toBe(true)

  await wrapper.get('.batchhead__all').trigger('click')
  await pickByText(wrapper, '.batchbar__acts .hbtn', 'Escalar 4K').trigger('click')
  expect(upscale).toHaveBeenCalledWith(['1'], { excludePages: [] })
  await wrapper.get('.batchhead__all').trigger('click')
  await wrapper.get('[aria-label="Limpiar selección"]').trigger('click')
  expect(wrapper.find('.batchbar').exists()).toBe(false)
})

it('ordena las altas del mismo día y busca también por el título de seguimiento', async () => {
  const pinia = newPinia()
  rememberedRef('library:sort', 'added').value = 'added'
  libraryStore(pinia, [
    { id: 'A', name: 'A' },
    { id: 'B', name: 'B', added_at: '2026-10-02', added_order: 1 },
    { id: 'C', name: 'C', added_at: '2026-10-02', added_order: 2, tracked_title: 'Jardín de flores' },
  ])
  const wrapper = mountIn(pinia, LibraryView)
  await flushPromises()
  expect(gridIds(wrapper)).toEqual(['C', 'B', 'A'])
  await wrapper.get('input[placeholder="Buscar en mi manga…"]').setValue('jardin')
  expect(gridIds(wrapper)).toEqual(['C'])
})

it('recupera la cola y el progreso por obra sin esperar al hover ni a otro POST', async () => {
  const { manga, wrapper } = mangaModal(newPinia(), { chapters: [{ chapter: '1' }, { chapter: '2' }] })
  manga.upscale = {
    lote: { title: 'Estante', chapter: '1', status: 'upscaling', waiting: true, total: 10 },
    otro: { title: 'Otro', chapter: '2', status: 'upscaling', color: true },
  }
  await nextTick()
  const row = wrapper.get('[data-manga-chapter="1"]')
  expect(row.text()).toContain('Escalado en cola')
  expect(wrapper.find('[data-manga-chapter="2"] .chap__job').exists()).toBe(false)
  Object.assign(manga.upscale.lote, { waiting: false, progress: 6 })
  await nextTick()
  expect(row.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('60')
  manga.upscale.lote.status = 'done'
  await nextTick()
  expect(row.find('.chap__job').exists()).toBe(false)
  expect(row.find('[data-tip="Escalar a 4K"]').exists()).toBe(true)
})

it('muestra la descarga de una fuente con y sin total conocido', async () => {
  const { manga, wrapper } = mangaModal(newPinia(), { sourceChapters: [{ id: 'source-2', chapterNorm: '2', pageCount: 10 }] })
  manga.downloads = { dl: { title: 'Estante', chapter: '2', status: 'downloading', progress: 3 } }
  await nextTick()
  const row = wrapper.get('[data-manga-chapter="2"]')
  expect(row.text()).toContain('Descargando')
  expect(row.get('[role="progressbar"]').attributes('aria-valuenow')).toBeUndefined()
  manga.downloads.dl.total = 10
  await nextTick()
  expect(row.text()).toContain('30%')
})

it('conserva la obra de un lote aunque cambie la ficha mientras se encola', async () => {
  const { manga } = mangaModal(newPinia(), { chapters: [{ chapter: '1' }, { chapter: '2' }] })
  const start = vi.spyOn(manga, 'upscaleChapter').mockImplementation(async () => {
    manga.current = { id: 'Otra', name: 'Otra' }
    return true
  })
  await manga.upscaleChapters(['1', '2'])
  expect(start.mock.calls.map(([, opts]) => opts.title)).toEqual(['Estante', 'Estante'])
})

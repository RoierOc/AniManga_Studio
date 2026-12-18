// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { Storage } from 'happy-dom'

const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: apiMock }))
vi.mock('@/lib/useModal', () => ({ useModal: () => {}, modalDepth: { value: 0 } }))
vi.mock('@/lib/coverColor', () => ({ coverRGB: vi.fn().mockResolvedValue(null), vivid: vi.fn() }))

import { useNovelsStore } from '@/stores/novels'
import { useDiscoveryStore } from '@/stores/discovery'
import NovelBrowse from '@/components/manga/NovelBrowse.vue'
import NovelVersions from '@/components/manga/NovelVersions.vue'
import NovelModal from '@/components/manga/NovelModal.vue'
import NovelReader from '@/components/manga/NovelReader.vue'
import Discover from '@/views/manga/Discover.vue'
import WorkInfoModal from '@/components/manga/WorkInfoModal.vue'

let pinia, wrappers = []
function render(component, options = {}) {
  const w = mount(component, { attachTo: document.body, ...options, global: { plugins: [pinia], ...(options.global || {}) } })
  wrappers.push(w)
  return w
}
function btn(w, text) {
  const b = [...w.findAll('button'), ...[...document.body.querySelectorAll('button')].map(element => ({
    element, text: () => element.textContent,
    trigger: async event => { element.dispatchEvent(new MouseEvent(event, { bubbles: true })); await flushPromises() },
  }))]
    .find(x => x.text().replace(/\s+/g, ' ').trim() === text)
  if (!b) throw new Error(`Botón no encontrado: ${text}`)
  return b
}
const chapters = [{ name: 'Prólogo' }, { name: 'Capítulo 1: Inicio' }, { name: 'Final' }]

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
  pinia = createPinia(); setActivePinia(pinia)
  apiMock.get.mockReset().mockImplementation(async path => path === '/api/novels/library' ? [] : path.includes('/search') ? [] : {}); apiMock.post.mockReset().mockResolvedValue({ success: true })
  document.body.innerHTML = ''
})
afterEach(() => { wrappers.splice(0).forEach(w => w.unmount()); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = '' })

describe('paridad de novelas y descubrimiento · Prisma PC', () => {
  it('fila 24: ejecuta búsqueda del catálogo, bloquea orden con texto, limpia y cambia los cuatro órdenes', async () => {
    const s = useNovelsStore(); s.browseOpen = true
    apiMock.get.mockImplementation(async path => path.includes('/search') ? { novels: [] } : { novels: [], total: 0 })
    const w = render(NovelBrowse)
    const input = document.body.querySelector('input[type="search"]')
    input.value = 'Luna'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true })); await flushPromises()
    expect(apiMock.get).toHaveBeenCalledWith(expect.stringContaining('q=Luna'))
    expect(btn(w, 'A–Z').element.disabled).toBe(true)
    document.body.querySelector('button[aria-label="Limpiar"]').click(); await flushPromises()
    for (const [label, id] of [['Populares','views'],['Mejor valoradas','rating'],['Más capítulos','chapters'],['A–Z','title']]) {
      await btn(w, label).trigger('click'); await flushPromises(); expect(s.browseSort).toBe(id)
    }
  })

  it('fila 25: añade novela disponible y Leer espera el alta antes de abrir el lector', async () => {
    const s = useNovelsStore(), n = { path: 'luna', name: 'Luna', chapters: 3 }
    s.browseOpen = true; s.browseItems = [n]
    const w = render(NovelBrowse)
    document.body.querySelectorAll('.nc__btn')[1].click(); await flushPromises()
    expect(apiMock.post).toHaveBeenCalled()
    s.library = []; s._adding = {}
    const add = vi.spyOn(s, 'addToLibrary').mockImplementation(() => new Promise(resolve => setTimeout(resolve, 1)))
    const open = vi.spyOn(s, 'openReader').mockImplementation(() => {})
    document.body.querySelectorAll('.nc__btn')[0].click(); await new Promise(resolve => setTimeout(resolve, 5)); await flushPromises()
    expect(add).toHaveBeenCalledWith(n, n.name); expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 'novel:skynovels:luna' }))
  })

  it('fila 26: busca versiones, conserva fallos de fuentes, abre una edición y bloquea duplicados', async () => {
    const s = useNovelsStore()
    s.findQuery = 'Luna'; s.versions = [{ pluginId: 'p', path: 'luna', name: 'Luna ES', lang: 'Español', chapters }]
    s.findSources = [{ id: 'Fuente caída', status: 'error' }]; s.tried = ['Luna']; s.library = []
    const open = vi.spyOn(s, 'openDetail').mockResolvedValue(undefined)
    s.finding = false
    const w = render(NovelVersions, { props: { title: 'Luna' } }); await flushPromises()
    expect(w.text()).toContain('Fuente caída')
    await btn(w, 'Abrir').trigger('click'); expect(open).toHaveBeenCalledWith(expect.objectContaining({ title: 'Luna', novel: s.versions[0] }))
    s.library = [{ novel: { pluginId: 'p', path: 'luna' } }]; await w.vm.$nextTick()
    expect(btn(w, 'Añadida').element.disabled).toBe(true)
    await btn(w, 'Buscar de nuevo').trigger('click'); expect(apiMock.get).toHaveBeenCalled()
  })

  it('fila 27: reinicia carga fallida, filtra capítulo y abre desde índice cero o elegido', async () => {
    const s = useNovelsStore()
    s.detail = { novelId: 'n', pluginId: 'p', path: 'luna', title: 'Luna' }
    s.novel = { ...s.detail, chapters }; s.novelError = 'fallo'; s.chapterErrorIndex = 1
    const retry = vi.spyOn(s, 'openNovel').mockResolvedValue(undefined)
    const read = vi.spyOn(s, 'openReader').mockResolvedValue(undefined)
    const w = render(NovelModal); await flushPromises()
    await btn(w, 'Reintentar').trigger('click')
    expect(retry).toHaveBeenCalledWith('p', 'luna', 'Luna')
    s.novelError = ''
    const search = document.body.querySelector('input.chsearch'); search.value = '3'; search.dispatchEvent(new Event('input', { bubbles: true })); await flushPromises()
    expect(document.body.querySelectorAll('.ch')).toHaveLength(1)
    document.body.querySelector('.ch').click(); await flushPromises()
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ novel: expect.objectContaining({ pluginId: 'p', path: 'luna' }) }), 2)
    s.progress = { n: { chapterIndex: 2, chapterName: 'Final' } }; await flushPromises()
    document.body.querySelectorAll('.hbtn')[1].click(); await flushPromises(); expect(read).toHaveBeenLastCalledWith(expect.anything(), 0)
  })

  it('fila 28: tabla de contenidos busca por número, cambia capítulo y guarda scroll tras 400 ms', async () => {
    vi.useFakeTimers()
    const s = useNovelsStore(); s.novel = { chapters }; s.reader = { novelId: 'n', chapterIndex: 1, chapterName: 'Capítulo 1' }
    s.chapterHtml = '<p>Texto</p>'; s.chapterMinutes = 1
    const go = vi.spyOn(s, 'goChapter').mockResolvedValue(undefined), save = vi.spyOn(s, 'saveProgress')
    const w = render(NovelReader); await flushPromises(); await btn(w, 'Capítulos').trigger('click')
    const ti = document.body.querySelector('.nr__toc-search'); ti.value = '3'; ti.dispatchEvent(new Event('input', { bubbles: true })); await flushPromises()
    expect(document.body.querySelectorAll('.nr__toc-item')).toHaveLength(1)
    document.body.querySelector('[data-i="2"]').click(); expect(go).toHaveBeenCalledWith(2, 0)
    await flushPromises(); save.mockClear()
    const scroller = document.body.querySelector('.nr__scroll')
    let scroll = 100
    Object.defineProperties(scroller, { scrollHeight: { value: 300 }, clientHeight: { value: 100 }, scrollTop: { get: () => scroll, set: value => { scroll = value }, configurable: true } })
    scroller.dispatchEvent(new Event('scroll')); await vi.advanceTimersByTimeAsync(399); expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1); expect(save).toHaveBeenLastCalledWith(50)
  })

  it('fila 29: aplica tema, fuente, tamaño, interlineado y ancho con setSetting', async () => {
    const s = useNovelsStore(); s.novel = { chapters }; s.reader = { novelId: 'n', chapterIndex: 0, chapterName: 'Prólogo' }
    const setting = vi.spyOn(s, 'setSetting')
    const w = render(NovelReader); await flushPromises(); document.body.querySelector('.nr__setwrap .nr__btn').click(); await flushPromises()
    for (const label of ['Sepia','Sans']) await btn(w, label).trigger('click')
    const ranges = [...document.body.querySelectorAll('input[type="range"]')]
    for (const [i, value] of [[0,'1.2'],[1,'1.8'],[2,'40']]) { ranges[i].value = value; ranges[i].dispatchEvent(new Event('input', { bubbles: true })) }
    expect(setting).toHaveBeenCalledWith('theme', 'sepia'); expect(setting).toHaveBeenCalledWith('serif', false)
    expect(setting).toHaveBeenCalledWith('fontSize', 1.2); expect(setting).toHaveBeenCalledWith('lineHeight', 1.8); expect(setting).toHaveBeenCalledWith('measure', 40)
  })

  it('fila 30: reintenta, marca leído y avanza; bloquea lectura ya guardada', async () => {
    const s = useNovelsStore(); s.novel = { chapters }; s.reader = { novelId: 'n', chapterIndex: 1, chapterName: 'Capítulo 1', read: false, readSaving: false }
    s.chapterError = 'fallo'; s.chapterErrorIndex = 1
    const go = vi.spyOn(s, 'goChapter').mockResolvedValue(undefined), mark = vi.spyOn(s, 'markChapterRead').mockResolvedValue(undefined)
    const w = render(NovelReader)
    await btn(w, 'Reintentar').trigger('click'); expect(go).toHaveBeenCalledWith(1, 0)
    s.chapterError = ''; s.chapterHtml = '<p>texto</p>'; await flushPromises()
    await btn(w, 'Marcar como leído').trigger('click'); expect(mark).toHaveBeenCalled()
    await btn(w, 'Siguiente capítulo').trigger('click'); expect(go).toHaveBeenLastCalledWith(2, 0)
    s.reader.read = true; await w.vm.$nextTick(); expect(btn(w, 'Lectura registrada').element.disabled).toBe(true)
  })

  it('fila 31: Escape cierra paneles en orden y teclas navegan sin interceptar controles', async () => {
    const s = useNovelsStore(); s.novel = { chapters }; s.reader = { novelId: 'n', chapterIndex: 1, chapterName: 'Capítulo 1' }
    const go = vi.spyOn(s, 'goChapter').mockResolvedValue(undefined), close = vi.spyOn(s, 'closeReader')
    const w = render(NovelReader); await flushPromises(); await btn(w, 'Capítulos').trigger('click')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await flushPromises(); expect(document.body.querySelector('.nr__toc')).toBeNull(); expect(close).not.toHaveBeenCalled()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })); expect(go).toHaveBeenCalledWith(2, 0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' })); expect(go).toHaveBeenLastCalledWith(0, 0)
    const input = document.createElement('input'); document.body.append(input); input.focus(); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(go).toHaveBeenCalledTimes(2)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); expect(close).toHaveBeenCalled()
  })

  it('filas 63–67: búsqueda, filtros, menús, error/vacío, paginación y apertura de ficha', async () => {
    const s = useDiscoveryStore(); s.genreCatalog = [{ value: 'action', label: 'Acción' }]
    const w = render(Discover); await flushPromises()
    await flushPromises()
    const q = w.get('input[aria-label="Buscar por título"]'); await q.setValue('Luna'); await q.trigger('keyup.enter'); await flushPromises()
    expect(apiMock.get).toHaveBeenCalledWith(expect.stringContaining('q=Luna'))
    await btn(w, 'Manhwa').trigger('click'); await flushPromises(); expect(s.type).toBe('manhwa')
    await btn(w, 'Género').trigger('click'); await btn(w, 'Acción').trigger('click'); await flushPromises(); expect(s.genres).toEqual(['action'])
    await w.find('.chip').trigger('click'); await flushPromises(); expect(s.genres).toEqual([])
    await btn(w, 'Popularidad').trigger('click'); await btn(w, 'Mejor valorados').trigger('click'); await flushPromises(); expect(s.sort).toBe('rating')
    document.body.click(); expect(w.get('[aria-expanded="false"]').exists()).toBe(true)
    s.error = 'Error de catálogo'; await w.vm.$nextTick(); await btn(w, 'Reintentar').trigger('click'); await flushPromises()
    s.error = ''; s.items = []; s.query = 'vacía'; await w.vm.$nextTick(); await btn(w, 'Quitar filtros').trigger('click'); await flushPromises(); expect(s.query).toBe('')
    s.items = [{ id: 'luna', title: 'Luna', type: 'manga' }]; s.hasMore = true; await w.vm.$nextTick()
    const more = vi.spyOn(s, 'loadMore').mockResolvedValue(undefined); await btn(w, 'Cargar más').trigger('click'); expect(more).toHaveBeenCalled()
    const open = vi.spyOn(s, 'openWork').mockResolvedValue(undefined)
    await w.findComponent({ name: 'WorkCard' }).vm.$emit('select', s.items[0]); expect(open).toHaveBeenCalledWith(s.items[0])
  })

  it('filas 68–69: pasa obra legible al manga central, evita altas repetidas y crea enlaces solo con IDs', async () => {
    const d = useDiscoveryStore(), s = useNovelsStore()
    d.work = { id: 'w2', title: 'Luna 2', ids: {} }
    const open = vi.spyOn((await import('@/stores/manga')).useMangaStore(), 'openFromWork').mockResolvedValue(undefined)
    const add = vi.spyOn(d, 'addToLibrary').mockImplementation(() => {})
    const w = render(WorkInfoModal); await flushPromises()
    d._adding.w2 = true; await flushPromises(); expect(document.body.querySelector('.wm__add').disabled).toBe(true)
    d._adding.w2 = false; await d.addToLibrary(d.work); expect(add).toHaveBeenCalled()
    d.libraryTitles = ['luna 2']; await flushPromises(); expect(btn(w, 'En biblioteca').element.disabled).toBe(true)
    d.work = { id: 'w', title: 'Luna', readable: true, type: 'manga', ids: { anilist: 12, mal: 34 } }; await flushPromises()
    expect([...document.body.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(['https://anilist.co/manga/12','https://myanimelist.net/manga/34'])
    await btn(w, 'Ver versiones y leer').trigger('click'); await flushPromises()
    expect(d.work).toBeNull(); expect(open).toHaveBeenCalledWith(expect.objectContaining({ title: 'Luna' }))
    expect(s).toBeTruthy()
  })
})

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }))

import ExploreView from '@/views/ExploreView.vue'
import MangaDexView from '@/views/MangaDexView.vue'
import SourcesView from '@/views/SourcesView.vue'
import SourceSelector from '@/components/manga/SourceSelector.vue'
import SourceDetailModal from '@/components/manga/SourceDetailModal.vue'
import { useUiStore } from '@/stores/ui'
import { useMangadexStore } from '@/stores/mangadex'
import { useSourcesStore } from '@/stores/sources'
import { useDiscoveryStore } from '@/stores/discovery'

let pinia
const wrappers = []
function render(component, options = {}) {
  const w = mount(component, { attachTo: document.body, ...options, global: { plugins: [pinia], ...(options.global || {}) } })
  wrappers.push(w)
  return w
}
function btn(w, name) {
  const b = w.findAll('button').find(x => x.text().replace(/\s+/g, ' ').trim() === name)
  if (!b) throw new Error(`No existe el botón «${name}»`)
  return b
}

beforeEach(() => {
  pinia = createPinia(); setActivePinia(pinia)
  vi.clearAllMocks()
  mocks.get.mockResolvedValue([]); mocks.post.mockResolvedValue({})
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() })
})
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ''
})

describe('paridad de Explorar y Fuentes · Prisma PC', () => {
  it('fila 52: cambia MangaDex/Fuentes y conserva las dos vistas visitadas', async () => {
    mocks.get.mockImplementation(async path => path.includes('/health') ? { online: true } : [])
    const ui = useUiStore(pinia)
    const w = render(ExploreView, { global: { stubs: { MangaDexView, SourcesView } } })
    await w.findAll('[role="tab"]').find(t => t.text().includes('Fuentes')).trigger('click')
    await flushPromises()
    expect(ui.tabs.exp).toBe('sources')
    expect(w.findAll('[role="tab"]')).toHaveLength(2)
    expect(w.findAll('[role="tab"]')[1].attributes('aria-selected')).toBe('true')
    await w.findAll('[role="tab"]').find(t => t.text().includes('MangaDex')).trigger('click')
    expect(ui.tabs.exp).toBe('mangadex')
  })

  it('filas 53–55: busca MangaDex, cambia catálogo y orden AniList; seguidos diferencia sesión, error y reintento', async () => {
    const md = useMangadexStore(pinia)
    mocks.get.mockImplementation(async path => path.includes('/check') ? { authenticated: false } : path.includes('/popular') ? { results: [], total: 0 } : [])
    const w = render(MangaDexView)
    await flushPromises()
    md.query = 'Frieren'
    await w.get('input[type="search"]').trigger('keyup.enter')
    await flushPromises()
    expect(mocks.get).toHaveBeenCalledWith(expect.stringContaining('/api/mangadex/search?q=Frieren'))
    await btn(w, 'Recientes').trigger('click'); await flushPromises()
    expect(mocks.get).toHaveBeenCalledWith(expect.stringContaining('type=latest'))
    await btn(w, 'Mejor valorados').trigger('click'); await flushPromises()
    expect(mocks.get).toHaveBeenCalledWith(expect.stringContaining('type=rating'))
    await btn(w, '★ AniList Top').trigger('click'); await flushPromises()
    await btn(w, 'Popularidad').trigger('click'); await flushPromises()
    expect(md.alSort).toBe('POPULARITY_DESC')
    expect(mocks.get).toHaveBeenCalledWith(expect.stringContaining('sort=POPULARITY_DESC&page=1'))
    md.alGenres = [{ name: 'Drama', type: 'genre' }]; await w.vm.$nextTick()
    await btn(w, 'Drama').trigger('click'); await flushPromises()
    expect(md.alFilter).toBe('Drama')
    md.alHasMore = true; md.alTop = [{ al_id: 1, title: 'Página uno' }]; await w.vm.$nextTick()
    await btn(w, 'Cargar más').trigger('click'); await flushPromises()
    expect(mocks.get).toHaveBeenCalledWith(expect.stringContaining('page=2'))
    await btn(w, '♥ Seguidos').trigger('click'); await flushPromises()
    expect(w.text()).toContain('Inicia sesión en MangaDex')
    await btn(w, 'Iniciar sesión en MangaDex').trigger('click'); await flushPromises()
    expect(mocks.post).toHaveBeenCalledWith('/api/mangadex/login', {})
    md.authed = true; md.followedLoaded = true; md.followed = []; md.error = 'sin conexión'; await w.vm.$nextTick()
    expect(w.text()).toContain('No se pudo cargar tu lista de MangaDex.')
    await btn(w, 'Reintentar').trigger('click'); await flushPromises()
    expect(mocks.get).toHaveBeenCalledWith('/api/mangadex/library')
  })

  it('fila 56: añade desde menú de tarjeta y abre ficha con leer/descargar separados', async () => {
    const md = useMangadexStore(pinia), disco = useDiscoveryStore(pinia)
    md.popular = [{ id: 'md-id', title: 'Obra de prueba', contentRating: 'safe' }]
    md.localIds = []
    mocks.post.mockResolvedValue({ ok: true })
    const w = render(MangaDexView, { global: { stubs: { MdCard: { props: ['manga'], emits: ['menu'], template: '<article @contextmenu.prevent="$emit(\'menu\',{ev:$event,manga})">{{manga.title}}</article>' } } } })
    await w.find('article').trigger('contextmenu', { clientX: 8, clientY: 8 })
    const menu = [...document.querySelectorAll('[role="menuitem"]')].find(x => x.textContent.includes('Añadir a mi biblioteca'))
    expect(menu).toBeTruthy(); menu.click(); await flushPromises()
    expect(mocks.post).toHaveBeenCalledWith('/api/mangadex/local_library/add', { manga: expect.objectContaining({ id: 'md-id', title: 'Obra de prueba' }) })
    expect(disco).toBeTruthy()
    md.detail = { id: 'md-id', title: 'Obra de prueba' }; md.chapters = [{ id: 'ch1', chapter: '1', language: 'en' }]
    const modal = render((await import('@/components/manga/MdDetailModal.vue')).default)
    await modal.vm.$nextTick()
    expect(modal.exists()).toBe(true)
    expect(document.body.textContent).toContain('Cap. 1')
  })

  it('filas 57–59: distingue Suwayomi arrancando/offline, filtra fuentes sin alterar selección y conserva favorito ante fallo local', async () => {
    const sources = useSourcesStore(pinia)
    const w = render(SourcesView, { global: { stubs: { SourceDetailModal: true } } })
    sources.checked = true; sources.starting = true; sources.online = false; await w.vm.$nextTick()
    expect(w.text()).toContain('Arrancando el servidor de fuentes')
    sources.starting = false; await w.vm.$nextTick(); expect(w.text()).toContain('Reintentar')
    const health = vi.spyOn(sources, 'checkHealth').mockResolvedValue()
    await btn(w, 'Reintentar').trigger('click'); expect(health).toHaveBeenCalled()
    const storageFail = { getItem: () => null, setItem: () => { throw Error('quota') } }
    vi.stubGlobal('localStorage', storageFail)
    const sel = render(SourceSelector, { props: { sources: [{ id: 1, name: 'Alpha', lang: 'es' }, { id: 2, name: 'Beta', lang: 'en' }], selected: [1] } })
    await sel.get('[aria-label="Buscar fuente"]').setValue('Beta')
    expect(sel.text()).toContain('Beta'); expect(sources.activeSources).toEqual([])
    expect(sel.emitted('all')).toBeUndefined()
    await sel.get('[data-source="2"]').trigger('click')
    expect(sel.emitted('toggle')).toEqual([[2]])
    await btn(sel, 'Seleccionar todas').trigger('click'); await btn(sel, 'Limpiar selección').trigger('click')
    expect(sel.emitted('all')).toHaveLength(1); expect(sel.emitted('clear')).toHaveLength(1)
    await sel.get('button[aria-label="Guardar favorita: Beta"]').trigger('click')
    expect(sel.get('[role="alert"]').text()).toContain('se conserva durante esta sesión')
    expect(sel.get('[aria-label="Quitar de favoritas: Beta"]').attributes('aria-pressed')).toBe('true')
  })

  it('filas 60–62: busca/populares y abre ficha por fuente; evita reinicio si se cancela y ejecuta recarga', async () => {
    const s = useSourcesStore(pinia), ui = useUiStore(pinia)
    mocks.get.mockImplementation(async path => path.includes('/health') ? { online: true } : path === '/api/library' ? [] : path.endsWith('/chapters') ? [{ id: 'c1', chapterNumber: 1 }] : path.includes('/manga/') ? {} : { pages: [] })
    s.online = true; s.checked = true; s.sources = [{ id: 1, name: 'Fuente ES', lang: 'es' }]; s.activeSources = [1]; s.query = 'Nana'
    s.resultGroups = [{ source: s.sources[0], results: [{ id: 'm1', title: 'Nana', sourceId: 1 }] }]
    const w = render(SourcesView, { global: { stubs: { SourceDetailModal: true } } })
    const search = vi.spyOn(s, 'search').mockImplementation(() => {})
    await btn(w, 'Buscar').trigger('click'); expect(search).toHaveBeenCalled()
    const popular = vi.spyOn(s, 'loadPopular').mockImplementation(() => {})
    await btn(w, 'Populares').trigger('click'); expect(popular).toHaveBeenCalled()
    popular.mockRestore()
    const article = w.find('article'); expect(article.exists()).toBe(true); await article.trigger('click')
    expect(s.detail).toMatchObject({ id: 'm1', sourceId: 1, sourceName: 'Fuente ES' })
    s.chapters = [{ id: 'c1', name: 'Capítulo 1' }]; await w.vm.$nextTick()
    const modal = render(SourceDetailModal)
    await flushPromises()
    const add = [...document.body.querySelectorAll('button')].find(b => b.textContent.trim() === 'Añadir')
    expect(add).toBeTruthy(); add.click(); await flushPromises()
    expect(mocks.post).toHaveBeenCalledWith('/api/sources/save_to_library', expect.objectContaining({ title: 'Nana', sourceId: 1, mangaId: 'm1' }))
    expect([...document.body.querySelectorAll('button')].find(b => b.textContent.includes('En biblioteca')).disabled).toBe(true)
    const read = vi.spyOn(s, 'readChapter').mockImplementation(() => {})
    const download = vi.spyOn(s, 'downloadChapter').mockImplementation(() => {})
    const action = label => [...document.body.querySelectorAll('button')].find(b => b.textContent.trim() === label)
    expect(action('Leer')).toBeTruthy(); expect(action('Descargar')).toBeTruthy()
    action('Leer').click(); action('Descargar').click(); await flushPromises()
    expect(read).toHaveBeenCalledWith(s.chapters[0]); expect(download).toHaveBeenCalledWith(s.chapters[0])
    s.failedSources = [{ name: 'Fuente ES' }]; await w.vm.$nextTick()
    expect(w.text()).toContain('1 fuente no respondió: Fuente ES')
    const reload = vi.spyOn(s, 'reloadSources').mockResolvedValue(1)
    ui.confirm = vi.fn().mockResolvedValue(false)
    await btn(w, 'Reiniciar Suwayomi').trigger('click'); await flushPromises()
    expect(reload).not.toHaveBeenCalledWith(true)
    await btn(w, 'Recargar fuentes').trigger('click'); expect(reload).toHaveBeenCalledWith()
    ui.confirm.mockResolvedValue(true)
    await btn(w, 'Reiniciar Suwayomi').trigger('click'); await flushPromises()
    expect(reload).toHaveBeenCalledWith(true)
  })
})

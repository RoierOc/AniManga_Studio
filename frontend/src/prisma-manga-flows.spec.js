// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import Reader from '@/components/manga/Reader.vue'
import { useMangaStore } from '@/stores/manga'
import { useUiStore } from '@/stores/ui'

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({}), del: vi.fn().mockResolvedValue({}) },
}))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn(), onStatus: vi.fn(), sseState: { value: 'open' } }))

if (!globalThis.localStorage) {
  const values = new Map()
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    clear: () => values.clear(),
  }
}

const mounted = []
const restoreDom = []

function replaceProperty(target, key, descriptor) {
  const previous = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, ...descriptor })
  restoreDom.push(() => previous
    ? Object.defineProperty(target, key, previous)
    : delete target[key])
}

async function abrirLector({ chapter = '2', pageCount = 3, startPage = 0, chapters = ['1', '2', '3'] } = {}) {
  const store = useMangaStore()
  store.current = { id: 'Prueba', name: 'Prueba' }
  store.chapters = chapters.map(ch => ({ chapter: ch, title: `Capítulo ${ch}` }))
  store.progress = startPage ? { Prueba: { lastChapter: chapter, lastPage: startPage } } : {}
  store.readerModeOverride.Prueba = 'paged'
  await store.read(chapter)
  const wrapper = mount(Reader, { attachTo: document.body })
  mounted.push(wrapper)
  await flushPromises()
  await wrapper.vm.$nextTick()
  api.post.mockClear()
  return { store, ui: useUiStore(), wrapper }
}

async function actualizar(wrapper) {
  await flushPromises()
  await wrapper.vm.$nextTick()
}

describe('flujos funcionales del lector de manga (paridad Prisma)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    localStorage.clear()
    localStorage.setItem('reader-mode', 'paged')
    localStorage.setItem('reader-dir', 'ltr')
    localStorage.setItem('reader-fit', 'width')
    vi.clearAllMocks()
    vi.stubGlobal('Image', class TestImage {
      set src(value) { this._src = value }
      get src() { return this._src }
    })
    api.post.mockImplementation(async (path, body) => path === '/api/reader/read_chapter'
      ? { pages: Array.from({ length: 3 }, (_, i) => `c${body.chapter}/p${i}.jpg`), source: 'original' }
      : {})
  })

  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount()
    for (const restore of restoreDom.splice(0).reverse()) restore()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('[fila 16] el selector abre un capítulo elegido y muestra sus páginas', async () => {
    const { store, wrapper } = await abrirLector()
    document.querySelector('.rd__ch').click()
    await actualizar(wrapper)
    const row = [...document.querySelectorAll('.rd__chrow')].find(el => el.textContent.includes('Capítulo 3'))
    expect(row).toBeTruthy()
    row.click()
    await actualizar(wrapper)

    expect(store.reader.chapter).toBe('3')
    expect(document.querySelector('.rd__ch').textContent).toContain('3')
    expect(document.querySelector('.rd__img').getAttribute('src')).toBe('/uploads/c3/p0.jpg')
    expect(api.post).toHaveBeenCalledWith('/api/reader/read_chapter', { title: 'Prueba', chapter: '3', source: 'auto' })
  })

  it('[fila 19] oculta comparar sin 4K y activa las dos capas al estar disponible', async () => {
    const { store, wrapper } = await abrirLector()
    expect(document.querySelector('[data-tip="Comparar original / 4K (C)"]')).toBeNull()

    store.upscaled['2'] = true
    await actualizar(wrapper)
    document.querySelector('[data-tip="Comparar original / 4K (C)"]').click()
    await actualizar(wrapper)

    expect(store.compareMode).toBe(true)
    expect(document.querySelector('.rd__cmp-img.rd__cmp-orig').getAttribute('src')).toBe('/uploads/original/c2/p0.jpg')
    expect(document.querySelector('.rd__cmp-img:not(.rd__cmp-orig)').getAttribute('src')).toBe('/uploads/upscaled/c2/p0.jpg')
    document.querySelector('[data-tip="Comparar original / 4K (C)"]').click()
    expect(store.compareMode).toBe(false)
  })

  it('[fila 21] anterior y siguiente navegan y respetan ambos extremos', async () => {
    const { store, wrapper } = await abrirLector()
    const prev = () => document.querySelector('[aria-label="Capítulo anterior"]')
    const next = () => document.querySelector('[aria-label="Capítulo siguiente"]')

    prev().click()
    await actualizar(wrapper)
    expect(store.reader.chapter).toBe('1')
    expect(prev().disabled).toBe(true)
    prev().click()
    expect(store.reader.chapter).toBe('1')

    next().click()
    await actualizar(wrapper)
    next().click()
    await actualizar(wrapper)
    expect(store.reader.chapter).toBe('3')
    expect(next().disabled).toBe(true)
    next().click()
    expect(store.reader.chapter).toBe('3')
    expect(api.post.mock.calls.filter(([path]) => path === '/api/reader/read_chapter').map(([, body]) => body.chapter)).toEqual(['1', '2', '3'])
  })

  it('[fila 21] al terminar el último capítulo ofrece releer y vuelve a la página inicial', async () => {
    const { store, wrapper } = await abrirLector({ chapter: '3', startPage: 2 })
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await actualizar(wrapper)

    expect(document.querySelector('.rd__end-title').textContent).toContain('3')
    expect(document.querySelector('.rd__end-done').textContent).toContain('último capítulo')
    document.querySelector('.rd__end-sbtn').click()
    await actualizar(wrapper)
    expect(store.page).toBe(0)
    expect(document.querySelector('.rd__end')).toBeNull()
  })

  it('[fila 21] Biblioteca cierra el lector desde la tarjeta de fin', async () => {
    const { store, wrapper } = await abrirLector({ chapter: '3', startPage: 2 })
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight' }))
    await actualizar(wrapper)
    const library = [...document.querySelectorAll('.rd__end-sbtn')].find(el => el.textContent.includes('Biblioteca'))
    library.click()
    await actualizar(wrapper)

    expect(store.reader).toBeNull()
    expect(store.pages).toEqual([])
  })

  it('[fila 23] Restablecer zoom limpia escala y paneo desde ajustes', async () => {
    const { store, wrapper } = await abrirLector()
    store.zoom = 1.8
    store.panX = 75
    store.panY = -32
    await actualizar(wrapper)
    document.querySelector('[aria-label="Ajustes de lectura"]').click()
    await actualizar(wrapper)
    const reset = [...document.querySelectorAll('.rd__set button')].find(button => button.textContent.includes('Restablecer zoom'))
    expect(reset).toBeTruthy()
    reset.click()
    await actualizar(wrapper)

    expect(store.zoom).toBe(1)
    expect(store.panX).toBe(0)
    expect(store.panY).toBe(0)
    expect(document.querySelector('.rd__set')?.textContent).not.toContain('Restablecer zoom')
  })

  it('[fila 23] pantalla completa usa la API y salir cierra lector y fullscreen', async () => {
    let fullscreenElement = null
    const requestFullscreen = vi.fn(() => { fullscreenElement = document.documentElement })
    const exitFullscreen = vi.fn(() => { fullscreenElement = null })
    replaceProperty(document, 'fullscreenElement', { get: () => fullscreenElement })
    replaceProperty(document, 'exitFullscreen', { value: exitFullscreen })
    replaceProperty(document.documentElement, 'requestFullscreen', { value: requestFullscreen })
    const { store, ui, wrapper } = await abrirLector()

    document.querySelector('[data-tip="Pantalla completa (F11)"]').click()
    expect(requestFullscreen).toHaveBeenCalledOnce()
    expect(ui.fullscreen).toBe(true)
    document.querySelector('[aria-label="Salir del lector"]').click()

    expect(exitFullscreen).toHaveBeenCalledOnce()
    expect(ui.fullscreen).toBe(false)
    expect(store.reader).toBeNull()
    expect(store.pages).toEqual([])
  })
})

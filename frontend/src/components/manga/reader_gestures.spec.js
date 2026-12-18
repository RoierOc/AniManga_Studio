// @vitest-environment happy-dom
/* Los gestos del lector, que es donde chocan entre sí.
 *
 * Aquí vive lo más delicado de la app: un mismo ratón tiene que distinguir "pasar página" de
 * "arrastrar para mover", "ampliar" de "deshacer", y varios paneles compiten por Escape. Los 81
 * tests de store no llegan a nada de esto porque no hay DOM.
 *
 * Y esta clase de fallo YA se coló en producción: durante meses **un clic pasaba DOS páginas**,
 * porque el `mouseup` del contenedor y el `click` de la imagen navegaban los dos (`@click.stop`
 * detiene el click, no el mouseup, que ya había ocurrido). No lo encontró ningún test: lo
 * encontré leyendo el archivo por otra cosa. Estos casos son exactamente esa trampa.
 *
 * Correr:  cd frontend && pnpm test
 */
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({}), del: vi.fn().mockResolvedValue({}) },
}))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn(), sseState: { value: 'open' } }))

/* happy-dom sirve `document` pero no expone `localStorage` global; los stores lo leen al
 * construirse. Mismo apaño que en `stores/reader_spread.spec.js`. */
if (!globalThis.localStorage) {
  const m = new Map()
  globalThis.localStorage = {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    clear: () => m.clear(),
  }
}

import Reader from './Reader.vue'
import MangaModal from './MangaModal.vue'
import { useMangaStore } from '@/stores/manga'

const mounted = []
afterEach(() => { for (const wrapper of mounted.splice(0)) wrapper.unmount(); vi.restoreAllMocks() })
function abrirLector(paginas = 8, dir = 'ltr') {
  const store = useMangaStore()
  store.dir = dir
  store.reader = { kind: 'cbz', title: 'Prueba', chapter: null, cover: '' }
  store.pages = Array.from({ length: paginas }, (_, i) => `p${i}.jpg`)
  store.readerLoading = false
  store.mode = 'paged'
  store.spread = false
  store.compareMode = false
  store.page = 2
  store.zoom = 1
  const wrapper = mount(Reader, { attachTo: document.body })
  mounted.push(wrapper)
  return { store, wrapper, paged: () => document.querySelector('.rd__paged') }
}

function raton(el, tipo, { x = 500, y = 400 } = {}) {
  el.dispatchEvent(new window.MouseEvent(tipo, { clientX: x, clientY: y, bubbles: true, cancelable: true }))
}

describe('gestos del lector', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
  })

  it('mantiene el archivo completo al alejar, ampliar y pasar de página', async () => {
    const { store, wrapper } = abrirLector()
    for (const zoom of [1, 0.7, 2, 1]) {
      store.zoom = zoom
      await wrapper.vm.$nextTick()
      expect(document.querySelector('.rd__img')?.getAttribute('src')).toBe('/uploads/p2.jpg')
    }
    store.page = 3
    await wrapper.vm.$nextTick()
    expect(document.querySelector('.rd__img')?.getAttribute('src')).toBe('/uploads/p3.jpg')
  })

  it.each(['Escape', 'X', 'fondo'])('cerrar la ficha por %s no reabre un capítulo del historial', async control => {
    const store = useMangaStore()
    store.current = { id: 'Prueba', name: 'Prueba' }
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const wrapper = mount(MangaModal, { attachTo: document.body })
    mounted.push(wrapper)
    await wrapper.vm.$nextTick()
    if (control === 'Escape') window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }))
    else document.querySelector(control === 'X' ? '.modal__x' : '.ov').click()
    await wrapper.vm.$nextTick()
    expect(store.current).toBeNull()
    expect(store.reader).toBeNull()
    expect(back).not.toHaveBeenCalled()
  })

  it('Escape con lector y ficha abiertos cierra primero el lector, después la ficha', async () => {
    const { store, wrapper } = abrirLector()
    store.current = { id: 'Prueba', name: 'Prueba' }
    const modal = mount(MangaModal, { attachTo: document.body })
    mounted.push(modal)
    await wrapper.vm.$nextTick()
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()
    expect(store.reader).toBeNull()
    expect(store.current?.id).toBe('Prueba')
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()
    expect(store.current).toBeNull()
  })

  it('un clic en la mitad derecha pasa UNA página, no dos', async () => {
    const { store, paged } = abrirLector()
    const zona = paged()
    // el clic real llega a la imagen y burbujea: el contenedor ve mouseup Y click
    const img = document.querySelector('.rd__img') || zona
    raton(img, 'mousedown', { x: 900 })
    raton(img, 'mouseup', { x: 900 })
    img.dispatchEvent(new window.MouseEvent('click', { clientX: 900, clientY: 400, bubbles: true }))
    expect(store.page).toBe(3)
  })

  it('un clic en la mitad izquierda retrocede UNA página', async () => {
    const { store } = abrirLector()
    const img = document.querySelector('.rd__img')
    raton(img, 'mousedown', { x: 40 })
    raton(img, 'mouseup', { x: 40 })
    img.dispatchEvent(new window.MouseEvent('click', { clientX: 40, clientY: 400, bubbles: true }))
    expect(store.page).toBe(1)
  })

  it('en RTL las mitades se invierten (derecha = anterior)', async () => {
    const { store } = abrirLector(8, 'rtl')
    const img = document.querySelector('.rd__img')
    raton(img, 'mousedown', { x: 900 })
    raton(img, 'mouseup', { x: 900 })
    img.dispatchEvent(new window.MouseEvent('click', { clientX: 900, clientY: 400, bubbles: true }))
    expect(store.page).toBe(1)
  })

  it('arrastrar con zoom NO pasa de página', async () => {
    const { store, paged } = abrirLector()
    store.zoom = 2
    const zona = paged()
    raton(zona, 'mousedown', { x: 900 })
    raton(zona, 'mousemove', { x: 700 })
    raton(zona, 'mouseup', { x: 700 })
    expect(store.page).toBe(2)
  })

  it('la rueda desplaza verticalmente y solo Ctrl + rueda cambia el zoom', () => {
    const { store, paged } = abrirLector()
    store.zoom = 2
    const wheel = new window.WheelEvent('wheel', { deltaY: 80, cancelable: true, bubbles: true })
    paged().dispatchEvent(wheel)
    expect(store.panY).toBe(-80)
    expect(store.zoom).toBe(2)
    expect(store.page).toBe(2)
    expect(wheel.defaultPrevented).toBe(true)
    const zoomWheel = new window.WheelEvent('wheel', { deltaY: -80, cancelable: true, bubbles: true })
    // happy-dom omite los modificadores de WheelEvent; el navegador sí los incluye.
    Object.defineProperty(zoomWheel, 'ctrlKey', { value: true })
    paged().dispatchEvent(zoomWheel)
    expect(store.zoom).toBeGreaterThan(2)
  })

  it.each([['ltr', 0.95, 3], ['ltr', 0.05, 1], ['rtl', 0.95, 1], ['rtl', 0.05, 3]])('clic en el extremo con zoom respeta %s (%s)', (dir, edge, expected) => {
    const { store, paged } = abrirLector(8, dir)
    store.zoom = 2
    raton(paged(), 'mousedown', { x: window.innerWidth * edge })
    raton(paged(), 'mouseup', { x: window.innerWidth * edge })
    expect(store.page).toBe(expected)
    expect(store.zoom).toBe(2)
  })

  it('clic en el centro con zoom no cambia de página', () => {
    const { store, paged } = abrirLector()
    store.zoom = 2
    raton(paged(), 'mousedown', { x: window.innerWidth / 2 })
    raton(paged(), 'mouseup', { x: window.innerWidth / 2 })
    expect(store.page).toBe(2)
  })

  it('doble clic derecho bloquea los controles y otro doble clic los restaura sin navegar', async () => {
    const { store, wrapper, paged } = abrirLector()
    const right = () => {
      paged().dispatchEvent(new window.MouseEvent('mousedown', { button: 2, clientX: 900, bubbles: true }))
      paged().dispatchEvent(new window.MouseEvent('mouseup', { button: 2, clientX: 900, bubbles: true }))
      paged().dispatchEvent(new window.MouseEvent('contextmenu', { button: 2, clientX: 900, bubbles: true, cancelable: true }))
    }
    right(); right()
    await wrapper.vm.$nextTick()
    expect(document.querySelector('.rd').classList.contains('is-locked')).toBe(true)
    document.querySelector('.rd').dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true }))
    expect(store.barsHidden).toBe(true)
    expect(store.page).toBe(2)
    right(); right()
    await wrapper.vm.$nextTick()
    expect(document.querySelector('.rd').classList.contains('is-locked')).toBe(false)
    expect(store.barsHidden).toBe(false)
    expect(store.page).toBe(2)
  })

  it('el bloqueo se puede alternar con H y no pasa a la próxima apertura del lector', async () => {
    const { store, wrapper } = abrirLector()
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'h' }))
    await wrapper.vm.$nextTick()
    expect(document.querySelector('.rd').classList.contains('is-locked')).toBe(true)
    store.closeReader()
    await wrapper.vm.$nextTick()
    store.reader = { kind: 'cbz', title: 'Otra lectura' }
    await wrapper.vm.$nextTick()
    expect(document.querySelector('.rd').classList.contains('is-locked')).toBe(false)
  })

  it.each([[320, 1], [700, 3]])('el extremo de una página estrecha también navega (%s)', (x, expected) => {
    const { store, paged } = abrirLector()
    vi.spyOn(document.querySelector('.rd__img'), 'getBoundingClientRect').mockReturnValue({ left: 312, right: 712, width: 400, height: 600 })
    raton(paged(), 'mousedown', { x })
    raton(paged(), 'mouseup', { x })
    expect(store.page).toBe(expected)
  })

  it('en webtoon la rueda conserva el scroll nativo y Ctrl + rueda amplía', async () => {
    const { store, wrapper } = abrirLector()
    store.mode = 'webtoon'
    await wrapper.vm.$nextTick()
    const area = document.querySelector('.rd__webtoon')
    const scroll = new window.WheelEvent('wheel', { deltaY: 80, cancelable: true, bubbles: true })
    area.dispatchEvent(scroll)
    expect(scroll.defaultPrevented).toBe(false)
    expect(store.zoom).toBe(1)
    const zoom = new window.WheelEvent('wheel', { deltaY: -80, cancelable: true, bubbles: true })
    Object.defineProperty(zoom, 'ctrlKey', { value: true })
    area.dispatchEvent(zoom)
    expect(zoom.defaultPrevented).toBe(true)
    expect(store.zoom).toBeGreaterThan(1)
  })

  it('las flechas verticales desplazan la página ampliada sin cambiar de página y respetan los límites', () => {
    const { store, wrapper } = abrirLector()
    store.zoom = 2
    const down = new window.KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true })
    window.dispatchEvent(down)
    expect(store.panY).toBeLessThan(0)
    expect(down.defaultPrevented).toBe(true)
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }))
    expect(store.panY).toBe(0)
    for (let i = 0; i < 20; i++) window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown' }))
    expect(store.panY).toBe(-window.innerHeight * 0.6)
    expect(store.page).toBe(2)
  })

  it('no captura flechas verticales sin zoom, en webtoon ni al editar un campo', () => {
    const { store, wrapper } = abrirLector()
    const press = target => {
      const event = new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      target.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(store.panY).toBe(0)
    }
    press(window)
    store.zoom = 2
    store.mode = 'webtoon'
    press(window)
    store.mode = 'paged'
    const input = document.createElement('input')
    document.body.append(input)
    press(input)
    input.remove()
  })

  it('la tecla M abre y cierra el mosaico', async () => {
    const { wrapper } = abrirLector()
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'm' }))
    await wrapper.vm.$nextTick()
    expect(document.querySelector('.rd__grid')).toBeTruthy()
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'm' }))
    await wrapper.vm.$nextTick()
    expect(document.querySelector('.rd__grid')).toBeFalsy()
  })

  it('el botón de salir cierra el lector sin volver al capítulo anterior del historial', async () => {
    const { store, wrapper } = abrirLector()
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    document.querySelector('.rd__bar .rd__btn').click()
    await wrapper.vm.$nextTick()
    expect(store.reader).toBeNull()
    expect(back).not.toHaveBeenCalled()
  })

  it.each([false, true])('al pasar página con zoom comienza arriba y conserva la ampliación (doble=%s)', async spread => {
    const { store, wrapper, paged } = abrirLector()
    store.zoom = 2
    store.spread = spread
    store.panY = -100
    store.nextPage()
    await wrapper.vm.$nextTick()
    const media = document.querySelector('.rd__img, .rd__spread')
    const images = spread ? [...media.querySelectorAll('img')] : [media]
    Object.defineProperty(paged(), 'clientHeight', { value: 600, configurable: true })
    for (const img of images) {
      Object.defineProperty(img, 'complete', { value: true, configurable: true })
      Object.defineProperty(img, 'naturalHeight', { value: 500, configurable: true })
    }
    vi.spyOn(media, 'getBoundingClientRect').mockReturnValue({ height: 1000 })
    images[0].dispatchEvent(new window.Event('load'))
    await wrapper.vm.$nextTick()
    expect(store.panY).toBe(200)
    expect(store.zoom).toBe(2)
    expect(store.page).toBe(spread ? 4 : 3)
  })

  it('con el mosaico abierto, Escape lo cierra ANTES que el lector', async () => {
    const { store, wrapper } = abrirLector()
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'm' }))
    await wrapper.vm.$nextTick()
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()
    expect(document.querySelector('.rd__grid')).toBeFalsy()
    expect(store.reader).not.toBeNull()          // el lector sigue abierto
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }))
    await wrapper.vm.$nextTick()
    expect(store.reader).toBeNull()
  })

  it('elegir una página en el mosaico salta a ella y lo cierra', async () => {
    const { store, wrapper } = abrirLector()
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'm' }))
    await wrapper.vm.$nextTick()
    document.querySelectorAll('.rd__gcell')[6].dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(store.page).toBe(6)
    expect(document.querySelector('.rd__grid')).toBeFalsy()
  })

  it('el mosaico marca la actual y atenúa las ya leídas', async () => {
    const { wrapper } = abrirLector()
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'm' }))
    await wrapper.vm.$nextTick()
    const celdas = [...document.querySelectorAll('.rd__gcell')]
    expect(celdas.filter(c => c.classList.contains('is-current'))).toHaveLength(1)
    expect(celdas.filter(c => c.classList.contains('is-read'))).toHaveLength(2)   // 0 y 1
  })
})

it('registra una sola finalización al seguir desplazando la tira en el fondo', async () => {
  setActivePinia(createPinia())
  const { store, wrapper } = abrirLector()
  store.reader = { kind: 'manga', title: 'Prueba', chapter: '1', source: 'online' }
  store.mode = 'webtoon'
  await wrapper.vm.$nextTick()
  const area = document.querySelector('.rd__webtoon')
  Object.defineProperties(area, { clientHeight: { value: 500 }, scrollHeight: { value: 1000 } })
  area.scrollTop = 500
  area.querySelectorAll('.rd__wimg').forEach((image, index) => Object.defineProperties(image, {
    offsetTop: { value: index * 200 }, offsetHeight: { value: 200 },
  }))
  const mark = vi.spyOn(store, 'markRead').mockImplementation(() => {})
  for (let index = 0; index < 20; index++) area.dispatchEvent(new Event('scroll'))
  expect(mark).toHaveBeenCalledTimes(1)
  expect(store.page).toBe(3)
})

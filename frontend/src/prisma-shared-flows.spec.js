// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { api } from '@/lib/api'
import { useMangaStore } from '@/stores/manga'
import { useUiStore } from '@/stores/ui'
import ImageComparison from '@/components/ui/ImageComparison.vue'
import ChapterProgress from '@/components/ui/ChapterProgress.vue'
import CounterpartRow from '@/components/media/CounterpartRow.vue'
import MediaHero from '@/components/media/MediaHero.vue'
import Showcase from '@/components/media/Showcase.vue'
import AnimeRail from '@/components/anime/AnimeRail.vue'
import MangaCard from '@/components/manga/MangaCard.vue'

const wrappers = []
let pinia

function mountWithPinia(component, options = {}) {
  setActivePinia(pinia)
  const global = options.global || {}
  const wrapper = mount(component, {
    ...options,
    attachTo: document.body,
    global: { ...global, plugins: [pinia, ...(global.plugins || [])] },
  })
  wrappers.push(wrapper)
  return wrapper
}

beforeEach(() => {
  const entries = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => entries.get(String(key)) ?? null,
    setItem: (key, value) => entries.set(String(key), String(value)),
    removeItem: key => entries.delete(String(key)),
    clear: () => entries.clear(),
  })
  pinia = createPinia()
  setActivePinia(pinia)
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('filas 44 y 45: compara dos imágenes, ajusta la división y vuelve del zoom ampliado al ajuste', async () => {
  const wrapper = mountWithPinia(ImageComparison, { props: { before: '/fixture/original', after: '/fixture/result' } })
  await wrapper.get('img[alt="Original"]').trigger('load')
  await wrapper.get('img[alt="Resultado escalado"]').trigger('load')

  const split = wrapper.get('.comparison__canvas input')
  await split.setValue('72')
  expect(split.attributes('aria-valuetext')).toBe('72% original')
  expect(wrapper.get('.comparison__canvas').attributes('style')).toContain('--split: 72%')

  await wrapper.get('button[aria-label="Ampliar comparación"]').trigger('click')
  await nextTick()
  const dialog = document.querySelector('[role="dialog"]')
  expect(dialog?.querySelectorAll('img')).toHaveLength(2)
  const zoom = dialog.querySelector('input[aria-label="Zoom de la comparación"]')
  zoom.value = '2'
  zoom.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  expect(dialog.querySelector('.comparison__canvas').getAttribute('style')).toContain('--zoom: 2')
  dialog.querySelector('button').click()
  await nextTick()
  expect(zoom.value).toBe('1')
  dialog.querySelector('button[aria-label="Cerrar vista ampliada"]').click()
  await nextTick()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

it('fila 46: refleja el progreso reactivo y el total de la tarea Pinia', async () => {
  const manga = useMangaStore()
  const taskId = 'obra_demo_download_ch7'
  manga.downloads[taskId] = { status: 'downloading', progress: 5, total: 12 }
  const wrapper = mountWithPinia(ChapterProgress, { props: { taskId } })

  expect(wrapper.text()).toContain('5/12')
  expect(wrapper.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('42')
  manga.downloads[taskId].progress = 9
  await nextTick()
  expect(wrapper.text()).toContain('9/12')
  expect(wrapper.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('75')
})

it('fila 51: carga la contraparte externa y abre la obra de destino elegida', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue({ counterparts: [
    { al_id: 91051, title: 'Anime de prueba', year: 2025, episodes: 12, status: 'FINISHED', in_library: true },
  ] })
  const wrapper = mountWithPinia(CounterpartRow, { props: { alId: 91050, from: 'manga' } })
  await flushPromises()

  expect(get).toHaveBeenCalledWith('/api/bridge/counterpart?al_id=91050&from=manga')
  expect(wrapper.text()).toContain('Anime de prueba')
  expect(wrapper.text()).toContain('12 ep')
  expect(wrapper.text()).toContain('La tienes')
  await wrapper.get('.cpr__item').trigger('click')
  expect(wrapper.emitted('open')?.[0]?.[0]).toMatchObject({ al_id: 91051, kind: 'anime' })
})

it('filas 52 y 53: cambia al destacado elegido y ejecuta la acción de esa portada', async () => {
  const abrirPrimera = vi.fn()
  const abrirSegunda = vi.fn()
  const items = [
    { id: 'hero-a', title: 'Primera obra', actions: [{ label: 'Abrir ficha', run: abrirPrimera }] },
    { id: 'hero-b', title: 'Segunda obra', actions: [{ label: 'Abrir ficha', run: abrirSegunda }] },
  ]
  const wrapper = mountWithPinia(MediaHero, { props: { items } })

  await wrapper.get('button[aria-label="Ir al destacado 2"]').trigger('click')
  await nextTick()
  expect(wrapper.get('.hero__title').text()).toBe('Segunda obra')
  expect(wrapper.emitted('featured')).toContainEqual(['hero-b'])
  await wrapper.get('.hero__btns button').trigger('click')
  expect(abrirSegunda).toHaveBeenCalledOnce()
  expect(abrirPrimera).not.toHaveBeenCalled()
})

it('fila 54: despierta la vitrina con una tecla y recupera la aplicación', async () => {
  vi.useFakeTimers()
  const get = vi.spyOn(api, 'get').mockImplementation(path => Promise.resolve(
    path === '/api/anime/library'
      ? [{ id: 1, al_id: 541, title: 'Anime de muestra', cover_xl: '/fixture/cover.jpg', format: 'TV' }]
      : [],
  ))
  const wrapper = mountWithPinia(Showcase)
  useUiStore().fullscreen = true
  await nextTick()
  await vi.advanceTimersByTimeAsync(120_000)
  await flushPromises()

  expect(document.querySelector('.sc .hero__title')?.textContent).toBe('Anime de muestra')
  expect(get).toHaveBeenCalledWith('/api/anime/library')
  expect(get).toHaveBeenCalledWith('/api/library/overview')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }))
  await nextTick()
  expect(wrapper.find('.sc').exists()).toBe(false)
})

it('fila 62: avanza el carrusel y desactiva la flecha al llegar al final', async () => {
  const items = [1, 2, 3].map(id => ({ anime: { id, title: `Serie ${id}` } }))
  const wrapper = mountWithPinia(AnimeRail, { props: { title: 'Novedades', items } })
  const row = wrapper.get('.rail__row').element
  Object.defineProperties(row, {
    clientWidth: { configurable: true, value: 400 },
    scrollWidth: { configurable: true, value: 1000 },
  })
  row.scrollLeft = 0
  row.scrollBy = vi.fn(({ left }) => {
    row.scrollLeft = Math.min(600, row.scrollLeft + left)
    row.dispatchEvent(new Event('scroll'))
  })
  window.dispatchEvent(new Event('resize'))
  await nextTick()

  const next = wrapper.get('button[aria-label="Desplazar carrusel hacia delante"]')
  expect(next.element.disabled).toBe(false)
  await next.trigger('click')
  await nextTick()
  expect(row.scrollLeft).toBe(360)
  expect(row.scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ left: 360 }))
  await next.trigger('click')
  await nextTick()
  expect(row.scrollLeft).toBe(600)
  expect(next.element.disabled).toBe(true)
  expect(wrapper.get('button[aria-label="Desplazar carrusel hacia atrás"]').element.disabled).toBe(false)
})

it('fila 69: abre la ficha y muestra el progreso sin botón de continuar en la portada', async () => {
  const manga = useMangaStore()
  manga.progress[6901] = { read: { '1': true } }
  const wrapper = mountWithPinia(MangaCard, {
    props: { manga: { id: 6901, name: 'Manga de prueba', chapter_count: 3, cover: '' } },
  })

  expect(manga.readCountOf(6901)).toBe(1)
  expect(wrapper.get('.mcard__count').text()).toBe('1')
  expect(wrapper.get('.mcard__total').text()).toContain('3')
  expect(wrapper.text()).toContain('2 sin leer')
  await wrapper.get('article.mcard').trigger('click')
  expect(wrapper.emitted('open')).toHaveLength(1)
  expect(wrapper.emitted('play')).toBeUndefined()
  expect(wrapper.find('.mcard__acts').exists()).toBe(false)
})

// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import MediaDetail from './MediaDetail.vue'
import { useMediaStore } from '@/stores/media'
import { useUiStore } from "@/stores/ui"
import { api } from '@/lib/api'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn().mockResolvedValue({ collection: null, recommendations: [] }) } }))

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
  setActivePinia(createPinia()); vi.clearAllMocks()
})

it('la ficha de catálogo muestra información y alta explícita, nunca acciones sobre archivos', async () => {
  const s = useMediaStore()
  const add = vi.spyOn(s, 'addCatalog').mockResolvedValue()
  const item = { id: 'tmdb:12', tmdb_id: 12, kind: 'series', catalog: true,
    title: 'Serie del catálogo', overview: 'Sinopsis disponible', year: 2026 }
  const wrapper = mount(MediaDetail, { props: { item } })
  await flushPromises()
  expect(wrapper.text()).toContain('Sinopsis disponible')
  expect(wrapper.text()).not.toContain('Descargar temporada')
  expect(wrapper.text()).not.toContain('Quitar')
  expect(api.get.mock.calls.some(([url]) => url.includes('/episodes'))).toBe(false)
  const button = wrapper.findAll('button').find(b => b.text().includes('Añadir a biblioteca'))
  await button.trigger('click')
  expect(add).toHaveBeenCalledWith(expect.objectContaining({ tmdb_id: 12 }))
  wrapper.unmount()
})

it('separa temporadas y filtra episodios conservando sus acciones e identidad', async () => {
  api.get.mockImplementation(async url => url.includes('/episodes') ? { episodes: [
    { id: 11, season: 1, num: 1, title: 'Primero', has_file: true, watched: true },
    { id: 12, season: 1, num: 2, title: 'Segundo', has_file: false },
    { id: 21, season: 2, num: 1, title: 'Otra temporada', has_file: true },
  ] } : { collection: null, recommendations: [] })
  const s = useMediaStore()
  const play = vi.spyOn(s, 'playEpisode').mockResolvedValue()
  const wrapper = mount(MediaDetail, { props: { item: { id: 4, kind: 'series', title: 'Serie', have: 2, total: 3 } } })
  await flushPromises()
  expect(wrapper.findAll('.ep')).toHaveLength(2)
  expect(wrapper.find('[aria-label="Mantenimiento"]').exists()).toBe(true)
  await wrapper.findAll('button').find(b => b.text() === 'Pendientes').trigger('click')
  expect(wrapper.findAll('.ep')).toHaveLength(1)
  await wrapper.findAll('button').find(b => b.text() === 'Todos').trigger('click')
  await wrapper.findAll('button').find(b => b.text().includes('Temporada 2')).trigger('click')
  await wrapper.find('.ep__thumb').trigger('click')
  expect(play).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }), expect.objectContaining({ id: 21, season: 2 }), expect.any(Array))
  wrapper.unmount()
})

it('takes a failed task to the episode in a different season', async () => {
 api.get.mockImplementation(async url => url.includes('/episodes') ? { episodes: [
  { id: 11, season: 1, num: 1, title: 'Temporada uno', has_file: true },
  { id: 21, season: 2, num: 1, title: 'Episodio buscado', has_file: true },
 ] } : { collection: null, recommendations: [] })
 const wrapper = mount(MediaDetail, {
  props: { item: { id: 15, kind: 'series', title: 'Serie' } }, attachTo: document.body,
 })
 await flushPromises()
 const ui = useUiStore()
 ui.taskTarget = { id: 15, view: 'media', episodeId: 21 }
 await flushPromises()
 const row = wrapper.get('[data-cine-episode="21"]')
 expect(row.text()).toContain('Episodio buscado')
 expect(document.activeElement).toBe(row.element)
 expect(ui.taskTarget).toBeNull()
 wrapper.unmount()
})

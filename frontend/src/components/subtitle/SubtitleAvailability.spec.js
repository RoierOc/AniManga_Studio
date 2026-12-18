// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import SubtitleAvailability from './SubtitleAvailability.vue'
import { api } from '@/lib/api'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))

it('consulta sin vídeo solo al pedirlo y distingue fuente bloqueada de resultados', async () => {
  api.get.mockResolvedValueOnce({ results: [{ title: 'Edición BluRay', source: 'opensubtitles' }],
    sources: [{ source: 'subdivx', status: 'error', found: 0 }] })
  const wrapper = mount(SubtitleAvailability, { props: { anime: { al_id: 42, title: 'Serie', total_episodes: 12 } }, global: { stubs: { Teleport: true } } })
  expect(api.get).not.toHaveBeenCalled()
  await wrapper.get('input').setValue(3)
  await wrapper.get('form').trigger('submit'); await flushPromises()
  expect(api.get).toHaveBeenCalledWith('/api/subtitle/availability?al_id=42&episode=3')
  expect(wrapper.text()).toContain('Edición BluRay')
  expect(wrapper.text()).toContain('Subdivx · No se pudo consultar')
  expect(wrapper.text()).not.toContain('Gestionar descargados')
  await wrapper.get('input').setValue(4)
  expect(wrapper.text()).not.toContain('Edición BluRay')
  wrapper.unmount(); api.get.mockClear()
})

it('una película no muestra selector de episodio y permite gestionar archivos existentes', async () => {
  const wrapper = mount(SubtitleAvailability, { props: { anime: { al_id: 43, title: 'Película', format: 'MOVIE' }, downloaded: true }, global: { stubs: { Teleport: true } } })
  expect(wrapper.find('input').exists()).toBe(false)
  await wrapper.get('footer button').trigger('click')
  expect(wrapper.emitted('manage')).toHaveLength(1)
  wrapper.unmount()
})

it('distingue proveedores caídos de una consulta válida sin resultados', async () => {
  const w = mount(SubtitleAvailability, { props: { anime: { al_id: 42, title: 'Serie' } }, global: { stubs: { Teleport: true } } })
  api.get.mockResolvedValueOnce({ results: [], sources: [{ source: 'subdl', status: 'error' }] })
  await w.get('form').trigger('submit'); await flushPromises()
  expect(w.text()).not.toContain('Sin coincidencias')
  expect(w.text()).toContain('Reintentar')
  api.get.mockResolvedValueOnce({ results: [], sources: [{ source: 'subdl', status: 'ok', found: 0 }] })
  await w.get('form').trigger('submit'); await flushPromises()
  expect(w.text()).toContain('Sin coincidencias')
  w.unmount()
})

it('descarta la respuesta de otro episodio y valida la identidad al cambiar de obra', async () => {
  const w = mount(SubtitleAvailability, { props: { anime: { al_id: 1, total_episodes: 2 } }, global: { stubs: { Teleport: true } } })
  let resolve
  api.get.mockImplementationOnce(() => new Promise(r => { resolve = r }))
  await w.get('form').trigger('submit')
  await w.get('input').setValue(3)
  expect(w.get('form button').element.disabled).toBe(true)
  resolve({ results: [{ title: 'Anterior' }], sources: [] })
  await flushPromises()
  expect(w.text()).not.toContain('Anterior')
  await w.setProps({ anime: { format: 'MOVIE' } })
  expect(w.get('form button').element.disabled).toBe(true)
  await w.setProps({ anime: { al_id: 99, format: 'MOVIE' } })
  api.get.mockResolvedValueOnce({ results: [], sources: [{ source: 'subdl', status: 'unconfigured' }] })
  await w.get('form').trigger('submit'); await flushPromises()
  expect(api.get).toHaveBeenLastCalledWith('/api/subtitle/availability?al_id=99&episode=1')
  expect(w.text()).toContain('Sin configurar')
  expect(w.text()).not.toContain('Sin coincidencias')
  w.unmount()
})

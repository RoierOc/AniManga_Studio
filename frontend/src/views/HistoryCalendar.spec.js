// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { api } from '@/lib/api'
import HistoryCalendar from './HistoryCalendar.vue'

describe('Calendario del historial', () => {
  it('agrupa por día local y obra, filtra tipos y navega el mes', async () => {
    const now = new Date()
    const at = new Date(now.getFullYear(), now.getMonth(), 5, 12).getTime() / 1000
    const get = vi.spyOn(api, 'get').mockResolvedValue([
      { type: 'anime', at, record: { anime_id: 'a', title: 'Serie', episode: 1 } },
      { type: 'anime', at: at + 1, record: { anime_id: 'a', title: 'Serie', episode: 2 } },
      { type: 'manga', at, record: { title: 'Manga', chapter: '3.5', kind: 'local' } },
    ])
    const wrapper = mount(HistoryCalendar, { global: { plugins: [createPinia()] } })
    await flushPromises()
    await wrapper.find('[data-day="5"]').trigger('click')
    expect(wrapper.findAll('.calendar__work')).toHaveLength(2)
    expect(wrapper.text()).toContain('Episodio 2')
    await wrapper.find('[data-filter="manga"]').trigger('click')
    expect(wrapper.findAll('.calendar__work')).toHaveLength(1)
    expect(wrapper.text()).toContain('Capítulo 3.5')
    const url = get.mock.calls[0][0]
    await wrapper.find('[aria-label="Mes anterior"]').trigger('click')
    await flushPromises()
    expect(get.mock.calls.at(-1)[0]).not.toBe(url)
    wrapper.unmount(); get.mockRestore()
  })

  it('no presenta un fallo como un mes vacío', async () => {
    const get = vi.spyOn(api, 'get').mockRejectedValue(new Error('Sin conexión'))
    const wrapper = mount(HistoryCalendar, { global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(wrapper.text()).toContain('No se pudo cargar el calendario')
    expect(wrapper.text()).not.toContain('Sin registros este mes')
    wrapper.unmount(); get.mockRestore()
  })
})

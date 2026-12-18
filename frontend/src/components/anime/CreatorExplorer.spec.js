// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import CreatorExplorer from './CreatorExplorer.vue'
import { api } from '@/lib/api'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))

it('abre solo el catálogo musical y conserva el fallback si falla el retrato', async () => {
  api.get.mockResolvedValueOnce({ creators: [{ kind: 'staff', id: 44, name: 'Compositor', role: 'Música', image: 'https://s4.anilist.co/portrait.jpg' }] })
    .mockResolvedValueOnce({ results: [], hasNextPage: false })
  const wrapper = mount(CreatorExplorer, { props: { alId: 54321 }, global: { stubs: { DiscoverCard: true, Select: true, Skeleton: true, EmptyState: true, ErrorState: true } } })
  await flushPromises()
  expect(wrapper.text()).toContain('Estudio, dirección y música')
  await wrapper.get('.creators__people img').trigger('error')
  expect(wrapper.find('.creators__people img').exists()).toBe(false)
  await wrapper.get('.creators__people button').trigger('click')
  await flushPromises()
  expect(api.get).toHaveBeenLastCalledWith('/api/anime/creator/staff/44?sort=score&page=1&role=music')
  expect(wrapper.text()).toContain('No incluye créditos exclusivos de opening o ending')
  wrapper.unmount()
  api.get.mockClear()
})

it('abre el catálogo, filtra las obras cargadas y reutiliza los créditos al volver', async () => {
  api.get.mockResolvedValueOnce({ creators: [{ kind: 'studio', id: 7, name: 'Estudio de prueba', role: 'Estudio' }] })
    .mockResolvedValueOnce({ results: [{ al_id: 1, title: 'Drama', genres: ['Drama'] }, { al_id: 2, title: 'Comedia', genres: ['Comedy'] }], hasNextPage: true })
  const options = { props: { alId: 12345 }, global: { stubs: { DiscoverCard: true, Select: true, Skeleton: true, EmptyState: true, ErrorState: true } } }
  const wrapper = mount(CreatorExplorer, options)
  await flushPromises()
  await wrapper.get('.creators__people button').trigger('click')
  await flushPromises()
  expect(wrapper.findAllComponents({ name: 'DiscoverCard' })).toHaveLength(2)
  expect(wrapper.findAllComponents({ name: 'DiscoverCard' }).every(card => card.props('detailOnOpen'))).toBe(true)
  const genre = wrapper.findAllComponents({ name: 'Select' }).find(control => control.props('ariaLabel') === 'Género de obras cargadas')
  await genre.vm.$emit('update:modelValue', 'Drama')
  expect(wrapper.findAllComponents({ name: 'DiscoverCard' })).toHaveLength(1)
  expect(api.get).toHaveBeenCalledTimes(2)
  wrapper.unmount()
  const returned = mount(CreatorExplorer, options)
  await flushPromises()
  await returned.get('.creators__people button').trigger('click')
  await flushPromises()
  expect(returned.findAllComponents({ name: 'DiscoverCard' })).toHaveLength(2)
  expect(api.get).toHaveBeenCalledTimes(2)
  returned.unmount()
})

it('separa función y nombre con etiquetas completas y conserva la selección del creador', async () => {
  const name = 'Un nombre de compositor suficientemente largo para ocupar dos líneas'
  api.get.mockResolvedValueOnce({ creators: [
    { kind: 'studio', id: 301, name: 'Estudio de prueba', role: 'Estudio' },
    { kind: 'staff', id: 302, name, role: 'Música' },
  ] }).mockResolvedValueOnce({ results: [], hasNextPage: false })
  const w = mount(CreatorExplorer, { props: { alId: 992301 }, global: { stubs: { DiscoverCard: true, Select: true, Skeleton: true, EmptyState: true, ErrorState: true } } })
  await flushPromises()
  const rows = w.findAll('.creators__people button')
  expect(rows[1].get('.creators__name').text()).toBe(name)
  expect(rows[1].attributes('aria-label')).toBe(`Música · ${name}`)
  expect(rows[1].get('.creators__name').attributes('data-tip')).toBe(name)
  await rows[1].trigger('click'); await flushPromises()
  expect(rows[1].attributes('aria-pressed')).toBe('true')
  expect(api.get).toHaveBeenLastCalledWith('/api/anime/creator/staff/302?sort=score&page=1&role=music')
  w.unmount()
})

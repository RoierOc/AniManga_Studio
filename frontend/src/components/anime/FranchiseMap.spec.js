// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import FranchiseMap from './FranchiseMap.vue'

it('abre la ficha directamente al pulsar una serie del mapa', async () => {
  const item = { al_id: 2, title: 'Segunda', format: 'TV' }
  const wrapper = mount(FranchiseMap, { props: { items: [
    { al_id: 1, title: 'Primera', format: 'TV', is_current: true }, item,
  ] } })
  await wrapper.get('[data-id="2"]').trigger('click')
  expect(wrapper.emitted('open')).toEqual([[item]])
  wrapper.unmount()
})

it('permite explorar conexiones y abrir la ficha sin confundir estreno con orden recomendado', async () => {
  const wrapper = mount(FranchiseMap, { props: {
    items: [{ al_id: 1, title: 'Primera', format: 'TV', is_current: true, seen: 6, episodes: 12 }, { al_id: 2, title: 'Segunda', format: 'TV' }],
    links: [{ from: 1, to: 2, type: 'SEQUEL' }],
  } })
  expect(wrapper.text()).toContain('no el orden de visionado')
  expect(wrapper.text()).toContain('6 / 12 vistos')
  expect(wrapper.get('.fmap__links').text()).toContain('Secuela')
  await wrapper.get('.fmap__links button').trigger('click')
  expect(wrapper.get('.fmap__selection').text()).toContain('Segunda')
  await wrapper.get('.fmap__selection button').trigger('click')
  expect(wrapper.emitted('open')[0][0].al_id).toBe(2)
  wrapper.unmount()
})

it('conserva el orden global de la lista entre formatos y permite abrir cada entrega', async () => {
  const items = [
    { al_id: 20, title: 'Primera serie', format: 'TV', is_current: true },
    { al_id: 3, title: 'Película intermedia', format: 'MOVIE' },
    { al_id: 15, title: 'Serie posterior', format: 'TV' },
  ]
  const wrapper = mount(FranchiseMap, { props: { items } })
  const route = wrapper.findAll('.fmap__route button')
  expect(route.map(button => button.text())).toEqual(['1Primera serie', '2Película intermedia', '3Serie posterior'])
  expect(wrapper.findAll('.fmap__badge').map(badge => badge.text())).toEqual(['1', '3', '2'])
  await route[1].trigger('focus')
  expect(wrapper.get('.fmap__selection strong').text()).toBe('Película intermedia')
  await route[1].trigger('click')
  expect(wrapper.emitted('open')[0]).toEqual([items[1]])
  wrapper.unmount()
})

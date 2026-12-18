// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import Card from './MediaCard.vue'
it('permite un hover informativo sin botones y conserva apertura y selección', async () => {
  const w = mount(Card, { props: { title: 'Serie de ejemplo', hoverActions: false, selectable: true,
    tags: ['Aventura'], watchProgress: { watched: 2, total: 12, available: 6, fraction: 1 / 6 } } })
  expect(w.findAll('button')).toHaveLength(0)
  expect(w.classes()).toContain('mcard--info-only')
  expect(w.text()).toContain('Vistos 2/12')
  expect(w.text()).toContain('Aventura')
  await w.trigger('click', { ctrlKey: true })
  expect(w.emitted('select')).toHaveLength(1)
  expect(w.emitted('open')).toBeUndefined()
  await w.trigger('keydown', { key: 'Enter' })
  expect(w.emitted('open')).toHaveLength(1)
  w.unmount()
})
it('evita reservar un hueco de acciones cuando no hay géneros', () => {
  const w = mount(Card, { props: { title: 'Serie', hoverActions: false } })
  expect(w.classes()).toContain('mcard--no-extra')
  expect(w.find('.mcard__extra').exists()).toBe(false)
  w.unmount()
})
it('conserva las acciones explícitas de las tarjetas que todavía las necesitan', async () => {
  const w = mount(Card, { props: { title: 'Catálogo', playLabel: 'Añadir', altLabel: '' } })
  expect(w.findAll('button')).toHaveLength(1)
  await w.get('button').trigger('click')
  expect(w.emitted('play')).toHaveLength(1)
  expect(w.emitted('open')).toBeUndefined()
  w.unmount()
})

it('reserva la celda distante y revela la portada al recibir foco sin esperar al scroll', async () => {
  const w = mount(Card, { props: { title: 'Obra', deferPoster: true, cover: '/poster.jpg' } })
  expect(w.text()).toContain('Obra')
  expect(w.find('.mcard__img').exists()).toBe(false)
  await w.trigger('focus')
  expect(w.get('.mcard__img').attributes('alt')).toBe('Obra')
  await w.trigger('keydown', { key: 'Enter' })
  expect(w.emitted('open')).toHaveLength(1)
  w.unmount()
})

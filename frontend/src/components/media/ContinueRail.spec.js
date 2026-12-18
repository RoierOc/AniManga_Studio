// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import ContinueRail from './ContinueRail.vue'

describe('ContinueRail · activación por teclado', () => {
  it('reutiliza las tarjetas de episodio en rejilla sin encabezado duplicado', () => {
    const wrapper = mount(ContinueRail, { props: { grid: true, title: '', items: [{ id: 1, title: 'Serie', subtitle: 'Episodio 2', progress: 50 }] }, global: { stubs: { Icon: true } } })
    expect(wrapper.classes()).toContain('is-grid')
    expect(wrapper.find('.cw__head').exists()).toBe(false)
    expect(wrapper.find('.cwc__thumb').exists()).toBe(true)
    expect(wrapper.find('.cwc__bar span').attributes('style')).toContain('50%')
    wrapper.unmount()
  })
  it('muestra Ver todos al final de la fila sin flechas de desplazamiento', async () => {
    const open = vi.fn()
    const wrapper = mount(ContinueRail, {
      props: { items: Array.from({ length: 12 }, (_, id) => ({ id, title: `Serie ${id}` })), more: { label: 'Ver todos', hint: '40 animes iniciados', fn: open } },
      global: { stubs: { Icon: true } },
    })
    expect(wrapper.findAll('.cwc')).toHaveLength(12)
    expect(wrapper.get('.cw__row').element.lastElementChild).toBe(wrapper.get('.cw__more').element)
    expect(wrapper.find('.cw__arrow').exists()).toBe(false)
    await wrapper.get('.cw__more').trigger('click')
    expect(open).toHaveBeenCalledOnce()
    wrapper.unmount()
  })
  it('reproduce la tarjeta con Enter y Espacio', async () => {
    const wrapper = mount(ContinueRail, {
      props: { items: [{ id: 'ep-1', title: 'Serie', subtitle: 'Episodio 1' }] },
      global: { stubs: { Icon: true } },
    })
    const card = wrapper.get('.cwc')

    await card.trigger('keydown', { key: 'Enter' })
    await card.trigger('keydown', { key: ' ' })

    expect(card.attributes('role')).toBe('button')
    expect(card.attributes('tabindex')).toBe('0')
    expect(wrapper.emitted('play')).toHaveLength(2)
    await wrapper.setProps({ items: [{ id: 'ep-1', title: 'Serie', tone: 'anime' }] })
    expect(wrapper.find('.cwc__play').exists()).toBe(false)
    await wrapper.setProps({ items: [{ id: 'ep-1', title: 'Serie', raw: { anime: { id: '1' } } }] })
    expect(wrapper.find('.cwc__play').exists()).toBe(false)
    await card.trigger('click')
    expect(wrapper.emitted('play')).toHaveLength(3)
    await wrapper.setProps({ items: [{ id: 'movie-1', title: 'Película', tone: 'cine' }] })
    expect(wrapper.find('.cwc__play').exists()).toBe(true)
    wrapper.unmount()
  })
})

it('al cambiar el destacado conserva los nodos y la posición horizontal', async () => {
  const items = [{ id: 0, title: 'A' }, { id: 1, title: 'B' }]
  const wrapper = mount(ContinueRail, { props: { items, currentId: 0 } })
  const row = wrapper.get('.cw__row').element
  const cards = wrapper.findAll('.cwc')
  row.scrollLeft = 240
  expect(wrapper.get('.is-current').element).toBe(cards[0].element)
  await wrapper.setProps({ currentId: 1 })
  expect(wrapper.get('.is-current').element).toBe(cards[1].element)
  expect(wrapper.get('.cw__row').element.scrollLeft).toBe(240)
  wrapper.unmount()
})

it('al desplazarse sólo destaca la tarjeta bajo el cursor al terminar', async () => {
  vi.useFakeTimers()
  const wrapper = mount(ContinueRail, { props: { items: [{ id: 1 }, { id: 2 }] } })
  try {
    const row = wrapper.get('.cw__row')
    const [first, last] = wrapper.findAll('.cwc')
    await row.trigger('scroll')
    await first.trigger('mouseenter')
    await first.trigger('mouseleave')
    await last.trigger('mouseenter')
    vi.advanceTimersByTime(100)
    await row.trigger('scroll')
    vi.advanceTimersByTime(100)
    expect(wrapper.emitted('enter')).toBeUndefined()
    vi.advanceTimersByTime(30)
    expect(wrapper.emitted('enter')).toEqual([[{ id: 2 }]])
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})

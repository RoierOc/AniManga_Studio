// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { get } = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: { get } }))

import CounterpartRow from './CounterpartRow.vue'

describe('CounterpartRow — errores de AniList', () => {
  beforeEach(() => {
    const entries = new Map()
    vi.stubGlobal('localStorage', { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) })
    get.mockReset()
  })
  it('muestra el mensaje del error y no el cuerpo JSON crudo', async () => {
    get.mockRejectedValueOnce(Object.assign(new Error('AniList está temporalmente no disponible.'), {
      body: '{"error":"AniList está temporalmente no disponible."}',
    }))

    const wrapper = mount(CounterpartRow, { props: { alId: 21, from: 'anime' } })
    await flushPromises()

    expect(wrapper.text()).toContain('AniList está temporalmente no disponible.')
    expect(wrapper.text()).not.toContain('{"error"')
    wrapper.unmount()
  })
  it('muestra inmediatamente la obra al volver y actualiza la biblioteca sin bloquearla', async () => {
    get.mockResolvedValueOnce({ counterparts: [{ al_id: 99, title: 'Obra original', in_library: false }], known: true })
    const first = mount(CounterpartRow, { props: { alId: 42, from: 'anime' } })
    await flushPromises()
    first.unmount()
    let finish
    get.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const second = mount(CounterpartRow, { props: { alId: 42, from: 'anime' } })
    expect(second.text()).toContain('Obra original')
    expect(second.findComponent({ name: 'Spinner' }).exists()).toBe(false)
    finish({ counterparts: [{ al_id: 99, title: 'Obra original', in_library: true }], known: true })
    await flushPromises()
    expect(second.text()).toContain('La tienes')
    second.unmount()
  })
})

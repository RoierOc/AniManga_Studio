// @vitest-environment happy-dom
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, it, expect, vi } from 'vitest'
import { api } from '@/lib/api'
import Retrospective from './Retrospective.vue'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

it.each(['error', 'success'])('mantiene el periodo más reciente ante una respuesta anterior de tipo %s', async result => {
  let finish
  const data = { anime: { top: [], episodes: 7, series: 2, minutes: 100 } }
  const get = vi.spyOn(api, 'get')
    .mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => result === 'error' ? reject(new Error('Anterior')) : resolve(data)
    }))
    .mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValueOnce(data)
  const w = mount(Retrospective)
  await w.get('.retro__periodos button').trigger('click')
  await flushPromises()
  expect(w.get('.retro__periodos .on').text()).toBe('Este mes')
  expect(w.text()).toContain('Reintentar')
  await w.findAll('button').find(b => b.text().includes('Reintentar')).trigger('click')
  await flushPromises()
  expect(get.mock.calls.map(([url]) => url.split('=')[1])).toEqual(['anio', 'mes', 'mes'])
  await w.get('.retro__lienzo').trigger('click')
  expect(w.get('.pag__gigante').text()).toBe('7')
  finish()
  await flushPromises()
  expect(w.get('.pag__gigante').text()).toBe('7')
})

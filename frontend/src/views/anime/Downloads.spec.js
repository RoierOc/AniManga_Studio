// @vitest-environment happy-dom
import { it, expect, vi } from 'vitest'
import { shallowMount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { api } from '@/lib/api'
import { useAnimeStore } from '@/stores/anime'
import Downloads from './Downloads.vue'

it('pausa y reanuda cada grupo completo, sin aplicar la búsqueda ni mezclar sembrado y descarga', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const pinia = createPinia()
  const store = useAnimeStore(pinia)
  store.qbt.connected = true
  store.library = [{ id: 'example', title: 'Ejemplo', episodes: [] }]
  store.qbtTorrents = [
    { hash: 'a'.repeat(40), name: 'Ejemplo 01', progress: 20, state: 'downloading' },
    { hash: 'b'.repeat(40), name: 'Otro 02', progress: 60, state: 'stalledDL' },
    { hash: 'c'.repeat(40), name: 'Otro 03', progress: 70, state: 'stoppedDL' },
    { hash: 'd'.repeat(40), name: 'Otro 04', progress: 100, state: 'uploading' },
    { hash: 'e'.repeat(40), name: 'Otro 05', progress: 100, state: 'pausedUP' },
  ]
  for (const method of ['loadDlSettings', 'checkQbt', 'startQbtPolling', 'loadQbt', 'loadLibrary'])
    vi.spyOn(store, method).mockResolvedValue(undefined)
  const post = vi.spyOn(api, 'post').mockResolvedValue({ ok: true })
  const wrapper = shallowMount(Downloads, { global: { plugins: [pinia] } })
  await flushPromises()
  const pause = wrapper.get('[aria-label="Pausar todas las descargas"]')
  store.qbtLoading = true
  await flushPromises()
  expect(pause.element.disabled).toBe(true)
  store.qbtLoading = false; store.qbtError = 'Sin conexión'
  await flushPromises()
  expect(pause.element.disabled).toBe(true)
  store.qbtError = ''
  await flushPromises()
  wrapper.findComponent({ name: 'ContentToolbar' }).vm.$emit('update:search', 'Ejemplo')
  await wrapper.find('[aria-label="Pausar todas las descargas"]').trigger('click')
  await flushPromises()
  expect(post).toHaveBeenLastCalledWith('/api/anime/qbt/action', {
    action: 'pause', hash: `${'a'.repeat(40)}|${'b'.repeat(40)}`, delete_files: false,
  })
  await wrapper.find('[aria-label="Reanudar todas las descargas"]').trigger('click')
  await flushPromises()
  expect(post.mock.calls.at(-1)[1].hash).toBe('c'.repeat(40))
  expect(post.mock.calls.at(-1)[1].action).toBe('resume')
  await wrapper.find('[aria-label="Pausar todo el sembrado"]').trigger('click')
  await flushPromises()
  expect(post.mock.calls.at(-1)[1].hash).toBe('d'.repeat(40))
  await wrapper.find('[aria-label="Reanudar todo el sembrado"]').trigger('click')
  await flushPromises()
  expect(post.mock.calls.at(-1)[1].hash).toBe('e'.repeat(40))
  expect(post.mock.calls.at(-1)[1].action).toBe('resume')
  await wrapper.get('.dl__group-head').trigger('click')
  let finish
  post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const priority = wrapper.get('[aria-label="Descargar este primero"]')
  const previous = post.mock.calls.length
  await priority.trigger('click')
  expect(priority.element.disabled).toBe(true)
  await priority.trigger('click')
  expect(post.mock.calls).toHaveLength(previous + 1)
  finish({ ok: true })
  await flushPromises()
  expect(priority.element.disabled).toBe(false)
  wrapper.unmount(); post.mockRestore(); vi.unstubAllGlobals()
})

it('salir antes de recibir el estado no reactiva el sondeo de la vista', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const pinia = createPinia()
  const store = useAnimeStore(pinia)
  for (const method of ['loadDlSettings', 'loadLibrary', 'startQbtPolling', 'stopQbtPolling'])
    vi.spyOn(store, method).mockResolvedValue(undefined)
  let finish
  vi.spyOn(store, 'checkQbt').mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const view = shallowMount(Downloads, { global: { plugins: [pinia] } })
  view.unmount()
  store.qbt.connected = true
  finish()
  await flushPromises()
  expect(store.startQbtPolling).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

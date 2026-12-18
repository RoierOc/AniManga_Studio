// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { useAnimeStore } from '@/stores/anime'
import BatchFileSelector from './BatchFileSelector.vue'

it('habilita descargar una película sin número en el nombre con la asociación del servidor', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const pinia = createPinia(); setActivePinia(pinia)
  const store = useAnimeStore()
  store.library = [{ id: '42', format: 'MOVIE', total_episodes: 1 }]
  store.batchSelector = { animeId: '42', status: 'ready', files: [
    { id: 0, name: '[MTBB] Liz and the Blue Bird [3A13936D].mkv',
      episode: 1, source_episode: 1, is_video: true, size: 100 },
  ] }
  store.applyBatchSelection = vi.fn()
  const wrapper = mount(BatchFileSelector, { global: { plugins: [pinia], stubs: { Teleport: true } } })
  await wrapper.get('input[aria-label="Seleccionar [MTBB] Liz and the Blue Bird [3A13936D].mkv"]').setValue(true)
  const download = wrapper.findAll('button').find(button => button.text().includes('Descargar selección'))
  expect(download.attributes('disabled')).toBeUndefined()
  await download.trigger('click')
  expect(store.applyBatchSelection).toHaveBeenCalledWith([0], {
    0: { episode: 1, season: null, ep_type: 'episode' },
  })
  wrapper.unmount()
})

it('elige una carpeta sin editar episodios y cancela sin descargar', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const pinia = createPinia(); setActivePinia(pinia)
  const store = useAnimeStore()
  store.library = [{ id: '42', total_episodes: 2 }]
  store.batchSelector = { hash: 'a'.repeat(40), animeId: '42', status: 'ready', torrent: { title: 'Batch' }, files: [
    { id: 0, name: 'Season 1/S01E01.mkv', season: 1, episode: 1, is_video: true, size: 100 },
    { id: 1, name: 'Season 2/S02E01.mkv', season: 2, episode: 1, is_video: true, size: 100 },
    { id: 2, name: 'Season 2/S02E02.mkv', season: 2, episode: 2, is_video: true, size: 100 },
  ] }
  store.applyBatchSelection = vi.fn()
  const wrapper = mount(BatchFileSelector, { global: { plugins: [pinia], stubs: { Teleport: true } } })
  const button = text => wrapper.findAll('button').find(button => button.text().includes(text))
  expect(button('Descargar selección').attributes('disabled')).toBeDefined()
  await wrapper.get('[aria-label="Seleccionar carpeta Season 2"]').setValue(true)
  await button('Descargar selección').trigger('click')
  expect(store.applyBatchSelection).toHaveBeenCalledWith([1, 2], {
    1: { episode: 1, season: null, ep_type: 'episode' },
    2: { episode: 2, season: null, ep_type: 'episode' },
  })
  store.applyBatchSelection.mockClear()
  await button('Cancelar').trigger('click'); await flushPromises()
  expect(store.batchSelector).toBeNull()
  expect(store.applyBatchSelection).not.toHaveBeenCalled()
  wrapper.unmount()
})

it('permite confirmar una temporada completa con numeración local/absoluta y tres extras', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const pinia = createPinia(); setActivePinia(pinia)
  const store = useAnimeStore()
  store.library = [{ id: '42', total_episodes: 25 }]
  const files = Array.from({ length: 25 }, (_, id) => ({
    id, name: `Season 02/Show Season 02 - ${id + 1} (${id + 26}).mkv`,
    season: 2, episode: id + 1, is_video: true, size: 100,
  }))
  files.push(...['16.5 (41.5)', 'NCED EP 18', 'NCED EP 25'].map((name, i) => ({
    id: 25 + i, name: `Season 02/${name}.mkv`, season: 2, episode: i + 1, ep_type: 'special', is_video: true, size: 100,
  })))
  store.batchSelector = { hash: 'a'.repeat(40), animeId: '42', status: 'ready', files }
  store.applyBatchSelection = vi.fn()
  const wrapper = mount(BatchFileSelector, { global: { plugins: [pinia], stubs: { Teleport: true } } })
  await wrapper.get('[aria-label="Seleccionar carpeta Season 02"]').setValue(true)
  expect(wrapper.get('.batch-confirm').element.disabled).toBe(false)
  expect(wrapper.text()).toContain('Extra 3')
  await wrapper.get('.batch-confirm').trigger('click')
  const [ids, matches] = store.applyBatchSelection.mock.calls[0]
  expect(ids).toHaveLength(28)
  expect(Object.values(matches).filter(m => m.ep_type === 'episode')).toHaveLength(25)
  expect(Object.values(matches).filter(m => m.ep_type === 'special')).toHaveLength(3)
  wrapper.unmount()
})

it('señala y despliega los duplicados reales en lugar de un bloqueo sin explicación', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const pinia = createPinia(); setActivePinia(pinia)
  const store = useAnimeStore()
  store.library = [{ id: '42', total_episodes: 25 }]
  store.batchSelector = { animeId: '42', status: 'ready', files: [
    { id: 0, name: 'Season 1/24 English.mkv', season: 1, episode: 24, is_video: true },
    { id: 1, name: 'Season 1/24 Japanese.mkv', season: 1, episode: 24, is_video: true },
    { id: 2, name: 'Season 2/01.mkv', season: 2, episode: 1, is_video: true },
  ] }
  const wrapper = mount(BatchFileSelector, { global: { plugins: [pinia], stubs: { Teleport: true } } })
  await wrapper.get('[aria-label="Seleccionar carpeta Season 1"]').setValue(true)
  expect(wrapper.get('.batch-confirm').element.disabled).toBe(true)
  expect(wrapper.findAll('.batch-file [role="alert"]')).toHaveLength(2)
  expect(wrapper.get('.batch-folder').attributes('open')).toBeDefined()
  await wrapper.get('[aria-label="Seleccionar Season 1/24 English.mkv"]').setValue(false)
  expect(wrapper.get('.batch-confirm').element.disabled).toBe(false)
  wrapper.unmount()
})

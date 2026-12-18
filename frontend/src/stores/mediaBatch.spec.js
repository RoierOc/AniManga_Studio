// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import { useMediaBatchStore } from './mediaBatch'
import { api } from '@/lib/api'
import BatchFileSelector from '@/components/anime/BatchFileSelector.vue'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn().mockResolvedValue({}), post: vi.fn() } }))

beforeEach(() => {
  vi.restoreAllMocks()
  setActivePinia(createPinia()); vi.clearAllMocks()
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
})

const files = [
  { id: 0, name: 'Season 1/S01E01.mkv', selected: false, other_series: 'Otra temporada', size: 100, is_video: true },
  { id: 1, name: 'Season 2/S02E01.mkv', selected: true, size: 200, is_video: true },
]

it('reutiliza el selector y confirma únicamente los archivos de S2', async () => {
  api.post.mockResolvedValueOnce({ metadata_pending: false, files }).mockResolvedValueOnce({ ok: true })
  const store = useMediaBatchStore()
  store.openBatchSelector({ title: 'S01-S02', selection_token: 'fixture' })
  await flushPromises()
  const wrapper = mount(BatchFileSelector, { props: { controller: store }, global: { stubs: { Teleport: true } } })
  expect(wrapper.get('input[aria-label="Seleccionar Season 1/S01E01.mkv"]').attributes('disabled')).toBeDefined()
  expect(wrapper.get('input[aria-label="Seleccionar Season 2/S02E01.mkv"]').element.checked).toBe(true)
  await wrapper.findAll('button').find(b => b.text().includes('Descargar selección')).trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/media/batch/fixture/apply', { selected_file_ids: [1] })
  expect(store.batchSelector).toBeNull()
  wrapper.unmount()
})

it('cancelar mientras llegan metadatos no confirma ni reabre el selector', async () => {
  let finish
  api.post.mockImplementationOnce(() => new Promise(r => { finish = r }))
  const store = useMediaBatchStore()
  store.openBatchSelector({ selection_token: 'fixture' })
  store.closeBatchSelector()
  finish({ metadata_pending: false, files })
  await flushPromises()
  expect(store.batchSelector).toBeNull()
  expect(api.post).toHaveBeenCalledTimes(1)
})

it('muestra el fallo de confirmación y conserva los archivos elegidos para reintentar', async () => {
  const { useUiStore } = await import('./ui')
  const toast = vi.spyOn(useUiStore(), 'toast').mockImplementation(() => {})
  api.post.mockResolvedValueOnce({ metadata_pending: false, files })
    .mockRejectedValueOnce(new Error('La búsqueda caducó. Busca de nuevo el torrent.'))
  const store = useMediaBatchStore()
  const wrapper = mount(BatchFileSelector, { props: { controller: store }, global: { stubs: { Teleport: true } } })
  store.openBatchSelector({ title: 'S01-S02', selection_token: 'fixture' })
  await flushPromises()
  await wrapper.get('.batch-confirm').trigger('click')
  await flushPromises()
  expect(toast).toHaveBeenCalledWith('La búsqueda caducó. Busca de nuevo el torrent.', 'error')
  expect(store.batchSelector.status).toBe('ready')
  expect(wrapper.get('input[aria-label="Seleccionar Season 2/S02E01.mkv"]').element.checked).toBe(true)
  wrapper.unmount()
})

it('confirma una sola vez y actualiza Cine y las descargas generales al aceptar', async () => {
  const { useAnimeStore } = await import('./anime')
  const { useMediaStore } = await import('./media')
  const refreshTorrents = vi.spyOn(useAnimeStore(), 'loadQbt').mockResolvedValue([])
  const refreshQueue = vi.spyOn(useMediaStore(), 'loadQueue').mockResolvedValue()
  let accept
  api.post.mockResolvedValueOnce({ metadata_pending: false, files })
    .mockImplementationOnce(() => new Promise(resolve => { accept = resolve }))
  const store = useMediaBatchStore()
  const wrapper = mount(BatchFileSelector, { props: { controller: store }, global: { stubs: { Teleport: true } } })
  store.openBatchSelector({ title: 'S01-S02', selection_token: 'fixture' })
  await flushPromises()
  await wrapper.get('.batch-confirm').trigger('click')
  expect(wrapper.text()).toContain('Aplicando prioridades')
  await store.applyBatchSelection([1])
  expect(api.post).toHaveBeenCalledTimes(2)
  expect(refreshTorrents).not.toHaveBeenCalled()
  accept({ ok: true })
  await flushPromises()
  expect(refreshTorrents).toHaveBeenCalledOnce()
  expect(refreshQueue).toHaveBeenCalledOnce()
  expect(store.batchSelector).toBeNull()
  wrapper.unmount()
})

it.each(['success', 'error'])('conserva la nueva selección al terminar la anterior con %s', async outcome => {
  const store = useMediaBatchStore()
  const response = Promise.withResolvers()
  api.post.mockReturnValueOnce(response.promise)
  store.batchSelector = { status: 'ready', torrent: { selection_token: 'old' } }
  const pending = store.applyBatchSelection([1])
  store.closeBatchSelector()
  store.batchSelector = { status: 'ready', torrent: { selection_token: 'new' } }
  if (outcome === 'success') response.resolve({})
  else response.reject(new Error('Anterior'))
  await pending
  expect(store.batchSelector?.torrent.selection_token).toBe('new')
})

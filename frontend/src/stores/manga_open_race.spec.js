// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { useMangaStore } from './manga'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/lib/vt', () => ({ vtGo: fn => fn(), marcarTarjeta: vi.fn() }))

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

it('una apertura anterior no pisa los capítulos ni el disco de la ficha actual', async () => {
  const store = useMangaStore()
  store._openSync = item => { store.current = { id: item.id } }
  for (const action of ['_resetTp', 'scheduleMdUpdates', '_loadSourceChapters', '_reconcileTransplant',
    '_reconcileDownloads', '_reconcileChain']) store[action] = vi.fn()
  let finish
  api.get.mockImplementation(url => url.endsWith('/A')
    ? new Promise(resolve => { finish = resolve })
    : Promise.resolve({ chapters: [{ chapter: '2' }], storage_disks: ['E:'] }))
  const a = store.open({ id: 'A' })
  await Promise.resolve()
  await store.open({ id: 'B' })
  finish({ chapters: [{ chapter: '1' }], storage_disks: ['C:'] })
  await a
  expect(store.current.id).toBe('B')
  expect(store.chapters).toEqual([{ chapter: '2' }])
  expect(store.storageDisks).toEqual(['E:'])
})

it('la última estimación gana aunque se resuelva primero y un fallo no muestra datos viejos', async () => {
  vi.useFakeTimers()
  try {
    const store = useMangaStore()
    store.current = { id: 'A' }
    let finish
    api.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce({ pages: 30 })
      .mockRejectedValueOnce(new Error('offline'))
    store.loadExportPreview(['1'])
    await vi.advanceTimersByTimeAsync(400)
    store.loadExportPreview(['2'])
    expect(store.exportPreviewStatus).toBe('loading')
    await vi.advanceTimersByTimeAsync(400)
    finish({ pages: 10 })
    await Promise.resolve()
    expect(store.exportPreview.pages).toBe(30)
    store.loadExportPreview(['3'])
    await vi.advanceTimersByTimeAsync(400)
    expect(store.exportPreviewStatus).toBe('error')
    expect(store.exportPreview.pages).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

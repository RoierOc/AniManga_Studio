import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))
vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
import { api } from '@/lib/api'
import { useMangaStore } from './manga'
beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })
function reader() {
  const store = useMangaStore()
  store.current = { id: 'Work' }
  store.chapters = [{ chapter: '1' }, { chapter: '2' }]
  store.reader = { kind: 'manga', title: 'Work', chapter: '1' }
  return store
}
it('comparte precargas pendientes del vecino y conserva la caché completada', async () => {
  const store = reader()
  const finish = []
  api.post.mockImplementation(() => new Promise(resolve => finish.push(resolve)))
  const pending = [store.prefetchNextChapter(), store.prefetchNextChapter(), store.prefetchNextChapter()]
  const calls = api.post.mock.calls.length
  finish.forEach(resolve => resolve({ pages: ['full-resolution.png'], source: 'upscaled' }))
  const results = await Promise.all(pending)
  expect(calls).toBe(1)
  expect(results).toEqual([['full-resolution.png'], ['full-resolution.png'], ['full-resolution.png']])
  expect(await store.prefetchNextChapter()).toEqual(['full-resolution.png'])
  expect(api.post).toHaveBeenCalledTimes(1)
})
it('no conserva resultados de un lector cerrado y permite reintentar después de un fallo', async () => {
  const store = reader()
  let finish
  api.post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = store.prefetchNextChapter()
  store.reader = null
  finish({ pages: ['stale.png'] })
  expect(await pending).toBeNull()
  expect(store._nextPrefetch.pages).toBeNull()
  store.reader = { kind: 'manga', title: 'Work', chapter: '1' }
  api.post.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ pages: ['fresh.png'] })
  expect(await store.prefetchNextChapter()).toBeNull()
  expect(await store.prefetchNextChapter()).toEqual(['fresh.png'])
})
it('no deja que una precarga original pendiente pise el nuevo capítulo escalado', async () => {
  const store = reader()
  const finish = []
  api.post.mockImplementation(() => new Promise(resolve => finish.push(resolve)))
  const original = store.prefetchNextChapter()
  store.upscaled = { '2': true }
  const upscaled = store.prefetchNextChapter()
  finish[1]({ pages: ['full-upscaled.png'], source: 'upscaled' })
  expect(await upscaled).toEqual(['full-upscaled.png'])
  finish[0]({ pages: ['original.png'], source: 'original' })
  expect(await original).toBeNull()
  expect(store._nextPrefetch.pages).toEqual(['full-upscaled.png'])
})

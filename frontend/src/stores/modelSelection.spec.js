import { setActivePinia, createPinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { useMangaStore } from './manga'
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))
vi.mock('./ui', () => ({ useUiStore: () => ({ toast }) }))
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
  setActivePinia(createPinia()); vi.clearAllMocks()
})
it('activates a model only after the server confirms it and blocks repeated changes', async () => {
  let resolve
  api.post.mockReturnValue(new Promise(done => { resolve = done }))
  const store = useMangaStore()
  const old = store.activeModel
  const request = store.setModel('color')
  expect(store.activeModel).toBe(old)
  expect(store.modelChanging).toBe(true)
  await store.setModel('other')
  expect(api.post).toHaveBeenCalledTimes(1)
  resolve({ status: 'ok', label: 'Color' })
  expect(await request).toBe(true)
  expect(store.activeModel).toBe('color')
  expect(store.modelChanging).toBe(false)
})
it('keeps the current model and explains a busy GPU rejection', async () => {
  const store = useMangaStore()
  const old = store.activeModel
  api.post.mockRejectedValue({ body: '{"message":"Hay un escalado en curso"}' })
  expect(await store.setModel('color')).toBe(false)
  expect(store.activeModel).toBe(old)
  expect(toast).toHaveBeenCalledWith('Hay un escalado en curso', 'error')
})
it('distinguishes a catalog failure from having no models', async () => {
  const store = useMangaStore()
  api.get.mockRejectedValue(new Error('Servidor no disponible'))
  await store.loadModels()
  expect(store.modelsError).toBe('Servidor no disponible')
})
it('keeps local preview URLs from the catalog', async () => {
  api.get.mockResolvedValue({ models: { bw: 'Lines' }, previews: { bw: { detail: { before: '/before', after: '/after' } } } })
  const store = useMangaStore()
  await store.loadModels()
  expect(store.modelsPreviews.bw.detail.after).toBe('/after')
})

// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { api } from '@/lib/api'
import { useMangaUpscaleProfileStore } from './mangaUpscaleProfile'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), del: vi.fn() } }))
beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })
const saved = { model: 'mono', color_model: 'color', eco: true }

it('loads, explicitly saves and removes only the manga profile', async () => {
  api.get.mockResolvedValue({ profile: null })
  api.post.mockResolvedValue({ profile: saved })
  api.del.mockResolvedValue({ profile: null })
  const store = useMangaUpscaleProfileStore()
  await store.load('Manga', false)
  expect(store.profile).toBeNull()
  expect(await store.save(saved)).toBe(true)
  expect(store.profile).toEqual(saved)
  expect(api.post).toHaveBeenCalledWith('/api/upscale/profile?title=Manga', saved)
  await store.clear()
  expect(store.profile).toBeNull()
  expect(api.post.mock.calls.every(([url]) => !url.includes('set_model'))).toBe(true)
})

it('discards stale responses including the same title in another library', async () => {
  let finish
  api.get.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const store = useMangaUpscaleProfileStore()
  const old = store.load('Manga', false)
  api.get.mockResolvedValueOnce({ profile: null })
  await store.load('Manga', true)
  finish({ profile: saved })
  await old
  expect(store.profile).toBeNull()
  expect(store.loading).toBe(false)
})

it('does not turn a load failure into general defaults or allow overwriting it', async () => {
  api.get.mockRejectedValue(new Error('Archivo dañado'))
  const store = useMangaUpscaleProfileStore()
  await store.load('Manga', false)
  expect(store.error).toBe('Archivo dañado')
  expect(await store.save(saved)).toBe(false)
  expect(api.post).not.toHaveBeenCalled()
})

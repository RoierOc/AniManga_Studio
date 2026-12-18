// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { useDiscoveryStore } from './discovery'
import { useMangaStore } from './manga'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))

it('mantiene el alta confirmada y avisa a Biblioteca aunque llegue un listado anterior', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  setActivePinia(createPinia())
  const discovery = useDiscoveryStore()
  const manga = useMangaStore()
  const work = { id: 'work-42', title: 'Obra', ids: { anilist: 42 } }
  let finish
  api.get.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  api.post.mockResolvedValue({ success: true })
  const oldLoad = discovery.loadLibrary()
  const revision = manga.libraryDirty

  expect(await discovery.addToLibrary(work, 'source-42')).toBe('source-42')
  finish([])
  await oldLoad
  expect(discovery.inLibrary(work)).toBe(true)
  expect(manga.libraryDirty).toBe(revision + 1)
})

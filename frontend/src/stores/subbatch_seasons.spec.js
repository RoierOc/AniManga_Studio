import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSubBatchStore } from './subbatch'
import { useAnimeStore } from './anime'
import { api } from '@/lib/api'
import { subtitleBatchKey as key } from '@/lib/subtitleBatchKey'

vi.mock('@/lib/api', () => ({ api: { post: vi.fn().mockResolvedValue({ batch_id: 'test' }), get: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))
beforeEach(() => {
  setActivePinia(createPinia()); vi.useFakeTimers(); vi.clearAllMocks()
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
})
afterEach(() => { useSubBatchStore().close(); vi.useRealTimers(); vi.unstubAllGlobals() })
const items = [{ episode: 1, season: 1, path: '/show/S1/1.mkv' }, { episode: 1, season: 2, path: '/show/S2/1.mkv' }]
it('incluye temporada aunque la clave proporcionada repita el número de episodio', () => {
  expect(key({ episode: 1, season: 1, episode_key: '1' }))
    .not.toBe(key({ episode: 1, season: 2, episode_key: '1' }))
})
function seed() {
  const store = useSubBatchStore(); store.items = items
  store.episodes = items.map(item => ({ ...item, file_present: true, recommended: 'process' }))
  return store
}
it('seleccionar S2E1 envía solo S2E1, no S1E1', async () => {
  const store = seed(); store.toggle(key(items[1])); await store.start()
  expect(api.post.mock.calls[0][1].items).toEqual([items[1]])
})
it('la fuente manual pertenece a su temporada y usa el número de episodio real', async () => {
  const store = seed(); const anime = useAnimeStore()
  anime.translateSubs = vi.fn(async (_, ep, { onPick }) => onPick({ kind: 'track', sub_index: 2 }))
  await store.pickSource(key(items[1]))
  expect(anime.translateSubs.mock.calls[0][1]).toMatchObject({ num: 1, season: 2, local_path: '/show/S2/1.mkv' })
  store.selectAll(); await store.start()
  expect(api.post.mock.calls[0][1].items[0].choice).toBeUndefined()
  expect(api.post.mock.calls[0][1].items[1].choice).toEqual({ kind: 'track', sub_index: 2 })
})
it('distingue progreso y preselección entre temporadas', () => {
  const store = seed(); store.selectProcess(); expect(store.selected.size).toBe(2)
  store.batch = { items: [{ ...items[0], status: 'done' }, { ...items[1], status: 'processing' }] }
  expect(store.liveOf(key(items[1])).status).toBe('processing')
})
it('normaliza claves numéricas que el escaneo devuelve como texto', () => {
  expect(key({ episode: 1, episode_key: '1', season: 1 })).toBe(key({ episode: 1, season: 1 }))
  expect(key({ episode: 1, episode_key: '1', season: 2 })).toBe(key({ episode: 1, season: 2 }))
})

it('distingue E01 de Extra 1 y marca en curso solo la identidad completa', async () => {
  const { subtitleBatchLabel } = await import('@/lib/subtitleBatchKey')
  const regular = { episode: 1, episode_key: '1' }
  const extra = { episode: 1, episode_key: 'sp00e001' }
  expect(subtitleBatchLabel(regular)).toBe('E01')
  expect(subtitleBatchLabel(extra)).toBe('Extra 1')
  expect(subtitleBatchLabel({ episode: 1, ep_type: 'special' })).toBe('Extra 1')
  const store = useSubBatchStore()
  store.batch = { current_episode: 1, current_episode_key: 'sp00e001',
    items: [{ ...regular, status: 'done' }, { ...extra, status: 'processing' }] }
  expect(store.isCurrent(regular)).toBe(false)
  expect(store.isCurrent(extra)).toBe(true)
  expect(store.liveOf(key(extra)).status).toBe('processing')
  store.batch.current_episode_key = '1'
  expect(store.isCurrent(regular)).toBe(true)
  expect(store.isCurrent(extra)).toBe(false)
})

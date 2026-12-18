import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useMediaStore } from './media'
import { api } from '@/lib/api'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))
beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })

it('envía juntos los filtros de género, año y nota', () => {
  const s = useMediaStore()
  s.discoverGenre = '18'; s.discoverYear = '2025'; s.discoverScore = 8
  const p = new URL(s._discoverUrl(2), 'http://localhost').searchParams
  expect(Object.fromEntries(p)).toMatchObject({ genre: '18', year: '2025', score: '8', page: '2' })
})

it('una respuesta antigua no pisa el nuevo filtro', async () => {
  const s = useMediaStore()
  vi.spyOn(s, 'loadGenres').mockResolvedValue()
  let finishOld
  api.get.mockImplementationOnce(() => new Promise(r => { finishOld = r }))
    .mockResolvedValueOnce({ results: [{ tmdb_id: 2 }] })
  const old = s.loadDiscover()
  s.discoverYear = '2025'
  await s.loadDiscover()
  finishOld({ results: [{ tmdb_id: 1 }] })
  await old
  expect(s.discover.map(x => x.tmdb_id)).toEqual([2])
})

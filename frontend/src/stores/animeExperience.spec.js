// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAnimeExperienceStore } from './animeExperience'
import { useAnimeStore } from './anime'
import { api } from '@/lib/api'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), del: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))
vi.mock('./ui', () => ({ useUiStore: () => ({ toast: vi.fn() }) }))
beforeEach(() => {
  const values = new Map()
  vi.stubGlobal('localStorage', { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)) })
  setActivePinia(createPinia()); vi.clearAllMocks()
})

it('oculta una serie sin perder progreso y reaparece tras un visionado nuevo', () => {
  const anime = useAnimeStore()
  anime.library = [{ id: '42', last_watched_at: 100, last_ep: 1,
    episodes: [{ num: 1, in_local: true, watched: false, resume_pos: 90 }] }]
  const scenes = useAnimeExperienceStore()
  expect(anime.continueWatching).toHaveLength(1)
  scenes.hidden = { 42: 100 }
  expect(anime.continueWatching).toHaveLength(0)
  expect(anime.library[0].episodes[0].resume_pos).toBe(90)
  anime.library[0].last_watched_at = 101
  expect(anime.continueWatching).toHaveLength(1)
})

it('un error al ocultar conserva las preferencias anteriores', async () => {
  const experience = useAnimeExperienceStore()
  experience.hidden = { 7: 100 }
  api.post.mockRejectedValue(new Error('Sin conexión'))
  await experience.hide({ id: '42' })
  expect(experience.hidden).toEqual({ 7: 100 })
})

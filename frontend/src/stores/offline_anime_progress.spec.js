// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn(), onStatus: vi.fn() }))
import { useAnimeStore } from './anime'

beforeEach(() => {
  const values = new Map()
  vi.stubGlobal('localStorage', { getItem: key => values.get(key) ?? null,
    setItem: (key,value) => values.set(key,String(value)) })
  setActivePinia(createPinia())
})
it('progreso offline desmarca una repeticion y conserva el ancla mas reciente del PC', () => {
  const store = useAnimeStore()
  store.library = [{id:'42',last_ep:2,episodes:[{num:1,watched:true,resume_pos:0}]}]
  store._onPosition({anime_id:'42',ep_str:'1',position:300,watched:false,last_ep:'2'})
  expect(store.library[0].episodes[0].watched).toBe(false)
  expect(store.library[0].episodes[0].resume_pos).toBe(300)
  expect(String(store.library[0].last_ep)).toBe('2')
  store._onWatched({anime_id:'42',ep_str:'1',watched:true,last_ep:'2'})
  expect(store.library[0].episodes[0].watched).toBe(true)
  expect(String(store.library[0].last_ep)).toBe('2')
})

it('mpv externo continúa hacia delante aunque queden huecos y respeta la cancelación', () => {
  vi.useFakeTimers()
  const store = useAnimeStore()
  const play = vi.spyOn(store, 'play').mockResolvedValue()
  store.library = [{ id: '42', episodes: [1, 3, 5].map(num => ({ num, in_local: true })) }]
  const finish = num => store._onWatched({ anime_id: '42', ep_str: String(num), watched: true, from_mpv: true })
  try {
    finish(3)
    expect(store.autoplay.ep.num).toBe(5)
    store.dismissAutoplay()
    vi.advanceTimersByTime(11000)
    expect(play).not.toHaveBeenCalled()
    finish(3)
    vi.advanceTimersByTime(10000)
    expect(play).toHaveBeenCalledTimes(1)
    expect(play.mock.calls[0][1].num).toBe(5)
    finish(5)
    expect(store.autoplay).toBeNull()
  } finally {
    store.dismissAutoplay()
    vi.useRealTimers()
  }
})

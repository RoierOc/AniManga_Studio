// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { shallowMount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAnimeStore } from '@/stores/anime'
import AnimeLibrary from './AnimeLibrary.vue'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn().mockResolvedValue({}) } }))

it('la vista completa reutiliza los cuadros de episodio de Seguir viendo sin portadas de biblioteca', () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  setActivePinia(createPinia())
  const store = useAnimeStore()
  store.libFilter = 'completed'
  store.libSearch = 'otro título'
  store.library = Array.from({ length: 40 }, (_, i) => ({ id: String(i), title: `Serie ${i}`, last_watched_at: 1000 + i,
    episodes: [{ num: 1, ep_type: 'episode', in_local: true, watched: false, resume_pos: 25, duration: 100 }] }))
  const wrapper = shallowMount(AnimeLibrary, { props: { startedOnly: true } })
  expect(wrapper.text()).toContain('Animes iniciados')
  expect(wrapper.findAllComponents({ name: 'AnimeCard' })).toHaveLength(0)
  const grid = wrapper.findComponent({ name: 'ContinueRail' })
  expect(grid.props('grid')).toBe(true)
  expect(grid.props('items')).toHaveLength(40)
  expect(grid.props('items')[0]).toMatchObject({ title: 'Serie 39', subtitle: 'Episodio 1 · 2 min restantes', progress: 25 })
  expect(grid.props('items')[0].thumb).toContain('/api/anime/')
  wrapper.unmount()
})

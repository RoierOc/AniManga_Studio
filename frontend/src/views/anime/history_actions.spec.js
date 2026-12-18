// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import History from './History.vue'
import { useAnimeStore } from '@/stores/anime'
vi.mock('@/stores/anime', () => ({ useAnimeStore: vi.fn() }))

it('desglosa una sesión y reproduce el episodio concreto, sin abrir otro capítulo', async () => {
  const episode = { num: 2, ep_type: 'episode', in_local: true }
  const anime = { id: '42', episodes: [episode] }
  const store = reactive({ historyLoaded: true, historyError: '', library: [anime],
    history: [{ anime_id: '42', episode: 2, watched_at: 200 }, { anime_id: '42', episode: 1, watched_at: 100 }],
    play: vi.fn(), openDetail: vi.fn() })
  useAnimeStore.mockReturnValue(store)
  const wrapper = mount(History, { global: { plugins: [createPinia()], stubs: { Icon: true, ContextMenu: true } } })
  await wrapper.get('.hrow').trigger('click')
  expect(wrapper.findAll('.hrow')).toHaveLength(3)
  await wrapper.findAll('.hrow')[1].trigger('click')
  expect(store.play).toHaveBeenCalledWith(anime, episode)
  expect(store.openDetail).not.toHaveBeenCalled()
  wrapper.unmount()
})

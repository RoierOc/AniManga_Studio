// @vitest-environment happy-dom
import { it, expect, vi } from 'vitest'
import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { useAnimeStore } from '@/stores/anime'
import AnimeStudio from './AnimeStudio.vue'
import HistoryCalendar from '@/views/HistoryCalendar.vue'
import History from './History.vue'

it('abre el calendario como historial y conserva la lista como vista secundaria', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const pinia = createPinia()
  const anime = useAnimeStore(pinia)
  anime.sub = 'history'
  vi.spyOn(anime, 'init').mockImplementation(() => {})
  vi.spyOn(anime, 'loadLibrary').mockResolvedValue(undefined)
  vi.spyOn(anime, 'needsAnimeMetadataBackfill').mockReturnValue(false)
  const wrapper = shallowMount(AnimeStudio, { global: { plugins: [pinia] } })
  expect(wrapper.findComponent(HistoryCalendar).exists()).toBe(true)
  anime.sub = 'historyList'
  await wrapper.vm.$nextTick()
  expect(wrapper.findComponent(History).exists()).toBe(true)
  wrapper.unmount()
  vi.unstubAllGlobals()
})

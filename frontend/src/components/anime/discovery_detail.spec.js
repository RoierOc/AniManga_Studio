// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import DiscoverCard from './DiscoverCard.vue'
import { useAnimeStore } from '@/stores/anime'
vi.mock('@/stores/anime', () => ({ useAnimeStore: vi.fn() }))

it('abrir la ficha con clic o teclado nunca añade la serie; el botón sí', async () => {
  const anime = { al_id: 42, title: 'Serie' }
  const store = { isInLibrary: () => false, openDiscoveryDetail: vi.fn(), openTorrents: vi.fn(), addToLibrary: vi.fn() }
  useAnimeStore.mockReturnValue(store)
  const wrapper = mount(DiscoverCard, { props: { anime, detailOnOpen: true }, global: { stubs: { Icon: true } } })
  await wrapper.get('article').trigger('click')
  await wrapper.get('article').trigger('keydown', { key: 'Enter' })
  expect(store.openDiscoveryDetail).toHaveBeenCalledTimes(2)
  expect(store.addToLibrary).not.toHaveBeenCalled()
  expect(store.openTorrents).not.toHaveBeenCalled()
  await wrapper.get('.sc__add').trigger('click')
  expect(store.addToLibrary).toHaveBeenCalledWith(anime)
  expect(store.openDiscoveryDetail).toHaveBeenCalledTimes(2)
  wrapper.unmount()
})

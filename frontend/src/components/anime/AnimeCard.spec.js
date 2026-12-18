// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import AnimeCard from './AnimeCard.vue'
vi.mock('@/stores/anime', () => ({ useAnimeStore: () => ({ airing: {}, nowSec: 0 }) }))
it('abre la ficha desde la tarjeta sin acciones de hover y conserva selección', async () => {
  const anime = { id: 'test', title: 'Serie', episodes: [], genres: ['Drama'] }
  const w = mount(AnimeCard, { props: { anime, selectable: true } })
  expect(w.findAll('button')).toHaveLength(0)
  await w.get('article').trigger('click')
  expect(w.emitted('open')[0]).toEqual([anime])
  await w.get('article').trigger('click', { shiftKey: true })
  expect(w.emitted('select')).toHaveLength(1)
  w.unmount()
})

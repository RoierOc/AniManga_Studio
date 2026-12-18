// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import AnimeExplore from './AnimeExplore.vue'
import { useAnimeStore } from '@/stores/anime'
vi.mock('@/stores/anime', () => ({ useAnimeStore: vi.fn() }))

it('configura varias categorías sin consultar hasta aplicar; conserva ranking y limpia filtros', async () => {
  const store = reactive({
    exploreGenres: ['Romance'], exploreTags: ['Josei'], exploreTagRank: 60, exploreExcludedTags: [], exploreExcludedGenres: [], exploreShorter: false,
    exploreStatus: 'FINISHED', exploreYearFrom: 2020, exploreYearTo: 2020,
    exploreMinScore: 80, exploreEpisodeLimit: '13', exploreFormat: 'TV', exploreSort: 'score',
    exploreError: '', exploreGenreError: '', exploreLoading: false, exploreHasNext: false,
    exploreGenreList: [{ name: 'Romance', type: 'genre' }, { name: 'Drama', type: 'genre' },
      { name: 'Josei', type: 'tag' }, { name: 'Time Manipulation', type: 'tag' }, { name: 'Survival', type: 'tag' }],
    explore: Array.from({ length: 32 }, (_, i) => ({ al_id: i + 1 })),
    loadExploreGenres: vi.fn(), loadExplore: vi.fn(),
  })
  useAnimeStore.mockReturnValue(store)
  const wrapper = mount(AnimeExplore, { global: { stubs: { Select: true, DiscoverCard: true, Icon: true, ErrorState: true, EmptyState: true, Skeleton: true } } })
  const control = label => wrapper.findAllComponents({ name: 'Select' }).find(s => s.props('ariaLabel') === label)
  const panel = wrapper.get('details.filters-panel')
  expect(panel.element.open).toBe(false)
  expect(panel.get('summary').text()).toContain('Personalizar búsqueda')
  expect(wrapper.findAll('details')).toHaveLength(1)
  expect(control('Orden del catálogo').element.closest('details')).toBe(panel.element)
  expect(wrapper.get('.expl__summary').element.closest('details')).toBeNull()
  expect(wrapper.get('input[type="search"]').attributes('aria-describedby')).toBe('explore-category-help')
  expect(wrapper.get('#explore-category-help').text()).toContain('Aplicar filtros')
  panel.element.open = true
  expect(wrapper.findAllComponents({ name: 'DiscoverCard' }).at(-1).props('rank')).toBe(32)
  expect(wrapper.findAllComponents({ name: 'DiscoverCard' }).every(card => card.props('detailOnOpen'))).toBe(true)
  await wrapper.get('input[type="search"]').setValue('tiempo')
  expect(control('Añadir temática').props('options').map(o => o.value)).toEqual(['', 'Time Manipulation'])
  await control('Añadir temática').vm.$emit('change', 'Time Manipulation')
  await wrapper.get('input[type="search"]').setValue('')
  await control('Añadir género').vm.$emit('change', 'Drama')
  await control('Excluir temática').vm.$emit('change', 'Survival')
  expect(control('Añadir temática').props('options').some(o => o.value === 'Survival')).toBe(false)
  await wrapper.get('input[type="range"]').setValue('80')
  await control('Nota mínima').vm.$emit('update:modelValue', 90)
  expect(store.loadExplore).not.toHaveBeenCalled()
  expect(store.exploreTags).toEqual(['Josei'])
  expect(wrapper.text()).toContain('Cambios sin aplicar')
  panel.element.open = false
  panel.element.open = true
  expect(wrapper.get('input[type="range"]').element.value).toBe('80')
  await wrapper.get('form').trigger('submit')
  expect(store.exploreTags).toEqual(['Josei', 'Time Manipulation'])
  expect(store.exploreGenres).toEqual(['Romance', 'Drama'])
  expect(store.exploreExcludedTags).toEqual(['Survival'])
  expect(store.exploreTagRank).toBe(80)
  expect(store.loadExplore).toHaveBeenCalledTimes(1)
  expect(wrapper.get('.expl__summary').text()).toContain('Relevancia mínima 80%')
  await control('Año desde').vm.$emit('update:modelValue', 2021)
  expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
  await wrapper.get('.filters__actions button[type="button"]').trigger('click')
  expect(store.exploreGenres).toEqual([])
  expect(store.exploreTags).toEqual([])
  expect(store.exploreExcludedTags).toEqual([])
  expect(store.exploreMinScore).toBe(0)
  expect(store.exploreTagRank).toBe(60)
  expect(store.loadExplore).toHaveBeenCalledTimes(2)
  store.exploreReference = { al_id: 99, title: 'Mi referencia', genres: ['Drama'], tags: [{ name: 'Josei', rank: 90 }], episodes: 24 }
  await wrapper.vm.$nextTick()
  expect(wrapper.get('.expl__reference').text()).toContain('Mi referencia')
  expect(wrapper.get('.expl__reason').text()).toContain('Sin rasgos compartidos disponibles')
  expect(wrapper.findAllComponents({ name: 'DiscoverCard' }).every(card => card.props('rank') === 0)).toBe(true)
  const trait = wrapper.findAll('.filters__traits button').find(button => button.text() === 'Drama')
  await trait.trigger('click')
  await wrapper.get('input[type="checkbox"]').setValue(true)
  expect(store.exploreGenres).toEqual([])
  await wrapper.get('form').trigger('submit')
  expect(store.exploreGenres).toEqual(['Drama'])
  expect(store.exploreShorter).toBe(true)
  wrapper.unmount()
})

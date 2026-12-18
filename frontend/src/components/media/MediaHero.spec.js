// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { reactive, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { useAnimeStore } from '@/stores/anime'
import MediaHero from './MediaHero.vue'

vi.mock('@/stores/anime', () => ({ useAnimeStore: vi.fn() }))

it('precarga un solo vecino y suspende la rotación mientras el reproductor cubre la vista', async () => {
  vi.useFakeTimers()
  let observe
  vi.stubGlobal('IntersectionObserver', class {
    constructor(fn) { observe = fn }
    observe() {}
    disconnect() {}
  })
  const requests = []
  vi.stubGlobal('Image', class { set src(url) { requests.push(url) } })
  const anime = reactive({ nativePlayer: null })
  useAnimeStore.mockReturnValue(anime)
  const items = [1, 2].map(id => ({ id, title: String(id), art: '/cover-' + id }))
  const wrapper = mount(MediaHero, { props: { items } })
  try {
    await nextTick()
    expect(requests).toHaveLength(1)
    observe([{ target: wrapper.element, isIntersecting: false }])
    await nextTick()
    expect(wrapper.classes()).toContain('is-paused')
    vi.advanceTimersByTime(80_000)
    await nextTick()
    expect(wrapper.emitted('featured')).toEqual([[1]])
    anime.nativePlayer = {}
    observe([{ target: wrapper.element, isIntersecting: true }])
    await nextTick()
    await wrapper.setProps({ items: [...items] })
    vi.advanceTimersByTime(80_000)
    await nextTick()
    expect(requests).toHaveLength(1)
    expect(wrapper.emitted('featured')).toEqual([[1]])
    anime.nativePlayer = null
    await nextTick()
    expect(wrapper.classes()).not.toContain('is-paused')
    expect(requests).toHaveLength(1)
    vi.advanceTimersByTime(8000)
    await nextTick()
    expect(wrapper.emitted('featured')).toEqual([[1], [2]])
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

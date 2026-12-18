// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import EpisodeHoverPreview from './EpisodeHoverPreview.vue'
import { api } from '@/lib/api'

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

it('espera antes de generar, mantiene una sola vista y cancela al salir', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  const post = vi.spyOn(api, 'post').mockResolvedValue({ status: 'ready', url: '/clip.mp4' })
  const wrapper = mount({ components: { EpisodeHoverPreview }, template: '<div class="cw__row"><button><EpisodeHoverPreview :anime="{id:\'a\'}" :ep="{num:1,local_path:\'/episode.mkv\'}" enabled /></button><button><EpisodeHoverPreview :anime="{id:\'a\'}" :ep="{num:2}" enabled /></button></div>' })
  const buttons = wrapper.findAll('button')
  await buttons[0].trigger('pointerenter')
  await vi.advanceTimersByTimeAsync(400)
  await wrapper.trigger("scroll")
  await vi.advanceTimersByTimeAsync(400)
  expect(post).not.toHaveBeenCalled()
  await buttons[0].trigger('pointerleave')
  await vi.advanceTimersByTimeAsync(200)
  expect(post).not.toHaveBeenCalled()
  await buttons[0].trigger('pointerenter')
  await vi.advanceTimersByTimeAsync(500); await flushPromises()
  expect(wrapper.findAll('video')).toHaveLength(1)
  expect(wrapper.find('[role="status"]').exists()).toBe(false)
  expect(post.mock.calls[0][1]).toMatchObject({ anime_id: 'a', episode: 1, local_path: '/episode.mkv' })
  await buttons[1].trigger('pointerenter')
  expect(wrapper.findAll('video')).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(500); await flushPromises()
  expect(wrapper.findAll('video')).toHaveLength(1)
  await buttons[1].trigger('click')
  expect(wrapper.findAll('video')).toHaveLength(0)
  wrapper.unmount(); vi.unstubAllGlobals()
})

it('no genera para episodios deshabilitados ni con movimiento reducido', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const post = vi.spyOn(api, 'post')
  const wrapper = mount({ components: { EpisodeHoverPreview }, data: () => ({ enabled: true }), template: '<button><EpisodeHoverPreview :anime="{id:\'a\'}" :ep="{num:1}" :enabled="enabled" /></button>' })
  await wrapper.trigger('pointerenter'); await vi.advanceTimersByTimeAsync(600)
  expect(post).not.toHaveBeenCalled()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  await wrapper.setData({ enabled: false })
  await wrapper.trigger('focus'); await vi.advanceTimersByTimeAsync(600)
  expect(post).not.toHaveBeenCalled()
  wrapper.unmount(); vi.unstubAllGlobals()
})

it('una ficha con 300 episodios solo observa el activo y libera la observación al salir', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const observe = vi.fn()
  const disconnect = vi.fn()
  vi.stubGlobal('IntersectionObserver', class {
    observe = observe
    disconnect = disconnect
    takeRecords = () => []
  })
  const wrapper = mount({
    components: { EpisodeHoverPreview },
    template: '<div><button v-for="n in 300" :key="n"><EpisodeHoverPreview :anime="{id:1}" :ep="{num:n}" enabled /></button></div>',
  })
  try {
    const buttons = wrapper.findAll('button')
    expect(observe).not.toHaveBeenCalled()
    await buttons[299].trigger('focus')
    expect(observe).toHaveBeenCalledOnce()
    await buttons[1].trigger('pointerenter')
    expect(disconnect).toHaveBeenCalledOnce()
    await buttons[1].trigger('pointerleave')
    expect(disconnect).toHaveBeenCalledTimes(2)
  } finally {
    wrapper.unmount()
    vi.unstubAllGlobals()
  }
})

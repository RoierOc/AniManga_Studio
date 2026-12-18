// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import PlayerOverlay from './PlayerOverlay.vue'
import { api } from '@/lib/api'

vi.mock('@/stores/anime', () => ({ useAnimeStore: () => ({
  player: { anime: { id: 1, title: 'Serie', episodes: [] }, ep: { num: 1 }, loading: true },
  skipTimes: {}, playerNext: () => null,
}) }))
vi.mock('@/lib/api', () => ({ api: { post: vi.fn().mockResolvedValue({}) } }))

it('guarda el progreso al ocultarse y libera el listener al desmontar con sesión abierta', () => {
  const beacon = vi.fn()
  vi.stubGlobal('localStorage', { getItem: () => null })
  const removed = vi.spyOn(window, 'removeEventListener')
  Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: beacon })
  try {
    const wrapper = mount(PlayerOverlay, { global: { stubs: { Teleport: true, Icon: true } } })
    window.dispatchEvent(new Event('pagehide'))
    expect(beacon).toHaveBeenCalledOnce()
    wrapper.unmount()
    expect(removed).toHaveBeenCalledWith('pagehide', expect.any(Function))
    window.dispatchEvent(new Event('pagehide'))
    expect(beacon).toHaveBeenCalledTimes(2)
    expect(api.post).not.toHaveBeenCalled()
  } finally {
    delete navigator.sendBeacon
    removed.mockRestore()
    vi.unstubAllGlobals()
  }
})

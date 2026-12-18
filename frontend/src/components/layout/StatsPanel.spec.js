// @vitest-environment happy-dom
import { reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/stores/ui', () => ({ useUiStore: vi.fn() }))
vi.mock('@/stores/media', () => ({ useMediaStore: vi.fn() }))

import { useUiStore } from '@/stores/ui'
import { useMediaStore } from '@/stores/media'
import StatsPanel from './StatsPanel.vue'

describe('capacidad por unidad en estadísticas', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useUiStore.mockReturnValue(reactive({ mode: 'anime', showRetro: false }))
    useMediaStore.mockReturnValue(reactive({ stats: {}, init: vi.fn() }))
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        library: { manga_series: 0, anime_series: 0, chapters: 0, upscaled_chapters: 0, translated_chapters: 0, episodes: 0 },
        storage: {
          anime: 0, original: 0, upscaled: 0, total: 0,
          roots: [{ id: 'base', label: 'C:', free: 1_500_000_000, total: 4_000_000_000, online: true }],
        },
        activity: { episodes_month: 0, series_month: 0, last_watched: null },
        daily: { labels: [], watched: [], upscaled: [] },
      }),
    })))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('muestra espacio libre/total etiquetado por raíz y no una sola unidad implícita', async () => {
    const wrapper = mount(StatsPanel, { global: { stubs: { Icon: true } } })
    await flushPromises()

    expect(wrapper.text()).toContain('C: · libres')
    expect(wrapper.text()).toContain('1.50 GB / 4.00 GB')
    expect(wrapper.text()).not.toContain('Libre en disco')
    await new Promise(resolve => setTimeout(resolve, 0))
    wrapper.unmount()
  })
})

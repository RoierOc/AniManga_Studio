// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAnimeStore } from '@/stores/anime'
import { useAnimeExperienceStore } from '@/stores/animeExperience'
import AnimeLibrary from '@/views/anime/AnimeLibrary.vue'
import EpisodeHoverPreview from '@/components/anime/EpisodeHoverPreview.vue'

const mocks = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn(), del: vi.fn() } }))
vi.mock('@/lib/api', () => ({ api: mocks.api }))

const wrappers = new Set()
function render(component, options) {
  const wrapper = mount(component, options)
  wrappers.add(wrapper)
  return wrapper
}

const episode = (num, overrides = {}) => ({ num, ep_type: 'episode', in_local: true, ...overrides })
const series = (id, title, status = 'watching', overrides = {}) => ({
  id, title, status, episodes: [], ...overrides,
})

beforeEach(() => {
  const saved = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, String(value)),
    removeItem: key => saved.delete(key),
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  document.documentElement.dataset.theme = 'prisma'
  setActivePinia(createPinia())
  vi.clearAllMocks()
  mocks.api.get.mockResolvedValue([])
  mocks.api.post.mockResolvedValue({})
  mocks.api.del.mockResolvedValue({})
})

afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('data-theme')
  document.body.innerHTML = ''
})

describe('flujos funcionales Prisma PC', () => {
  it('fila 28: Seguir viendo prioriza el último episodio en curso, cae al siguiente y excluye series completas', async () => {
    const store = useAnimeStore()
    useAnimeExperienceStore().hidden = {}
    store.library = [
      series('anchor', 'Anclada', 'watching', {
        last_watched_at: 30, last_ep: 2,
        episodes: [episode(2, { resume_pos: 120, duration: 600 }), episode(7, { resume_pos: 500, duration: 600 })],
      }),
      series('next', 'Siguiente', 'watching', {
        last_watched_at: 20, last_ep: 1,
        episodes: [episode(1, { watched: true }), episode(2)],
      }),
      series('done', 'Terminada', 'completed', {
        last_watched_at: 10, last_ep: 2,
        episodes: [episode(1, { watched: true }), episode(2, { watched: true })],
      }),
    ]

    const wrapper = render(AnimeLibrary, { props: { startedOnly: true } })
    await flushPromises()

    expect(wrapper.findAll('.cwc__title').map(node => node.text())).toEqual(['Anclada', 'Siguiente'])
    expect(wrapper.findAll('.cwc__epnum').map(node => node.text())).toEqual([
      expect.stringContaining('Episodio 2'), 'Episodio 2',
    ])
    expect(wrapper.text()).not.toContain('Terminada')
  })

  it('fila 42: cancela al salir, muestra el error real y no inicia preview con movimiento reducido', async () => {
    vi.useFakeTimers()
    let signal
    mocks.api.post.mockImplementationOnce((_path, _payload, options) => {
      signal = options.signal
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => {
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      }))
    }).mockRejectedValueOnce(new Error('preview unavailable'))

    const wrapper = render({
      components: { EpisodeHoverPreview },
      template: '<button><EpisodeHoverPreview :anime="{ id: \'local-1\' }" :ep="{ num: 2, local_path: \'/demo/ep2.mkv\' }" enabled /></button>',
    })
    const card = wrapper.get('button')
    await card.trigger('pointerenter')
    await vi.advanceTimersByTimeAsync(500)
    await flushPromises()
    expect(mocks.api.post).toHaveBeenCalledWith('/api/anime/episode_preview',
      expect.objectContaining({ anime_id: 'local-1', episode: 2, local_path: '/demo/ep2.mkv' }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }))

    await card.trigger('contextmenu')
    expect(signal.aborted).toBe(true)
    expect(wrapper.find('video').exists()).toBe(false)

    await card.trigger('pointerenter')
    await vi.advanceTimersByTimeAsync(500)
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toBe('Vista previa no disponible')

    await card.trigger('pointerleave')
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    await card.trigger('pointerenter')
    await vi.advanceTimersByTimeAsync(600)
    expect(mocks.api.post).toHaveBeenCalledTimes(2)
  })
})

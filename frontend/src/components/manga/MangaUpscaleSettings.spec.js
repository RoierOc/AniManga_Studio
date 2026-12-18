// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { api } from '@/lib/api'
import { useMangaStore } from '@/stores/manga'
import { useMangaUpscaleProfileStore } from '@/stores/mangaUpscaleProfile'
import Settings from './MangaUpscaleSettings.vue'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), del: vi.fn() } }))
beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  vi.stubGlobal('localStorage', new Storage())
})
function setup(profile = null) {
  const manga = useMangaStore()
  manga.$patch({ models: { mono: 'Líneas', other: 'Detalle', color: 'Ilustración' }, modelsColor: { color: true }, modelsAvailable: { mono: true, other: true, color: true }, activeModel: 'mono', colorModel: 'color', eco: true })
  const profiles = useMangaUpscaleProfileStore()
  profiles.$patch({ title: 'Manga', scope: 'false:Manga', ready: true, profile })
  const wrapper = mount(Settings)
  return { manga, profiles, wrapper }
}

it('only persists a draft on confirmation and never switches GPU models', async () => {
  const { manga, wrapper } = setup()
  await wrapper.get('[data-model="other"]').trigger('click')
  await wrapper.get('input[type="checkbox"]').setValue(false)
  expect(api.post).not.toHaveBeenCalled()
  expect(manga.activeModel).toBe('mono')
  expect(manga.eco).toBe(true)
  api.post.mockImplementation(async (_, body) => ({ profile: body }))
  await wrapper.get('.mus__save').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledExactlyOnceWith('/api/upscale/profile?title=Manga', { model: 'other', color_model: 'color', eco: false })
  expect(wrapper.text()).toContain('Este manga usa un perfil propio')
  expect(manga.activeModel).toBe('mono')
  expect(manga.eco).toBe(true)
  wrapper.unmount()
})

it('removes the profile and restores defaults without loading weights', async () => {
  const { wrapper } = setup({ model: 'other', color_model: 'color', eco: false })
  api.del.mockResolvedValue({ profile: null })
  await wrapper.get('.mus__head button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('Este manga usa los ajustes generales')
  expect(wrapper.get('input').element.checked).toBe(true)
  expect(wrapper.get('[data-model="mono"]').attributes('aria-pressed')).toBe('true')
  expect(api.post).not.toHaveBeenCalled()
  wrapper.unmount()
})

it('can pin unchanged general defaults and blocks editing when loading failed', async () => {
  const { profiles, wrapper } = setup()
  expect(wrapper.get('.mus__save').attributes('disabled')).toBeUndefined()
  profiles.ready = false
  profiles.error = 'No se pudo leer el archivo'
  await flushPromises()
  expect(wrapper.text()).toContain('No se pudo leer el archivo')
  expect(wrapper.find('.mus__save').exists()).toBe(false)
  wrapper.unmount()
})

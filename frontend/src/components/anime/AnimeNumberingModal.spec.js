// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
import { api } from '@/lib/api'
import AnimeNumberingModal from './AnimeNumberingModal.vue'

it('previsualiza 25–26 a 1–2 y guarda solo después de confirmar', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
  const files = [25, 26].map(episode => ({ id: String(episode), name: `${episode}.mkv`, episode, season: null, ep_type: 'episode', is_video: true }))
  api.get.mockImplementation(async url => url.endsWith('/numbering') ? { files, fingerprint: 'snapshot' } : [])
  api.post.mockResolvedValue({ ok: true })
  const wrapper = mount(AnimeNumberingModal, { props: { open: true, anime: { id: '42', title: 'Show' } }, global: { plugins: [createPinia()], stubs: { Teleport: true } } })
  await flushPromises()
  await wrapper.get('[aria-label="Nueva numeración empieza en"]').setValue('1')
  await wrapper.findAll('button').find(b => b.text() === 'Aplicar al rango').trigger('click')
  expect(wrapper.text()).toContain('Ep 25 → Ep 1')
  expect(api.post).not.toHaveBeenCalled()
  await wrapper.findAll('button').find(b => b.text().includes('Guardar numeración')).trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/anime/library/42/numbering', { fingerprint: 'snapshot', matches: {
    25: { episode: 1, season: null, ep_type: 'episode' }, 26: { episode: 2, season: null, ep_type: 'episode' },
  } })
  expect(wrapper.emitted('update:open')).toContainEqual([false])
  wrapper.unmount()
  vi.unstubAllGlobals()
})

it('bloquea una colisión con un archivo desmarcado y explica por qué', async () => {
  api.get.mockResolvedValue({ fingerprint: 'snapshot', files: [1, 2].map(episode => ({ id: String(episode), name: `${episode}.mkv`, episode, season: null, ep_type: 'episode', is_video: true })) })
  const wrapper = mount(AnimeNumberingModal, { props: { open: true, anime: { id: '42', title: 'Show' } }, global: { plugins: [createPinia()], stubs: { Teleport: true } } })
  await flushPromises()
  await wrapper.get('[aria-label="Corregir 2.mkv"]').setValue(false)
  await wrapper.get('[aria-label="Episodio de 1.mkv"]').setValue('2')
  expect(wrapper.text()).toContain('La nueva numeración tiene asociaciones duplicadas o no válidas')
  expect(wrapper.findAll('button').find(b => b.text().includes('Guardar numeración')).attributes('disabled')).toBeDefined()
  wrapper.unmount()
})

it('adapta la numeración absoluta a la ficha y elimina la temporada del torrent', async () => {
  api.get.mockResolvedValue({ fingerprint: 'snapshot', files: [76, 77].map(episode => ({ id: String(episode), name: `${episode}.mkv`, episode, season: 4, ep_type: 'episode', is_video: true })),
    suggestion: { first: 76, last: 77, start: 1, clear_season: true, file_ids: ['76', '77'] } })
  const wrapper = mount(AnimeNumberingModal, { props: { open: true, anime: { id: '42', title: 'Part 2' } }, global: { plugins: [createPinia()], stubs: { Teleport: true } } })
  await flushPromises()
  await wrapper.findAll('button').find(b => b.text() === 'Usar numeración de esta temporada').trigger('click')
  expect(wrapper.text()).toContain('T4 · Ep 76 → Ep 1')
  expect(wrapper.get('[aria-label="Temporada de 76.mkv"]').element.value).toBe('')
  expect(wrapper.get('[aria-label="Episodio de 77.mkv"]').element.value).toBe('2')
  wrapper.unmount()
})

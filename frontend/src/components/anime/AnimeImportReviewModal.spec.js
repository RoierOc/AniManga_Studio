// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
vi.mock('@/lib/api', () => ({ api: { post: vi.fn(), get: vi.fn() } }))
import { api } from '@/lib/api'
import { useAnimeImportReviewStore } from '@/stores/animeImportReview'
import AnimeImportReviewModal from './AnimeImportReviewModal.vue'

it('no importa al abrir; corrige, confirma y envía las asociaciones completas', async () => {
  const pinia = createPinia(); setActivePinia(pinia)
  const files = [{ id: '1.mkv', name: '1.mkv', is_video: true, episode: 1, season: null, ep_type: 'episode', selected: true },
    { id: 'copy.mkv', name: 'copy.mkv', is_video: true, episode: 1, season: null, ep_type: 'episode', selected: true }]
  api.post.mockResolvedValue({ files, fingerprint: 'snapshot' })
  const commit = vi.fn(async () => true), store = useAnimeImportReviewStore()
  await store.open('/files', { al_id: 42, title: 'Show' }, commit)
  const wrapper = mount(AnimeImportReviewModal, { global: { plugins: [pinia], stubs: { Teleport: true } } })
  const confirm = () => wrapper.findAll('button').find(button => button.text().includes('Añadir a biblioteca'))
  expect(confirm().attributes('disabled')).toBeDefined()
  expect(commit).not.toHaveBeenCalled()
  await wrapper.get('[aria-label="Episodio de copy.mkv"]').setValue('2')
  await flushPromises()
  expect(confirm().attributes('disabled')).toBeUndefined()
  await confirm().trigger('click'); await flushPromises()
  expect(commit).toHaveBeenCalledWith({ fingerprint: 'snapshot', selected_file_ids: ['1.mkv', 'copy.mkv'], matches: {
    '1.mkv': { episode: 1, season: null, ep_type: 'episode' }, 'copy.mkv': { episode: 2, season: null, ep_type: 'episode' },
  } }, { al_id: 42, title: 'Show' })
  expect(store.current).toBeNull()
  wrapper.unmount()
})

it('recalcula las asociaciones al cambiar de obra y descarta guardados anteriores', async () => {
  const pinia = createPinia(); setActivePinia(pinia)
  const store = useAnimeImportReviewStore()
  let finish
  api.post.mockResolvedValue({ files: [], fingerprint: 'old' })
  await store.open('/a', { id: 1 }, () => new Promise(resolve => { finish = resolve }))
  const pending = store.save({})
  await store.open('/b', { id: 2 }, vi.fn())
  finish(true); await pending
  expect(store.current.folder).toBe('/b')
  const wrapper = mount(AnimeImportReviewModal, { global: { plugins: [pinia], stubs: { Teleport: true } } })
  await wrapper.findAll('button').find(b => b.text() === 'Cambiar serie').trigger('click')
  api.get.mockResolvedValueOnce([{ id: 3, title: 'Otra' }])
  await wrapper.get('form input').setValue('O')
  expect(wrapper.get('form button').element.disabled).toBe(true)
  await wrapper.get('form input').setValue('Otra')
  await wrapper.get('form').trigger('submit'); await flushPromises()
  api.post.mockResolvedValueOnce({ files: [], fingerprint: 'new' })
  await wrapper.get('.import-review__result').trigger('click'); await flushPromises()
  expect(api.post).toHaveBeenLastCalledWith('/api/anime/scan/review', { folder: '/b', anilist_id: 3 })
  expect(store.report.fingerprint).toBe('new')
  wrapper.unmount()
})

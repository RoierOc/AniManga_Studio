// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import SubtitleManagerButton from './SubtitleManagerButton.vue'
import { useMangaStore } from '@/stores/manga'
import { useSubBatchStore } from '@/stores/subbatch'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn(), onStatus: vi.fn() }))
beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() }); setActivePinia(createPinia()) })
afterEach(() => vi.unstubAllGlobals())
it('muestra progreso global y abre el trabajo existente', async () => {
  const manga = useMangaStore(), store = useSubBatchStore()
  manga.subtitleBatches = { b: { batch_id: 'b', title: 'Show', status: 'running', done: 1, total: 2, current_progress: 50 } }
  const reopen = vi.spyOn(store, 'reopen').mockImplementation(() => {})
  const wrapper = mount(SubtitleManagerButton, { props: { title: 'Show' } })
  expect(wrapper.text()).toContain('75%')
  await wrapper.get('button').trigger('click')
  expect(reopen).toHaveBeenCalledWith('b', 'Show')
  wrapper.unmount()
})
it('sin trabajo abre el flujo de preparación del contexto actual', async () => {
  const wrapper = mount(SubtitleManagerButton, { props: { title: 'Other' } })
  await wrapper.get('button').trigger('click')
  expect(wrapper.emitted('open')).toHaveLength(1)
  wrapper.unmount()
})

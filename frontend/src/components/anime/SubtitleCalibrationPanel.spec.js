// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'
import Panel from './SubtitleCalibrationPanel.vue'
import { useSubtitleTimingStore } from '@/stores/subtitleTiming'
import { useAnimeStore } from '@/stores/anime'
import { api } from '@/lib/api'
vi.mock('@/lib/api', () => ({ api: { post: vi.fn(), get: vi.fn() } }))
vi.mock('@/lib/nativeBridge', () => ({ send: () => true, onMessage: vi.fn(), isNative: () => true }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))
const data = new Map()
vi.stubGlobal('localStorage', { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,String(v)), removeItem: k => data.delete(k) })
beforeEach(() => {
  setActivePinia(createPinia())
  useAnimeStore().nativePlayer = { anime: { id: 'test' }, ep: { num: 1 }, subTracks: [{ index: 0, external: false }], sid: 1, subSync: 0, pos: 12, paused: true }
  api.post.mockResolvedValue({ key: 'key', anchors: [], segments: [{ id: 'a', start: 10, end: 12, text: 'Una frase' }, { id: 'b', start: 110, end: 112, text: 'Otra frase' }] })
})
it('guía la selección y bloquea guardar hasta tener una referencia válida', async () => {
  const w = mount(Panel), store = useSubtitleTimingStore()
  await store.open(); await flushPromises()
  const save = () => w.findAll('button').find(b => b.text() === 'Guardar ajuste')
  expect(save().attributes('disabled')).toBeDefined()
  await w.find('.subcal__mark').trigger('click')
  expect(save().attributes('disabled')).toBeUndefined()
  expect(w.text()).toContain('Desfase +2.00 s')
  await w.find('.subcal__link').trigger('click')
  expect(save().attributes('disabled')).toBeDefined()
  await w.find('input').setValue('no existe')
  expect(w.text()).toContain('No hay frases que coincidan')
  await w.find('aside').trigger('keydown', { key: 'Escape' })
  expect(store.visible).toBe(false)
  w.unmount()
})

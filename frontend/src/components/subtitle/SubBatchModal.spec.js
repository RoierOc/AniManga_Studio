// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { useSubBatchStore } from '@/stores/subbatch'
import SubBatchModal from './SubBatchModal.vue'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn(), onStatus: vi.fn(), sseState: { value: 'up' }, retrySse: vi.fn() }))
it('distingue tres episodios listos y un error de validación de una revisión de versiones', () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  setActivePinia(createPinia())
  const s = useSubBatchStore()
  s.open = true; s.batchId = 'fixture'
  s.batch = { status: 'done', done: 4, total: 4, items: [2, 3, 4, 5].map(episode => ({
    episode, episode_key: String(episode), status: episode === 4 ? 'error' : 'done',
    message: episode === 4 ? 'No se pudo verificar la correspondencia' : '',
  })) }
  const w = mount(SubBatchModal, { global: { stubs: { Teleport: true, SubtitleReviewDialog: true } } })
  expect(w.text()).toContain('Finalizado con errores')
  expect(w.text()).toContain('3 listos')
  expect(w.text()).toContain('1 con error')
  expect(w.findAll('.sbb__chip').map(c => c.text())).toEqual(['Listo', 'Listo', 'Error', 'Listo'])
  w.unmount(); vi.unstubAllGlobals()
})

it('reconecta solo si cayó Actividad y refresca el reproductor al activar la revisión', async () => {
  const { sseState, retrySse } = await import('@/lib/sse')
  const { useAnimeStore } = await import('@/stores/anime')
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  setActivePinia(createPinia())
  const s = useSubBatchStore(), anime = useAnimeStore()
  anime.nativePlayer = { anime: { id: 1 }, ep: { num: 2 } }
  const refresh = vi.spyOn(anime, 'refreshNativeSubtitles').mockResolvedValue()
  const follow = vi.spyOn(s, 'refreshBatch').mockResolvedValue()
  s.open = true; s.batchId = 'b'; s.followError = 'Sin red'
  s.batch = { status: 'done', done: 1, total: 1, items: [{ episode: 2, status: 'done', review_id: 'rev', review_pending: true }] }
  const w = mount(SubBatchModal, { global: { stubs: { Teleport: true, SubtitleReviewDialog: true } } })
  const retry = w.findAll('button').find(b => b.text().includes('Reintentar'))
  await retry.trigger('click')
  expect(retrySse).not.toHaveBeenCalled()
  sseState.value = 'down'
  await retry.trigger('click')
  expect(retrySse).toHaveBeenCalledOnce()
  expect(follow).toHaveBeenCalledTimes(2)
  sseState.value = 'up'
  await w.get('.sbb__source').trigger('click')
  w.getComponent({ name: 'SubtitleReviewDialog' }).vm.$emit('activated', '0')
  expect(refresh).toHaveBeenCalledOnce()
  expect(s.batch.items[0].review_pending).toBe(false)
  w.unmount(); vi.unstubAllGlobals()
})

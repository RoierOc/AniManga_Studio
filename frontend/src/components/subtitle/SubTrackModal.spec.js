// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import SubTrackModal from '@/components/anime/SubTrackModal.vue'
import { useAnimeStore } from '@/stores/anime'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn(), onStatus: vi.fn() }))

it('Solo IA muestra las pistas y espera la elección explícita sin escoger la primera', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  setActivePinia(createPinia())
  const store = useAnimeStore(), onPick = vi.fn()
  store.subTrackModal = { anime: { title: 'Kuroko' }, ep: { num: 1 }, policy: 'solo_ia',
    tracks: [{ sub_index: 0, language: 'eng', title: 'Carteles' }, { sub_index: 3, language: 'eng', title: 'Diálogo' }],
    externalTracks: [], spanishTracks: [], missingKeys: [], onPick }
  const wrapper = mount(SubTrackModal, { global: { stubs: { Teleport: true } } })
  expect(wrapper.text()).toContain('Sin búsquedas web')
  expect(onPick).not.toHaveBeenCalled()
  const track = wrapper.findAll('button.trk').find(button => button.text().includes('Diálogo'))
  await track.trigger('click')
  expect(onPick).toHaveBeenCalledExactlyOnceWith({ kind: 'track', sub_index: 3, language: 'eng' })
  wrapper.unmount()
  vi.unstubAllGlobals()
})

it('separa las pistas informativas, la recarga y los fallos de proveedores', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  setActivePinia(createPinia())
  const store = useAnimeStore()
  const reload = vi.spyOn(store, 'reinjectSub').mockResolvedValue()
  const inject = vi.spyOn(store, 'directInject').mockResolvedValue()
  store.subTrackModal = { anime: { title: 'Serie' }, ep: { num: 2 }, tracks: [],
    externalTracks: [], spanishTracks: [{ title: 'Lista', source: 'subdl' }], managedSubtitle: true,
    embeddedSpanish: [{ title: 'Oficial', language: 'spa', sub_index: 1 }],
    missingKeys: ['SubDL'], sourcesReport: [{ source: 'subdivx', status: 'error' }] }
  const w = mount(SubTrackModal, { global: { stubs: { Teleport: true } } })
  expect(w.get('.trk--have').element.tagName).toBe('DIV')
  expect(w.text()).toContain('Subdivx no respondió')
  expect(w.text()).toContain('Fuentes sin API key: SubDL')
  await w.get('.trk--ready').trigger('click')
  expect(inject).toHaveBeenCalledOnce()
  await w.findAll('button').find(b => b.text().includes('Recargar')).trigger('click')
  expect(reload).toHaveBeenCalledOnce()
  store.subTrackModal.policy = 'solo_ia'
  await w.vm.$nextTick()
  expect(w.text()).toContain('No hay pistas incrustadas')
  w.unmount(); vi.unstubAllGlobals()
})

// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { previewCandidates, useEpisodePreviewWarmup, hoverPreviewActive } from './animeHover'
import { api } from './api'

afterEach(() => { hoverPreviewActive.value = false; vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('prepara solo Seguir viendo, prioriza sus anclas y luego los siguientes descargados', () => {
  const a = { id: 'a', episodes: [1, 2, 3, 4].map(num => ({ num, in_local: true })) }
  const b = { id: 'b', episodes: [{ num: 1 }, { num: 2, in_local: true }] }
  const outside = { id: 'outside', episodes: [{ num: 1, in_local: true }] }
  const result = previewCandidates([{ anime: a, ep: a.episodes[1] }, { anime: b, ep: b.episodes[1] }], [outside])
  expect(result.map(({ anime, ep }) => `${anime.id}:${ep.num}`)).toEqual(['a:2', 'b:2', 'a:3', 'a:4', 'a:1'])
})

it('excluye paquetes, episodios no descargados y torrents incompletos sin limitar a cuatro series', () => {
  const items = Array.from({ length: 6 }, (_, i) => {
    const anime = { id: String(i), episodes: [{ num: 1, in_local: true, file_index: 0 }, { num: 2 }, { num: 3, in_qbt: true, progress: 25 }, { num: 0, in_qbt: true, progress: 100 }] }
    return { anime, ep: anime.episodes[0] }
  })
  expect(previewCandidates(items).map(({ anime, ep }) => `${anime.id}:${ep.num}`)).toEqual(['0:1', '1:1', '2:1', '3:1', '4:1', '5:1'])
})

it('prepara en segundo plano sin hover y se pausa cuando el usuario previsualiza o sale', async () => {
  vi.useFakeTimers(); vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const seen = []
  vi.spyOn(api, 'post').mockImplementation(async (_path, body) => { seen.push(body.episode); return { status: 'ready', url: '/clip.mp4' } })
  const anime = { id: 'a', episodes: [{ num: 1, in_local: true }, { num: 2, in_local: true }] }
  const wrapper = mount({ setup() {
    useEpisodePreviewWarmup(() => [{ anime, ep: anime.episodes[0] }, { anime, ep: anime.episodes[1] }], () => true)
    return () => null
  } })
  hoverPreviewActive.value = true
  await vi.advanceTimersByTimeAsync(1500); await flushPromises()
  expect(seen).toEqual([])
  hoverPreviewActive.value = false
  await vi.advanceTimersByTimeAsync(1500); await flushPromises()
  expect(seen).toEqual([1])
  wrapper.unmount()
  await vi.advanceTimersByTimeAsync(5000)
  expect(seen).toEqual([1])
})

it('prepara el resto sin hover, descubre descargas nuevas y se pausa durante el reproductor', async () => {
  vi.useFakeTimers(); vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const seen = []
  vi.spyOn(api, 'post').mockImplementation(async (_, body) => { seen.push(body.episode); return { status: 'ready', url: '/clip.mp4' } })
  const anime = ref({ id: 'a', episodes: [{ num: 1, in_local: true }, { num: 2, in_local: true }] })
  const playing = ref(false)
  const wrapper = mount({ setup() {
    useEpisodePreviewWarmup(() => [{ anime: anime.value, ep: anime.value.episodes[0] }], () => !playing.value)
    return () => null
  } })
  await vi.advanceTimersByTimeAsync(3500)
  expect(seen).toEqual([1, 2])
  playing.value = true
  anime.value.episodes.push({ num: 3, in_local: true })
  await vi.advanceTimersByTimeAsync(5000)
  expect(seen).toEqual([1, 2])
  playing.value = false
  await vi.advanceTimersByTimeAsync(1500)
  expect(seen).toEqual([1, 2, 3])
  wrapper.unmount()
})

it('descarta la respuesta pendiente de una serie retirada de Seguir viendo', async () => {
  vi.useFakeTimers(); vi.stubGlobal('matchMedia', () => ({ matches: false }))
  let finish
  const seen = []
  vi.spyOn(api, 'post').mockImplementation((_, body) => {
    seen.push(body.episode)
    return new Promise(resolve => { finish = resolve })
  })
  const anime = { id: 'a', episodes: [{ num: 1, in_local: true }, { num: 2, in_local: true }] }
  const continuing = ref([{ anime, ep: anime.episodes[0] }])
  const wrapper = mount({ setup() {
    useEpisodePreviewWarmup(() => continuing.value, () => true)
    return () => null
  } })
  await vi.advanceTimersByTimeAsync(1500)
  continuing.value = []
  await flushPromises()
  finish({ status: 'ready', url: '/clip.mp4' })
  await vi.advanceTimersByTimeAsync(10000)
  expect(seen).toEqual([1])
  wrapper.unmount()
})

it('no reutiliza el estado completado de otra biblioteca con la misma referencia', async () => {
  vi.useFakeTimers(); vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const post = vi.spyOn(api, 'post').mockResolvedValue({ status: 'ready', url: '/clip.mp4' })
  const anime = { id: 'a', episodes: [{ num: 1, in_local: true }] }
  const hidden = ref(false)
  const wrapper = mount({ setup() {
    useEpisodePreviewWarmup(() => [{ anime, ep: anime.episodes[0] }], () => true, () => hidden.value)
    return () => null
  } })
  await vi.advanceTimersByTimeAsync(3500)
  expect(post).toHaveBeenCalledTimes(1)
  hidden.value = true
  await vi.advanceTimersByTimeAsync(1500)
  expect(post).toHaveBeenCalledTimes(2)
  wrapper.unmount()
})

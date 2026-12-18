// @vitest-environment happy-dom
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { api } from '@/lib/api'
import { useDiscoveryStore } from '@/stores/discovery'
import { useMangaStore } from '@/stores/manga'
import { useUiStore } from '@/stores/ui'
import EpisodeMatchTable from '@/components/anime/EpisodeMatchTable.vue'
import SubtitleTrackList from '@/components/anime/SubtitleTrackList.vue'
import MangaDestinationPicker from '@/components/manga/MangaDestinationPicker.vue'
import MangaRecRail from '@/components/manga/MangaRecRail.vue'
import WorkCard from '@/components/manga/WorkCard.vue'
import MediaCard from '@/components/media/MediaCard.vue'
import HistoryPanel from '@/components/manga/HistoryPanel.vue'
import TranslationResultPreview from '@/components/manga/TranslationResultPreview.vue'

enableAutoUnmount(afterEach)
beforeEach(() => { setActivePinia(createPinia()) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('solo permite asignar temporada y episodio a los vídeos seleccionados', async () => {
  const files = [1, 2].map(id => ({ id, name: id + '.mkv', episode: id, is_video: true }))
  const w = mount(EpisodeMatchTable, { props: { files, selected: [1] } })
  const fields = w.findAll('input[type=number]')
  expect(fields.map(f => f.element.disabled)).toEqual([false, false, true, true])
  await fields[0].setValue('3')
  await fields[1].setValue('7')
  expect(w.emitted('update:edits').map(([edit]) => [edit[1].season, edit[1].episode]))
    .toEqual([[3, 1], [null, 7]])
})

it('selecciona la segunda pista compacta y permite desactivar subtítulos', async () => {
  const w = mount(SubtitleTrackList, { props: { compact: true, tracks: [{ lang: 'en' }, { lang: 'es' }] } })
  const buttons = w.findAll('button')
  await buttons[2].trigger('click')
  await buttons[0].trigger('click')
  expect(w.emitted('select')).toEqual([[1], [-1]])
})

it('impide seleccionar un disco desconectado', async () => {
  const roots = [false, true].map(online => ({ online, id: String(online), manga: '/demo' }))
  const w = mount(MangaDestinationPicker, { props: { roots } })
  const [, offline, online] = w.findAll('input')
  expect(offline.element.disabled).toBe(true)
  offline.element.click()
  await online.setValue()
  expect(w.emitted('update:modelValue')).toEqual([['true']])
})

it('abre la recomendación elegida y permite alta rápida sin abrir ficha', async () => {
  const work = { title: 'Serie', al_id: 12, genres: [] }
  const rail = mount(MangaRecRail, { props: { items: [work] } })
  await rail.get('.rc').trigger('click')
  expect(rail.emitted('select')).toEqual([[work]])
  const add = vi.spyOn(useDiscoveryStore(), 'addToLibrary').mockResolvedValue(true)
  const card = mount(WorkCard, { props: { work } })
  await card.get('button').trigger('click')
  expect(add).toHaveBeenCalledWith(work)
  expect(card.emitted('select')).toBeUndefined()
})

it('reintenta la traducción guardada para la misma obra y capítulo', async () => {
  const get = vi.spyOn(api, 'get').mockRejectedValueOnce(new Error()).mockResolvedValue({ pairs: [] })
  const w = mount(TranslationResultPreview, { props: { title: 'Serie', chapter: '3' } })
  await flushPromises()
  await w.get('button').trigger('click')
  await flushPromises()
  expect(get.mock.calls.map(([url]) => url)).toEqual(Array(2).fill('/api/transplant/result_preview?title=Serie&chapter=3'))
  expect(w.text()).not.toContain('Reintentar')
})

it('cierra el panel al abrir el calendario global', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  useMangaStore().historyLoaded = true
  const goto = vi.spyOn(useUiStore(), 'goto').mockImplementation(() => {})
  const w = mount(HistoryPanel, { props: { open: true }, global: { stubs: { Teleport: true } } })
  await w.get('button.clear').trigger('click')
  expect(w.emitted('close')).toHaveLength(1)
  expect(goto).toHaveBeenCalledWith('historyCalendar')
})

it('bloquea reproducir mientras se prepara la obra', async () => {
  const w = mount(MediaCard, { props: { title: 'Serie', hoverActions: true, playBusy: true } })
  const play = w.get('.mcard__act--play')
  expect(play.element.disabled).toBe(true)
  play.element.click()
  expect(w.emitted('play')).toBeUndefined()
  await w.setProps({ playBusy: false })
  await play.trigger('click')
  expect(w.emitted('play')).toHaveLength(1)
  expect(w.emitted('open')).toBeUndefined()
})

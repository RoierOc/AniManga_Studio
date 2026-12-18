// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn().mockResolvedValue([]), post: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))
const storage = new Map()
vi.stubGlobal('localStorage', { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: key => storage.delete(key) })
import { useAnimeStore } from './anime'
import { useUiStore, plainState } from './ui'
it('atrás y adelante restauran ficha, torrent y similares sin añadir torrents ni duplicar navegación', async () => {
  setActivePinia(createPinia())
  const ui = useUiStore(), anime = useAnimeStore()
  ui._restoreScroll = vi.fn()
  ui.currentView = 'anime'; anime.sub = 'library'
  anime.library = [{ id: 'local', al_id: 1, title: 'Serie' }]
  anime.loadTags = vi.fn(); anime.loadRecs = vi.fn()
  ui.initNav()
  const rail = document.body.appendChild(document.createElement("div"))
  const writes = vi.spyOn(history, "replaceState")
  for (let x = 1; x <= 100; x++) {
    rail.scrollLeft = x
    rail.dispatchEvent(new Event("scroll"))
  }
  expect(writes).not.toHaveBeenCalled()
  ui._stampScroll()
  expect(writes).toHaveBeenCalledOnce()
  expect(Object.values(history.state.containers)[0].left).toBe(100)
  writes.mockRestore()
  rail.remove()
  anime.detailId = 'local'; ui.pushNav()
  const detail = plainState(history.state)
  anime.detailId = null; anime.sub = 'search'
  anime.torrentAnime = anime.library[0]; anime.targetEp = 4
  anime.torrents = [{ name: 'Release', seeders: 10 }]
  anime.flt.lang = 'esp'; ui.pushNav()
  const torrents = plainState(history.state)
  anime.closeTorrents(); anime.sub = 'explore'
  anime.exploreReference = { al_id: 1, title: 'Serie' }
  anime.exploreTags = ['Music']; anime.explore = [{ al_id: 2, title: 'Similar' }]
  ui.pushNav()
  const similar = plainState(history.state)
  const push = vi.spyOn(history, 'pushState')
  window.dispatchEvent(new PopStateEvent('popstate', { state: torrents }))
  expect(anime.torrentAnime.al_id).toBe(1)
  expect(anime.targetEp).toBe(4)
  expect(anime.flt.lang).toBe('esp')
  expect(anime.torrents[0].name).toBe('Release')
  window.dispatchEvent(new PopStateEvent('popstate', { state: detail }))
  expect(anime.detailId).toBe('local')
  expect(anime.torrentAnime).toBeNull()
  window.dispatchEvent(new PopStateEvent('popstate', { state: similar }))
  expect(anime.exploreTags).toEqual(['Music'])
  expect(anime.exploreReference.al_id).toBe(1)
  expect(push).not.toHaveBeenCalled()
  expect(anime.library).toHaveLength(1)
  push.mockRestore()
  // A burst of arriving metadata must keep the latest state without serializing per field.
  history.replaceState(plainState(ui.snapshot()), '')
  anime.torrents = Array.from({ length: 400 }, (_, index) => ({ name: `Release ${index}`, seeders: index }))
  await nextTick()
  const replace = vi.spyOn(history, 'replaceState')
  for (let index = 0; index < 120; index++) anime.torrents[index].seeders++
  expect(replace).not.toHaveBeenCalled()
  await nextTick()
  expect(replace).toHaveBeenCalledTimes(1)
  expect(history.state.animeNavigation.torrents[119].seeders).toBe(120)
  replace.mockRestore()
})

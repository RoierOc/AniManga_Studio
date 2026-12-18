import { expect, it } from 'vitest'
import { animeNavigationSnapshot, restoreAnimeNavigation } from './animeNavigation'
it('restaura contextos independientes sin reproducir acciones ni tocar biblioteca o trabajos', () => {
  const store = { torrentAnime: { al_id: 1 }, targetEp: 3, torrents: [{ name: 'Release' }], exploreReference: { al_id: 8 }, exploreGenres: ['Drama'], library: [{ id: 'local' }], nativePlayer: { playing: true }, addedHashes: ['added'] }
  const snapshot = structuredClone(animeNavigationSnapshot(store))
  store.torrentAnime = null; store.targetEp = null; store.exploreGenres = ['Comedy']
  restoreAnimeNavigation(store, snapshot)
  expect(store.targetEp).toBe(3)
  expect(store.torrents).toEqual([{ name: 'Release' }])
  expect(store.exploreGenres).toEqual(['Drama'])
  expect(snapshot).not.toHaveProperty('library')
  expect(snapshot).not.toHaveProperty('nativePlayer')
  expect(store.addedHashes).toEqual(['added'])
})

import { describe, expect, it } from 'vitest'
import { animeEpisodeWindow } from './animeEpisodeWindow.js'

describe('render progresivo de episodios', () => {
  it('empieza con 70 y permite avanzar hasta el final en bloques', () => {
    const episodes = Array.from({ length: 141 }, (_, i) => ({ num: i + 1 }))

    const first = animeEpisodeWindow(episodes)
    expect(first.episodes).toHaveLength(70)
    expect(first.hasMore).toBe(true)
    expect(first.nextCount).toBe(140)

    const second = animeEpisodeWindow(episodes, first.nextCount)
    expect(second.episodes).toHaveLength(140)
    expect(second.nextCount).toBe(141)

    const last = animeEpisodeWindow(episodes, second.nextCount)
    expect(last.episodes).toHaveLength(141)
    expect(last.hasMore).toBe(false)
  })

  it('no pagina listas de hasta 70 episodios', () => {
    const result = animeEpisodeWindow(Array.from({ length: 70 }, (_, i) => i))

    expect(result.episodes).toHaveLength(70)
    expect(result.hasMore).toBe(false)
  })
})

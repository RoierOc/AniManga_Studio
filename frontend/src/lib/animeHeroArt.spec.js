import { expect, it, vi } from 'vitest'
import { api } from './api'
import { heroImage } from './img'
import { improveHero, heroArtFor } from './animeHeroArt'

it('compara solo el fondo en pantalla y conserva el original y la elección manual', async () => {
  const a = { id: 5, banner: '/franja' }
  const img = { naturalWidth: 1900, naturalHeight: 400, getAttribute: () => heroImage(a.banner) }
  const cache = {}
  const get = vi.spyOn(api, 'get').mockResolvedValue({ banner: '/4k', logo: '/logo' })
  vi.stubGlobal('Image', class { naturalWidth = 3840; naturalHeight = 2160; async decode() {} })
  try {
    await Promise.all([improveHero(cache, a, img), improveHero(cache, a, img)])
    expect(heroArtFor(cache, a)).toEqual({ art: '/4k', logo: '/logo' })
    expect(heroArtFor(cache, { ...a, banner_locked: true }).art).toBe('/franja')
    await improveHero({}, { ...a, logo: 'L' }, { ...img, naturalWidth: 3840, naturalHeight: 2160 })
    expect(get).toHaveBeenCalledTimes(1)
  } finally { vi.unstubAllGlobals(); get.mockRestore() }
})

import { describe, expect, it } from 'vitest'
import { CINEMA_MODES, cinemaTier } from './cinemaUpscaling'

describe('perfiles de cine', () => {
  it('conserva perfiles existentes y añade RAVU sin modos Anime4K', () => {
    expect(CINEMA_MODES.map(mode => mode.id)).toEqual(['off', 'live_lite', 'live_ravu', 'live', 'live_rtx'])
    expect(CINEMA_MODES.map(mode => mode.label)).toEqual([
      'Original', 'Ligero · SSimSuperRes', 'RAVU · Antihalos', 'Detallado · FSRCNNX',
      'RTX VSR · NVIDIA',
    ])
  })
  it('recupera preferencias antiguas y nuevas; descarta valores de otro dominio', () => {
    for (const tier of ['off', 'live', 'live_lite', 'live_ravu', 'live_rtx']) expect(cinemaTier(tier)).toBe(tier)
    for (const tier of [null, '', 'ultra', 'max_h_triple_ul', 'unknown']) expect(cinemaTier(tier)).toBe('live')
  })
})

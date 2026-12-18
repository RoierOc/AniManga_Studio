import { it, expect } from 'vitest'
import { artworkPalette } from './prismaPalette'

it('separa el fondo oscuro, el acento y el segundo tono sin promediar las zonas neutras', () => {
  const art = [255, 106, 0, 255, 255, 106, 0, 255, 255, 0, 106, 255, 85, 85, 85, 255]
  expect(artworkPalette(art)).toMatchObject({ base: [34, 20, 9], accent: [248, 161, 99], other: [248, 99, 161] })
})

it('ignora transparencias, blancos y negros y mantiene una paleta neutra', () => {
  expect(artworkPalette([255,0,0,0, 255,255,255,255, 0,0,0,255])).toEqual(artworkPalette([]))
})

it('mantiene los tres acentos legibles en cada familia de color', () => {
  const light = rgb => rgb.reduce((sum, n, i) => sum + [.2126, .7152, .0722][i] *
    (n <= 10 ? n / 3294.6 : ((n / 255 + .055) / 1.055) ** 2.4), .05)
  for (const r of [0, 120, 255]) for (const g of [0, 120, 255]) for (const b of [0, 120, 255]) {
    const p = artworkPalette([r,g,b,255])
    expect(light(p.deep)).toBeLessThan(light(p.base))
    for (const c of [p.accent,p.contrast,p.light]) expect(light(c)/light(p.base)).toBeGreaterThan(4.5)
  }
})

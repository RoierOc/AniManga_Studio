import { expect, it } from 'vitest'
import { heroImage } from './img'
import { focusPosition } from './heroFrame'

it('conserva el original para el hero sin limitarlo a 900 px', () => {
  const url = 'https://image.tmdb.org/t/p/w1280/abc.jpg'
  expect(heroImage(url)).toBe('/api/img?u=' + encodeURIComponent(url.replace('w1280', 'original')))
  expect(heroImage('/prisma-media/banner.jpg')).toBe('/prisma-media/banner.jpg')
})

it('encuadra al sujeto dentro del margen real de recorte', () => {
  expect(focusPosition(.05, .68, 1.4)).toBe(0)
  expect(focusPosition(.95, .38, 2)).toBe(100)
  expect(focusPosition(.5, .38, 1)).toBe(50)
  expect(focusPosition(.5, .38, 2)).toBeCloseTo(62)
})

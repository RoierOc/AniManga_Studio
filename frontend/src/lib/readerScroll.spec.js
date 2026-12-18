import { expect, it } from 'vitest'
import { nearestReaderPage } from './readerScroll'
it('mantiene la página central con alturas distintas y desempata por la anterior', () => {
  const pages = [{ offsetTop: 0, offsetHeight: 100 }, { offsetTop: 100, offsetHeight: 500 }, { offsetTop: 600, offsetHeight: 200 }]
  for (const middle of [-10, 50, 200, 349, 350, 525, 699, 700, 999]) {
    let expected = 0
    pages.forEach((page, index) => {
      const distance = p => Math.abs(p.offsetTop + p.offsetHeight / 2 - middle)
      if (distance(page) < distance(pages[expected])) expected = index
    })
    expect(nearestReaderPage(pages, middle)).toBe(expected)
  }
  expect(nearestReaderPage([], 100)).toBe(0)
})
it('reduce las lecturas de geometría de un capítulo largo sin diferir el guardado de página', () => {
  let reads = 0
  const pages = Array.from({ length: 1000 }, (_, index) => ({ get offsetTop() { reads++; return index * 100 }, get offsetHeight() { reads++; return 100 } }))
  expect(nearestReaderPage(pages, 50050)).toBe(500)
  expect(reads).toBeLessThan(50)
})

it('conserva el primer índice en páginas sin altura todavía', () => {
  const pages = Array.from({ length: 10 }, () => ({ offsetTop: 0, offsetHeight: 0 }))
  expect(nearestReaderPage(pages, 300)).toBe(0)
})

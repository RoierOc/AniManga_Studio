import { expect, it } from 'vitest'
import { syncComparisonScroll } from './comparisonScroll'
it('vincula la posición relativa aunque las ediciones tengan dimensiones distintas', () => {
  const from = { scrollTop: 200, scrollHeight: 1000, clientHeight: 200, scrollLeft: 50, scrollWidth: 300, clientWidth: 100 }
  const to = { scrollTop: 0, scrollHeight: 2200, clientHeight: 200, scrollLeft: 0, scrollWidth: 500, clientWidth: 100 }
  syncComparisonScroll(from, to)
  expect(to.scrollTop).toBe(500); expect(to.scrollLeft).toBe(100)
  syncComparisonScroll({ ...from, scrollHeight: 200, scrollWidth: 100 }, to)
  expect(to.scrollTop).toBe(0); expect(to.scrollLeft).toBe(0)
})

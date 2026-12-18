// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { scrollContainerSelector, restoreContainerScroll } from './navigationScroll'
it('restaura el desplazamiento de paneles independientes', () => {
  document.body.innerHTML = '<main><section></section><section><div></div></section></main>'
  const panel = document.querySelector('div')
  const selector = scrollContainerSelector(panel)
  expect(document.querySelector(selector)).toBe(panel)
  expect(restoreContainerScroll({ [selector]: { top: 120, left: 40 } })).toBe(false)
  expect(panel.scrollTop).toBe(120)
  expect(panel.scrollLeft).toBe(40)
  expect(scrollContainerSelector(document.body)).toBeNull()
  document.body.innerHTML = ''
})

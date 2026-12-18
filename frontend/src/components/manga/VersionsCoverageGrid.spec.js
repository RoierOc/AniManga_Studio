// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Grid from './VersionsCoverageGrid.vue'

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ setTransform() {}, clearRect() {}, fillRect() {}, strokeRect() {} })
})
afterEach(() => vi.restoreAllMocks())
const sources = [
  { sourceId: 'en', mangaId: '1', sourceName: 'English', sourceLang: 'en', chapters: ['1', '2'], count: 2 },
  { sourceId: 'es', mangaId: '2', sourceName: 'Español', sourceLang: 'es', chapters: ['1', '3'], count: 2 },
]

it('filters rows without changing chapter columns or the source selected in the canvas', async () => {
  const wrapper = mount(Grid, { props: { sources, assigned: { '2': sources[0] } } })
  await wrapper.vm.$nextTick()
  const width = wrapper.find('canvas').element.style.width
  await wrapper.setProps({ language: 'es' })
  await wrapper.vm.$nextTick()
  expect(wrapper.findAll('.cvg__name').map(x => x.text())).toEqual(['Español'])
  expect(wrapper.find('canvas').element.style.width).toBe(width)
  await wrapper.find('canvas').trigger('mousedown', { clientX: 5, clientY: 5 })
  await wrapper.find('canvas').trigger('mouseup')
  expect(wrapper.emitted('select-source')[0][0].sourceId).toBe('es')
  expect(wrapper.props('assigned')['2'].sourceId).toBe('en')
  wrapper.unmount()
})

it('synchronizes the upper and lower horizontal scrollbars in both directions', async () => {
  const wrapper = mount(Grid, { props: { sources } })
  const top = wrapper.find('.cvg__topscroll')
  const bottom = wrapper.find('.cvg__scroll')
  top.element.scrollLeft = 120
  await top.trigger('scroll')
  expect(bottom.element.scrollLeft).toBe(120)
  bottom.element.scrollLeft = 240
  await bottom.trigger('scroll')
  expect(top.element.scrollLeft).toBe(240)
  wrapper.unmount()
})

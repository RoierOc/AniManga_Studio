// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import Comparison from './ImageComparison.vue'

it('waits for both images, supports the comparison range and resets when sources change', async () => {
  const wrapper = mount(Comparison, { props: { before: '/original', after: '/scaled' } })
  expect(wrapper.find('.comparison__canvas input').exists()).toBe(false)
  await wrapper.get('img[alt="Original"]').trigger('load')
  await wrapper.get('img[alt="Resultado escalado"]').trigger('load')
  await wrapper.get('.comparison__canvas input').setValue(80)
  expect(wrapper.get('.comparison__canvas input').attributes('aria-valuetext')).toBe('80% original')
  expect(wrapper.get('.comparison__canvas').attributes('style')).toContain('--split: 80%')
  await wrapper.setProps({ after: '/another' })
  expect(wrapper.find('.comparison__canvas input').exists()).toBe(false)
  expect(wrapper.get('.comparison__canvas').attributes('style')).toContain('--split: 50%')
  wrapper.unmount()
})

it('offers retry after a failed image instead of displaying a broken comparison', async () => {
  const wrapper = mount(Comparison, { props: { before: '/original', after: '/scaled' } })
  await wrapper.get('img[alt="Original"]').trigger('error')
  expect(wrapper.text()).toContain('No se pudo cargar la comparación')
  await wrapper.findAll('button').find(b => b.text() === 'Reintentar').trigger('click')
  expect(wrapper.find('img[alt="Original"]').exists()).toBe(true)
  expect(wrapper.find('.comparison__canvas input').exists()).toBe(false)
  wrapper.unmount()
})

it('supports translation labels without describing the result as upscaled', async () => {
  const w = mount(Comparison, { props: { before: '/a', after: '/b', afterLabel: 'Traducción' } })
  await w.get('img[alt="Original"]').trigger('load')
  await w.get('img[alt="Traducción"]').trigger('load')
  expect(w.get('.comparison__canvas input').attributes('aria-label')).toBe('Comparar Original y Traducción')
  expect(w.text()).not.toContain('Escalado')
  w.unmount()
})

it('aplica el mismo zoom a las dos capas y mantiene las etiquetas fuera del dibujo', async () => {
  const w = mount(Comparison, { props: { before: '/a', after: '/b' } })
  await w.get('img[alt="Original"]').trigger('load'); await w.get('img[alt="Resultado escalado"]').trigger('load')
  await w.get('input[aria-label="Zoom de la comparación"]').setValue('2')
  expect(w.get('.comparison__canvas').attributes('style')).toContain('width: 200%')
  expect(w.get('.comparison__canvas').findAll('img')).toHaveLength(2)
  expect(w.get('.comparison__labels').text()).toContain('Original')
  expect(w.get('.comparison__canvas').find('.comparison__labels').exists()).toBe(false)
  w.unmount()
})


it('ajusta el lienzo al aspecto de la página para no ampliar márgenes vacíos', async () => {
  let resized, frame
  vi.stubGlobal('requestAnimationFrame', fn => { frame = fn; return 1 })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal('ResizeObserver', class { constructor(fn) { resized = fn } observe() {} disconnect() {} })
  const w = mount(Comparison, { props: { before: '/portrait-a', after: '/portrait-b' } })
  w.get('.comparison__viewport').element.getBoundingClientRect = () => ({ width: 800, height: 600 })
  const after = w.get('img[alt="Resultado escalado"]')
  Object.defineProperties(after.element, { naturalWidth: { value: 600 }, naturalHeight: { value: 1200 } })
  await w.vm.$nextTick(); resized(); expect(typeof frame).toBe('function'); frame(); await after.trigger('load'); await w.get('img[alt="Original"]').trigger('load')
  await w.get('input[aria-label="Zoom de la comparación"]').setValue('2')
  expect(w.get('.comparison__canvas').attributes('style')).toContain('width: 600px')
  expect(w.get('.comparison__canvas').attributes('style')).toContain('height: 1200px')
  w.unmount(); vi.unstubAllGlobals()
})

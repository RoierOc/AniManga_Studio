// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import Picker from './UpscaleModelPicker.vue'

it('exposes draft selection and validity to profile actions even for the current model', () => {
  const wrapper = mount(Picker, { props: { models: { bw: 'Lines' }, modelValue: 'bw' },
    slots: { actions: '<template #actions="{ selected, valid }"><button :disabled="!valid">Guardar {{ selected }}</button></template>' } })
  expect(wrapper.text()).toContain('Guardar bw')
  expect(wrapper.find('.ump__apply').exists()).toBe(false)
  expect(wrapper.get('button:last-child').attributes('disabled')).toBeUndefined()
  wrapper.unmount()
})

it('groups models by page type and confirms a selection separately', async () => {
  const wrapper = mount(Picker, { props: { models: { bw: 'Lines', color: 'Illustration' }, colors: { color: true }, modelValue: 'bw' } })
  expect(wrapper.text()).toContain('Blanco y negro')
  expect(wrapper.text()).toContain('Color')
  await wrapper.get('[data-model="color"]').trigger('click')
  expect(wrapper.emitted('apply')).toBeUndefined()
  await wrapper.get('.ump__apply').trigger('click')
  expect(wrapper.emitted('apply')).toEqual([['color']])
  expect(wrapper.props('modelValue')).toBe('bw')
  wrapper.unmount()
})

it('does not allow activating missing models or switching during a model change', async () => {
  const wrapper = mount(Picker, { props: { models: { bw: 'Lines', missing: 'Not installed' }, modelValue: 'bw', available: { missing: false } } })
  expect(wrapper.get('[data-model="missing"]').attributes('disabled')).toBeDefined()
  expect(wrapper.get('.ump__apply').attributes('disabled')).toBeDefined()
  await wrapper.setProps({ busy: true })
  expect(wrapper.get('[data-model="bw"]').attributes('disabled')).toBeDefined()
  wrapper.unmount()
})

it('shows a retry action when loading the catalog fails instead of claiming it is empty', async () => {
  const wrapper = mount(Picker, { props: { error: 'Servidor no disponible' } })
  expect(wrapper.text()).toContain('Servidor no disponible')
  expect(wrapper.text()).not.toContain('Sin modelos registrados')
  await wrapper.get('button').trigger('click')
  expect(wrapper.emitted('retry')).toHaveLength(1)
  wrapper.unmount()
})

it('previews the draft selection without applying it and changes comparison view', async () => {
  const preview = { detail: { before: '/bw-before.webp', after: '/bw-after.webp' }, page: { before: '/page-before.webp', after: '/page-after.webp' } }
  const wrapper = mount(Picker, { props: { models: { bw: 'Lines', color: 'Illustration' }, modelValue: 'bw', previews: { bw: preview, color: { ...preview, detail: { before: '/color-before.webp', after: '/color-after.webp' } } } } })
  expect(wrapper.find('img[alt="Original"]').attributes('src')).toBe('/bw-before.webp')
  await wrapper.get('[data-model="color"]').trigger('click')
  expect(wrapper.find('img[alt="Original"]').attributes('src')).toBe('/color-before.webp')
  expect(wrapper.emitted('apply')).toBeUndefined()
  await wrapper.get('[data-view="page"]').trigger('click')
  expect(wrapper.find('img[alt="Original"]').attributes('src')).toBe('/page-before.webp')
  wrapper.unmount()
})

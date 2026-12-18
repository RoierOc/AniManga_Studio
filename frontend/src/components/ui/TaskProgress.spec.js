// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import TaskProgress from './TaskProgress.vue'
it('limita porcentajes y omite el porcentaje cuando el progreso es desconocido', async () => {
  const wrapper = mount(TaskProgress, { props: { value: 150, label: 'Escalado' } })
  expect(wrapper.attributes('aria-valuenow')).toBe('100')
  expect(wrapper.attributes('aria-label')).toBe('Escalado')
  await wrapper.setProps({ value: 42, state: 'paused' })
  expect(wrapper.attributes('aria-valuenow')).toBe('42')
  expect(wrapper.attributes('aria-valuetext')).toBe('En pausa')
  await wrapper.setProps({ indeterminate: true, state: 'error' })
  expect(wrapper.attributes('aria-valuenow')).toBeUndefined()
  expect(wrapper.attributes('aria-valuetext')).toBe('Error')
  expect(wrapper.classes()).toContain('task-progress--error')
  wrapper.unmount()
})

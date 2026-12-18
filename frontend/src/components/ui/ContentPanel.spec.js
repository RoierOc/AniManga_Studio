// @vitest-environment happy-dom
import { defineComponent, ref, h } from 'vue'
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import Panel from './ContentPanel.vue'
it('mantiene el mismo contenido al actualizar datos y cambia de panel sin espera de salida', async () => {
  const Child = defineComponent({ setup() { return { text: ref('original') } }, template: '<input v-model="text" />' })
  const w = mount(Panel, { props: { viewKey: 'episodes' }, slots: { default: () => h(Child) } })
  const input = w.get('input').element
  await w.get('input').setValue('editado')
  await w.setProps({ 'aria-busy': true })
  expect(w.get('input').element).toBe(input)
  expect(input.value).toBe('editado')
  await w.setProps({ viewKey: 'details' })
  expect(w.get('input').element).not.toBe(input)
  expect(w.find('input').exists()).toBe(true)
  w.unmount()
})

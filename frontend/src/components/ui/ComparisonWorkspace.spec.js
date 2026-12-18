// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { expect, it } from 'vitest'
import { useModal } from '@/lib/useModal'
import Workspace from './ComparisonWorkspace.vue'
it('amplía el mismo contenido, cierra con Escape y restaura el foco sin perder zoom', async () => {
  const w = mount(Workspace, { props: { class: 'custom-comparison', modelValue: 2, label: 'Comparación de prueba' }, slots: { default: '<img src="/test" />' }, attachTo: document.body })
  expect(w.get('section').classes()).toContain('custom-comparison')
  const img = w.get('img').element
  const button = w.get('button[aria-label="Ampliar comparación"]')
  button.element.focus(); await button.trigger('click'); await nextTick()
  const dialog = document.querySelector('[role="dialog"]')
  expect(dialog).not.toBeNull()
  expect(dialog.querySelector('img')).toBe(img)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await nextTick(); await nextTick()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(w.get('img').element).toBe(img)
  expect(document.activeElement).toBe(button.element)
  expect(w.get('input').element.value).toBe('2')
  w.unmount()
})


it('Escape cierra solo la comparación ampliada y conserva el bloqueo del diálogo padre', async () => {
  const closed = ref(false)
  const Parent = defineComponent({ components: { Workspace }, setup() { const root = ref(null); useModal(() => !closed.value, () => { closed.value = true }, root); return { root } }, template: '<div ref="root"><Workspace><p>Imagen de prueba</p></Workspace></div>' })
  const w = mount(Parent, { attachTo: document.body })
  await nextTick()
  await w.get('button[aria-label="Ampliar comparación"]').trigger('click'); await nextTick()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await nextTick()
  expect(closed.value).toBe(false)
  expect(document.documentElement.style.overflow).toBe('hidden')
  w.unmount()
  expect(document.documentElement.style.overflow).toBe('')
})

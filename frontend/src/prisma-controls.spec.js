// @vitest-environment happy-dom
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { h, nextTick } from 'vue'
import { useUiStore } from '@/stores/ui'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import ShortcutsModal from '@/components/ui/ShortcutsModal.vue'
import ContentToolbar from '@/components/ui/ContentToolbar.vue'
import DensityToggle from '@/components/ui/DensityToggle.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  setActivePinia(createPinia())
})
afterEach(() => vi.unstubAllGlobals())
const modal = { global: { stubs: { Teleport: true } } }

it('aplica la densidad a la rejilla y actualiza el botón activo', async () => {
  const w = mount(DensityToggle)
  const scale = () => document.documentElement.style.getPropertyValue('--dens')
  const buttons = w.findAll('button')
  await buttons[0].trigger('click')
  const initial = scale()
  await buttons.at(-1).trigger('click')
  expect(scale()).not.toBe(initial)
  expect(buttons.at(-1).attributes('aria-pressed')).toBe('true')
})

it('cambia filtro y orden y recupera el listado al limpiar la búsqueda', async () => {
  const w = mount({
    components: { ContentToolbar },
    data: () => ({ filter: '', sort: '', search: '', items: ['Azul', 'Rojo'] }),
    template: `<ContentToolbar v-model:filter="filter" v-model:sort="sort" v-model:search="search"
      :filters="[{id:'all',label:'Todos'}]" :sorts="[{id:'name',label:'Título'}]" />
      <span v-for="title in items.filter(t => t.includes(search))" :key="title" class="row">{{ title }}</span>`,
  })
  await w.get('.pill').trigger('click')
  await w.get('.sort').trigger('click')
  expect([w.vm.filter, w.vm.sort]).toEqual(['all', 'name'])
  await w.get('input').setValue('Ro')
  expect(w.findAll('.row').map(r => r.text())).toEqual(['Rojo'])
  await w.get('input').setValue('')
  expect(w.findAll('.row')).toHaveLength(2)
})

it('cierra los atajos', async () => {
  const ui = useUiStore()
  ui.showShortcuts = true
  const w = mount(ShortcutsModal, modal)
  await w.get('.sc__x').trigger('click')
  expect(ui.showShortcuts).toBe(false)
})

it.each([false, true])('confirmación %s resuelve una sola vez', async ok => {
  const ui = useUiStore()
  const action = vi.fn()
  const w = mount(ConfirmDialog, modal)
  const result = ui.confirm().then(approved => {
    if (approved) action()
    return approved
  })
  await nextTick()
  const button = w.findAll('.cdlg__btn')[Number(ok)].element
  button.click()
  button.click()
  expect(await result).toBe(ok)
  expect(action).toHaveBeenCalledTimes(Number(ok))
  expect(ui.confirmDlg).toBeNull()
})

it('permite reintentar un fallo y ejecutar la acción del estado vacío', async () => {
  const w = mount(ErrorState, { props: { title: 'Error' } })
  await w.get('button').trigger('click')
  expect(w.emitted('retry')).toHaveLength(1)
  const start = vi.fn()
  const empty = mount(EmptyState, { props: { title: 'Vacío' }, slots: { action: () => h('button', { onClick: start }, 'Explorar') } })
  await empty.get('button').trigger('click')
  expect(start).toHaveBeenCalledOnce()
})

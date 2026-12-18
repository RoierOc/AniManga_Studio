// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import VolumeExportSelector from './VolumeExportSelector.vue'

vi.mock('@/lib/api', () => ({ api: { post: vi.fn() } }))
const wrappers = []
afterEach(() => { wrappers.splice(0).forEach(w => w.unmount()); vi.resetAllMocks() })
const plan = Array.from({ length: 8 }, (_, i) => ({ volume: String(i + 1), known: true, complete: true, chapters: [String(i + 1)], missing: [], range: String(i + 1) }))
function open(rows = plan) {
  const w = mount(VolumeExportSelector, { props: { plan: rows, titleId: 'obra' } })
  wrappers.push(w)
  return w
}
function button(w, text) { return w.findAll('button').find(b => b.text().includes(text)) }

describe('selección de tomos para exportar', () => {
  it('identifica procedencia y cobertura parcial sin mostrar un falso faltan cero', async () => {
    const w = open([{ ...plan[0], complete: false, coveragePartial: true, sourceLabel: 'MangaUpdates' }])
    expect(w.find('.vol-export__row input').element.checked).toBe(false)
    expect(w.text()).toContain('MangaUpdates')
    expect(w.text()).toContain('Cobertura parcial')
    expect(w.text()).not.toContain('Faltan 0')
    await w.find('.vol-export__row input').setValue(true)
    expect(w.find('[role="status"]').text()).toContain('No se conoce el contenido completo')
  })

  it('selecciona del 2 al 7 inclusive y permite quitar un tomo individual', async () => {
    const w = open()
    const selects = w.findAllComponents({ name: 'Select' })
    selects[0].vm.$emit('update:modelValue', '2')
    selects[1].vm.$emit('update:modelValue', '7')
    await w.vm.$nextTick()
    await button(w, 'Seleccionar rango').trigger('click')
    expect(button(w, 'Exportar 6').exists()).toBe(true)
    await w.findAll('.vol-export__row input')[3].setValue(false)
    await button(w, 'Exportar 5').trigger('click')
    expect(w.emitted('export')[0][0]).toEqual({ volumes: ['2', '3', '5', '6', '7'], excludePages: [], coverPerVolume: true })
  })

  it('selecciona solo completos inicialmente y bloquea rangos desconocidos o vacíos', async () => {
    const w = open([plan[0], { ...plan[1], complete: false, missing: ['3'] }, { ...plan[2], known: false, complete: false, chapters: [] }, { ...plan[3], complete: false, chapters: [] }])
    const inputs = w.findAll('.vol-export__row input')
    expect(inputs.map(i => i.element.checked)).toEqual([true, false, false, false])
    expect(inputs.map(i => i.element.disabled)).toEqual([false, false, true, true])
    await inputs[1].setValue(true)
    expect(w.find('[role="status"]').text()).toContain('incompletos')
  })

  it('revisa y excluye páginas a color del lote, sin modificar la portada', async () => {
    api.post.mockResolvedValue([{ filename: 'color.jpg', url: '/imagen.jpg', label: 'Cap. 1' }])
    const w = open()
    await button(w, 'Revisar páginas').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/export/color_pages', { title: 'obra', chapters: ['1', '2', '3', '4', '5', '6', '7', '8'] })
    await w.find('.vol-export__pages button').trigger('click')
    await button(w, 'Exportar 8').trigger('click')
    expect(w.emitted('export')[0][0]).toMatchObject({ excludePages: ['color.jpg'], coverPerVolume: true })
    await w.findAll('.vol-export__row input')[0].setValue(false)
    expect(w.find('.vol-export__pages').exists()).toBe(false)
  })

  it('un fallo de detección no se presenta como ausencia de páginas', async () => {
    api.post.mockRejectedValue(new Error('sin red'))
    const w = open()
    await button(w, 'Revisar páginas').trigger('click')
    await flushPromises()
    expect(w.find('[role="alert"]').text()).toContain('Reintenta')
    expect(w.text()).not.toContain('No se detectaron')
  })

  it('descarta una detección tardía si cambia la selección', async () => {
    let finish
    api.post.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const w = open()
    await button(w, 'Revisar páginas').trigger('click')
    await w.findAll('.vol-export__row input')[0].setValue(false)
    finish([{ filename: 'anterior.jpg', url: '/anterior.jpg', label: 'Anterior' }])
    await flushPromises()
    expect(w.find('.vol-export__pages').exists()).toBe(false)
  })
})

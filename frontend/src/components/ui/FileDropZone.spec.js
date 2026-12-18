// @vitest-environment happy-dom
import { mount, enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import FileDropZone from './FileDropZone.vue'
import { useMangaStore } from '@/stores/manga'
import { useUiStore } from '@/stores/ui'
import { useWorkshopStore } from '@/stores/workshop'

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  setActivePinia(createPinia())
  mount(FileDropZone)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

async function drop(...names) {
  const files = names.map(name => new File(['test'], name))
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.assign(event, { dataTransfer: { types: ['Files'], files } })
  document.body.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  await flushPromises()
  return files
}

it('avisa de formatos incompatibles sin abrir el archivo ni navegar', async () => {
  const ui = useUiStore()
  const toast = vi.spyOn(ui, 'toast').mockImplementation(() => {})
  const navigate = vi.spyOn(ui, 'goto')
  const analyze = vi.spyOn(useWorkshopStore(), 'analyzeFiles').mockResolvedValue()
  await drop('notas.txt')
  expect(toast).toHaveBeenCalledWith(expect.stringContaining('.cbz'), 'warn')
  expect(navigate).not.toHaveBeenCalled()
  expect(analyze).not.toHaveBeenCalled()
})

it('entrega los archivos compatibles una sola vez a la ficha abierta', async () => {
  useMangaStore().current = { id: 1, name: 'Serie' }
  const analyze = vi.spyOn(useWorkshopStore(), 'analyzeFiles').mockResolvedValue()
  const receive = vi.fn()
  window.addEventListener('manga-import-files', receive)
  try {
    const [first, second] = await drop('1.CBZ', '2.cbr', 'notas.txt')
    expect(receive).toHaveBeenCalledOnce()
    expect(receive.mock.calls[0][0].detail).toEqual([first, second])
    expect(analyze).not.toHaveBeenCalled()
  } finally { window.removeEventListener('manga-import-files', receive) }
})

it('abre Taller y analiza el lote una sola vez, respetando trabajos pendientes', async () => {
  const ui = useUiStore()
  const workshop = useWorkshopStore()
  const analyze = vi.spyOn(workshop, 'analyzeFiles').mockResolvedValue()
  vi.spyOn(ui, 'toast').mockImplementation(() => {})
  const files = await drop('1.zip', '2.rar')
  expect(ui.currentView).toBe('workshop')
  expect(analyze).toHaveBeenCalledWith(files)
  workshop.analyzing = true
  await drop('3.cbz')
  expect(analyze).toHaveBeenCalledOnce()
})

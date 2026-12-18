// @vitest-environment happy-dom
import { createPinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import { useMangaStore } from '@/stores/manga'
import { api } from '@/lib/api'
import MangaModal from './MangaModal.vue'

vi.mock('@/lib/api', async importOriginal => ({
  ...await importOriginal(),
  api: { get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({}) },
}))

it('restores the export draft only for its manga and clears its selection after queuing', async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
  const pinia = createPinia(), manga = useMangaStore(pinia)
  vi.spyOn(manga, 'loadModels').mockResolvedValue()
  vi.spyOn(manga, 'loadHealth').mockResolvedValue()
  vi.spyOn(manga, 'loadColorStatus').mockResolvedValue()
  vi.spyOn(manga, 'loadDestinations').mockResolvedValue()
  vi.spyOn(manga, 'loadExportPreview').mockResolvedValue()
  const exportTomo = vi.spyOn(manga, 'exportTomo').mockResolvedValue('queued')
  const wrapper = mount(MangaModal, { global: { plugins: [pinia], stubs: { teleport: true } } })
  expect(api.get).not.toHaveBeenCalledWith('/api/roots')
  const open = async name => {
    manga.current = { id: name, name }
    manga.chapters = [{ chapter: '1', pages: 12 }]
    await nextTick()
    await wrapper.findAll('.mtab').find(button => button.text() === 'Exportar Tomo').trigger('click')
  }

  await open('Primer manga')
  expect(api.get).toHaveBeenCalledWith('/api/roots')
  await wrapper.get('.tomo input[type="text"]').setValue('Mi tomo')
  await wrapper.get('.tomo input[type="range"]').setValue('97')
  await wrapper.get('.tomo .pick').trigger('click')
  manga.current = null
  await nextTick()
  await open('Otro manga')
  expect(wrapper.get('.tomo input[type="text"]').element.value).toBe('Otro manga')
  expect(wrapper.find('.pick.is-sel').exists()).toBe(false)
  await open('Primer manga')
  expect(wrapper.get('.tomo input[type="text"]').element.value).toBe('Mi tomo')
  expect(wrapper.get('.tomo input[type="range"]').element.value).toBe('97')
  await wrapper.get('.tomo .exportbtn').trigger('click')
  await flushPromises()
  expect(exportTomo).toHaveBeenCalledWith(expect.objectContaining({ chapters: ['1'], quality: 97, volumeName: 'Mi tomo' }))
  expect(wrapper.find('.pick.is-sel').exists()).toBe(false)
  wrapper.unmount()
})

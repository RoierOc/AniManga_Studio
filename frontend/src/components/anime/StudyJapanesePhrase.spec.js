// @vitest-environment happy-dom
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { Storage } from 'happy-dom'
vi.mock('@/lib/api', () => ({ api: { post: vi.fn(), get: vi.fn() } }))
vi.mock('@/lib/nativeBridge', () => ({ send: vi.fn(() => true), onMessage: vi.fn(() => () => {}) }))
import { api } from '@/lib/api'
import { useLanguageStudyStore } from '@/stores/languageStudy'
import { useStudyDictionaryStore } from '@/stores/studyDictionary'
import StudyReadingSubtitles from './StudyReadingSubtitles.vue'

let wrapper
const tokens = [{ text: '食べ', lemma: '食べる', normalized: '食べる', reading: 'たべ', dictionary_reading: 'たべる', known: true }, { text: 'ました。', lemma: '', reading: '', known: false }]
beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage()); setActivePinia(createPinia()); vi.clearAllMocks()
  const study = useLanguageStudyStore()
  study.active = true; study.ready = true; study.language = 'ja'; study.primaryId = 'ja'; study.position = 2
  study.segments = [{ id: 'jp', start: 1, end: 3, text: '食べました。' }]
  api.get.mockResolvedValue({ ready: true, version: 'v1' })
  api.post.mockImplementation(async path => path.endsWith('analyze') ? { tokens, version: 'v1' } : { token: tokens[0], entries: [{ headword: '食べる', reading: 'たべる', senses: [{ language: 'en', glosses: ['to eat'] }] }] })
})
afterEach(() => { wrapper?.unmount(); useLanguageStudyStore().close(); vi.unstubAllGlobals() })

it('consulta palabras sin botones anidados y conserva la consulta española de frase', async () => {
  wrapper = mount(StudyReadingSubtitles, { attachTo: document.body }); await flushPromises()
  expect(wrapper.find('button button').exists()).toBe(false)
  await wrapper.get('[aria-label="Consultar 食べ"]').trigger('click'); await flushPromises()
  const dictionary = useStudyDictionaryStore()
  expect(dictionary.entries[0].headword).toBe('食べる')
  expect(document.querySelector('[aria-label="Significado de la palabra"]')?.textContent).toContain('to eat')
  expect(wrapper.find('[aria-label="Traducción en español"]').exists()).toBe(false)
  await wrapper.get('[aria-label="Consultar 食べ"]').trigger('click')
  expect(dictionary.selected).toBeNull()
  await wrapper.get('[aria-label="Consultar frase en español"]').trigger('click')
  expect(wrapper.find('[aria-label="Traducción en español"]').exists()).toBe(true)
})

it('mantiene el subtítulo completo cuando falla el análisis', async () => {
  api.post.mockRejectedValue(new Error('Fallo de análisis'))
  wrapper = mount(StudyReadingSubtitles); await flushPromises()
  expect(wrapper.get('[data-segment="jp"]').text()).toBe('食べました。')
  expect(useLanguageStudyStore().active).toBe(true)
})

it('Escape cierra el significado sin abrir ayuda española ni reanudar', async () => {
  wrapper = mount(StudyReadingSubtitles, { attachTo: document.body }); await flushPromises()
  await wrapper.get('[aria-label="Consultar 食べ"]').trigger('click'); await flushPromises()
  const dialog = document.querySelector('[aria-label="Significado de la palabra"]')
  dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await flushPromises()
  expect(useStudyDictionaryStore().selected).toBeNull()
  expect(wrapper.find('[aria-label="Traducción en español"]').exists()).toBe(false)
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Consultar 食べ')
})

it('cambia directamente del significado a la frase española con un solo clic', async () => {
  wrapper = mount(StudyReadingSubtitles, { attachTo: document.body }); await flushPromises()
  await wrapper.get('[aria-label="Consultar 食べ"]').trigger('click'); await flushPromises()
  await wrapper.get('[aria-label="Consultar frase en español"]').trigger('click')
  expect(useStudyDictionaryStore().selected).toBeNull()
  expect(wrapper.find('[aria-label="Traducción en español"]').exists()).toBe(true)
})

it('muestra español con su atribución y marca el respaldo inglés correctamente', async () => {
  api.post.mockImplementation(async path => path.endsWith('analyze') ? { tokens, version: 'v1' } : { token: tokens[0], entries: [{ headword: '食べる', reading: 'たべる', senses: [{ language: 'es', glosses: ['comer'] }] }] })
  wrapper = mount(StudyReadingSubtitles, { attachTo: document.body }); await flushPromises()
  await wrapper.get('[aria-label="Consultar 食べ"]').trigger('click'); await flushPromises()
  let dialog = document.querySelector('[aria-label="Significado de la palabra"]')
  expect(dialog.querySelector('li[lang="es"]')?.textContent).toBe('comer')
  expect(dialog.textContent).toContain('Definiciones en español')
  expect(dialog.textContent).toContain('HISPADIC')
  useStudyDictionaryStore().entries = [{ headword: '食べる', reading: 'たべる', senses: [{ language: 'en', glosses: ['to eat'] }] }]
  await flushPromises()
  dialog = document.querySelector('[aria-label="Significado de la palabra"]')
  expect(dialog.querySelector('li[lang="en"]')?.textContent).toBe('to eat')
  expect(dialog.textContent).toContain('Definiciones en inglés')
})

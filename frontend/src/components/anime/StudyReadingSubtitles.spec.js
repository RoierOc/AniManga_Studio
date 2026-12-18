// @vitest-environment happy-dom
// @vitest-environment-options {"url":"http://localhost"}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { Storage } from 'happy-dom'
vi.mock('@/lib/nativeBridge', () => ({ send: vi.fn(() => true), onMessage: vi.fn(() => () => {}) }))
vi.mock('@/lib/api', () => ({ api: { post: vi.fn() } }))
import { api } from '@/lib/api'
import { useLanguageStudyStore } from '@/stores/languageStudy'
import { useAnimeStore } from '@/stores/anime'
import StudySupportSubtitles from './StudySupportSubtitles.vue'
import StudyReadingSubtitles from './StudyReadingSubtitles.vue'

let store, wrapper
const phrase = { id: 'en-1', start: 10, end: 14, text: 'First line\nSecond line' }
function render() {
  wrapper = mount(StudyReadingSubtitles, { attachTo: document.body })
  return wrapper
}
async function inspect() {
  render()
  await wrapper.get('[data-segment="en-1"]').trigger('click')
  await nextTick()
}
beforeEach(() => {
  // Supply real DOM storage: this runner exposes localStorage as undefined.
  vi.stubGlobal('localStorage', new Storage())
  localStorage.clear()
  setActivePinia(createPinia())
  useAnimeStore().nativePlayer = { paused: false, pos: 11 }
  store = useLanguageStudyStore()
  store.active = true; store.ready = true; store.primaryId = 'en'; store.language = 'en'; store.supportVisible = false
  store.segments = [phrase]; store.position = 11; store.paused = false
  store.secondaryId = 'es'
  store.tracks = [{ id: 'es', text_supported: true, language: 'spa' }]
  store.secondarySegments = [
    { id: 'es-1', start: 9, end: 11, text: 'Primera ayuda' },
    { id: 'es-2', start: 12, end: 15, text: 'Segunda\nayuda' },
    { id: 'es-3', start: 20, end: 22, text: 'Fuera del intervalo' },
  ]
  vi.mocked(api.post).mockReset()
})
afterEach(() => { wrapper?.unmount(); wrapper = undefined; store.close(); vi.clearAllMocks(); vi.unstubAllGlobals() })

describe('lectura sobre vídeo durante el estudio', () => {
  it('actualiza la fuente cuando cambia el estilo global de subtítulos', async () => {
    render()
    const anime = useAnimeStore()
    anime.nativeSubStyle = { font: 'Arial', size: '30', bold: '0', outline: '2', shadow: '0' }
    await nextTick()
    expect(wrapper.get('[data-segment="en-1"]').element.style.fontFamily).toContain('Arial')
    expect(wrapper.get('[data-segment="en-1"]').element.style.fontWeight).toBe('400')
  })
  it('requiere el contrato real de inspección, sin sustituir el store', () => {
    expect(store.currentReadingSegments).toEqual([phrase])
    expect(store.inspectedSupportSegments).toEqual([])
    expect(store.inspectedSegment).toBeNull()
    expect(typeof store.panelOpen).toBe('boolean')
    expect(typeof store.inspectPhrase).toBe('function')
    expect(typeof store.dismissInspection).toBe('function')
  })
  it('desaparece fuera del modo estudio', () => {
    store.active = false; render()
    expect(wrapper.find('.study-reading').exists()).toBe(false)
  })
  it('no deja un contenedor vacío entre frases', () => {
    store.position = 30; render()
    expect(wrapper.find('.study-reading').exists()).toBe(false)
  })
  it('muestra frases simultáneas multilínea con texto seguro e idioma JA', () => {
    store.language = 'ja'
    store.segments.push({ id: 'ja-2', start: 10, end: 12, text: '<img src=x onerror=alert(1)>' })
    render()
    expect(wrapper.get('[data-segment="en-1"]').text()).toBe(phrase.text)
    expect(wrapper.get('[data-segment="ja-2"]').text()).toContain('<img')
    expect(wrapper.get('.study-reading__phrases').attributes('lang')).toBe('ja')
    expect(wrapper.find('img').exists()).toBe(false)
  })
  it('oculta lectura mientras se extrae la pista principal', () => {
    store.segmentsLoading = true; render()
    expect(wrapper.find('[data-segment]').exists()).toBe(false)
  })
  it('oculta lectura si la extracción principal falla', () => {
    store.error = 'Extracción incompleta'; render()
    expect(wrapper.find('[data-segment]').exists()).toBe(false)
  })
  it('presenta la consulta sin botón de cierre ni cabecera', async () => {
    store.inspectPhrase('en-1'); render(); await nextTick(); await nextTick()
    expect(wrapper.find('[aria-label="Cerrar ayuda"]').exists()).toBe(false)
  })
  it('interpela el texto español sin interpretar etiquetas', async () => {
    store.secondarySegments = [{ id: 'es-safe', start: 10, end: 14, text: '<script>alert(1)</script>\nAyuda' }]
    await inspect()
    expect(wrapper.get('[role="dialog"]').text()).toContain('<script>alert(1)</script>\nAyuda')
    expect(wrapper.find('script').exists()).toBe(false)
  })
  it('reutiliza la ayuda pequeña según la visibilidad del store', async () => {
    store.supportVisible = true; store.position = 10; render()
    expect(wrapper.getComponent(StudySupportSubtitles).props('segments')).toEqual([store.secondarySegments[0]])
    expect(wrapper.get('.study-support').element.style.position).toBe('static')
    store.supportVisible = false; await nextTick()
    expect(wrapper.find('.study-support').exists()).toBe(false)
  })
  it('pausa e inspecciona el intervalo completo incluso con ayuda pequeña oculta', async () => {
    await inspect()
    expect(useAnimeStore().nativePlayer.paused).toBe(true)
    const dialog = wrapper.get('[role="dialog"]')
    expect(dialog.attributes('aria-modal')).not.toBe('true')
    expect(dialog.text()).toContain('Primera ayuda')
    expect(dialog.text()).toContain('Segunda\nayuda')
    expect(dialog.text()).not.toContain('Fuera del intervalo')
    expect(dialog.text()).not.toContain('Ayuda en español')
    expect(dialog.text()).not.toContain(phrase.text)
  })
  it('mantiene la frase congelada y un segundo clic oculta la ayuda sin reanudar', async () => {
    await inspect()
    store.position = 30; await nextTick()
    expect(wrapper.get('[data-segment="en-1"]').text()).toBe(phrase.text)
    await wrapper.get('[data-segment="en-1"]').trigger('click')
    expect(store.inspectedSegment).toBeNull()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(useAnimeStore().nativePlayer.paused).toBe(true)
  })
  it('usa los solapamientos calculados por el store con ambos desfases', async () => {
    store.primaryDelay = 2; store.secondaryDelay = -2; store.position = 13
    await inspect()
    const dialog = wrapper.get('[role="dialog"]')
    expect(dialog.text()).not.toContain('Primera ayuda')
    expect(dialog.text()).toContain('Segunda\nayuda')
  })
  it('informa ausencia de pista española sin inventar una traducción', async () => {
    store.secondaryId = ''; await inspect()
    expect(wrapper.get('[role="dialog"]').text()).toContain('No hay una pista de ayuda en español configurada')
    expect(wrapper.find('[aria-label="Cargando"]').exists()).toBe(false)
  })
  it('informa ausencia de correspondencia temporal', async () => {
    store.secondarySegments = []; await inspect()
    expect(wrapper.get('[role="dialog"]').text()).toContain('No hay subtítulos en español que coincidan con este intervalo')
  })
  it('distingue carga de falta de correspondencia', async () => {
    store.supportLoading = true; await inspect()
    expect(wrapper.get('[role="dialog"]').attributes('aria-busy')).toBe('true')
    expect(wrapper.find('[aria-label="Cargando"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('que coincidan')
  })
  it('muestra el fallo real y reintenta usando la API del store', async () => {
    store.supportError = 'Archivo ocupado'; await inspect()
    expect(wrapper.get('[role="dialog"]').text()).toContain('Archivo ocupado')
    expect(wrapper.text()).not.toContain('que coincidan')
    vi.mocked(api.post).mockResolvedValue({ track_id: 'es', truncated: false, segments: [store.secondarySegments[1]] })
    await wrapper.findAll('button').find(b => b.text().includes('Reintentar')).trigger('click')
    await flushPromises()
    expect(store.supportError).toBe('')
    expect(wrapper.get('[role="dialog"]').text()).toContain('Segunda\nayuda')
  })
  it('aísla click, doble click, rueda y teclado del reproductor; Escape cierra sólo la ayuda', async () => {
    await inspect()
    const bubbled = []
    const types = ['click', 'dblclick', 'wheel', 'keydown']
    const parent = wrapper.element.parentElement
    const listener = event => bubbled.push(event.type)
    types.forEach(type => parent.addEventListener(type, listener))
    try {
      for (const type of types) await wrapper.get('[role="dialog"]').trigger(type, { key: 'ArrowRight' })
      expect(bubbled).toEqual([])
      await wrapper.get('[data-segment="en-1"]').trigger('keydown', { key: 'Escape' })
      expect(store.inspectedSegment).toBeNull()
      expect(store.active).toBe(true)
      expect(bubbled).toEqual([])
    } finally { types.forEach(type => parent.removeEventListener(type, listener)) }
  })
})

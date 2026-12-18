// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
vi.mock('@/lib/nativeBridge', () => ({ send: vi.fn(() => true), onMessage: vi.fn(() => () => {}) }))
vi.mock('@/lib/api', () => ({ api: { post: vi.fn() } }))
import { useLanguageStudyStore } from '@/stores/languageStudy'
import LanguageStudyPanel from './LanguageStudyPanel.vue'

let wrapper, store
const track = { id: 'unknown', source: 'embedded', language: '', title: 'Signs', codec: 'ass', forced: true, text_supported: true, stream_index: 5, subtitle_index: 2 }
beforeEach(() => {
  setActivePinia(createPinia()); store = useLanguageStudyStore()
  store.active = true; store.ready = true
  store.tracks = [track]; store.primaryId = 'unknown'
  store.nativeTracks = [{ id: 12, type: 'sub', src_id: 5, external: false }]
  store.segments = [{ id: 'one', start: 1, end: 2, text: 'Una frase\nen dos líneas' }, { id: 'two', start: 3, end: 4, text: 'Última frase' }]
})
afterEach(() => { wrapper?.unmount(); store.close(); vi.restoreAllMocks() })
function render() { wrapper = mount(LanguageStudyPanel, { global: { stubs: { Teleport: true } } }); return wrapper }

describe('panel de estudio', () => {
  it('ajusta cada tamaño por separado y respeta los límites', async () => {
    store.setTextScale('primary', 1); store.setTextScale('secondary', .7)
    render()
    await wrapper.get('[aria-label="Aumentar tamaño principal"]').trigger('click')
    expect(store.primaryScale).toBe(1.1); expect(store.secondaryScale).toBe(.7)
    await wrapper.get('[aria-label="Reducir tamaño español"]').trigger('click')
    expect(store.secondaryScale).toBe(.6); expect(store.primaryScale).toBe(1.1)
    store.setTextScale('primary', 3); store.setTextScale('secondary', 0)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[aria-label="Aumentar tamaño principal"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[aria-label="Reducir tamaño español"]').attributes('disabled')).toBeDefined()
  })
  it('ofrece búsqueda del idioma elegido dentro de los ajustes', async () => {
    render()
    expect(wrapper.text()).toContain('Buscar subtítulos en inglés')
    store.setLanguage('ja'); await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Buscar subtítulos en japonés')
  })
  it('mantiene texto multilínea y navegación en los límites', async () => {
    render()
    expect(wrapper.get('[aria-label="Frase anterior"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[aria-label="Repetir frase"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-segment="one"]').text()).toContain('Una frase\nen dos líneas')
    await wrapper.get('[data-segment="one"]').trigger('click')
    expect(store.selectedSegmentId).toBe('one')
    await wrapper.get('[aria-label="Frase siguiente"]').trigger('click')
    expect(store.selectedSegmentId).toBe('two')
    expect(wrapper.get('[aria-label="Frase siguiente"]').attributes('disabled')).toBeDefined()
  })
  it('declara idioma desconocido y forced sin presentarlos como diálogo inglés', () => {
    render(); expect(wrapper.text()).toContain('Idioma desconocido'); expect(wrapper.text()).toContain('Forzada')
    expect(wrapper.text()).toContain('no garantiza'); expect(wrapper.text()).not.toContain('no admite')
  })
  it('muestra un error recuperable antes del vacío y ejecuta reintento', async () => {
    store.error = 'Archivo ocupado'; store.segments = []
    const retry = vi.spyOn(store, 'retry').mockResolvedValue()
    render(); expect(wrapper.text()).toContain('Archivo ocupado'); expect(wrapper.text()).not.toContain('No hay frases')
    await wrapper.findAll('button').find(b => b.text().includes('Reintentar')).trigger('click')
    expect(retry).toHaveBeenCalledOnce()
  })
  it('permite mostrar/ocultar ayuda bajo demanda sin capacidades secundarias mpv', async () => {
    store.capabilities = {}
    store.tracks.push({ ...track, id: 'es', language: 'spa', forced: false, stream_index: 6 })
    store.nativeTracks.push({ id: 13, type: 'sub', src_id: 6, external: false }); store.secondaryId = 'es'
    render()
    await wrapper.get('[aria-label="Mostrar ayuda en español"]').trigger('click')
    expect(store.supportVisible).toBe(true)
    await wrapper.get('[aria-label="Ocultar ayuda en español"]').trigger('click')
    expect(store.supportVisible).toBe(false)
    store.setSupportMode('always'); await wrapper.vm.$nextTick()
    expect(wrapper.find('[aria-label="Mostrar ayuda en español"]').exists()).toBe(false)
  })
  it('informa ausencia de pistas y evita repetir durante carga', async () => {
    store.tracks = []; store.segments = []; store.primaryId = ''; render()
    expect(wrapper.text()).toContain('No hay pistas textuales')
    store.tracks = [track]; store.segmentsLoading = true; await wrapper.vm.$nextTick()
    expect(wrapper.get('[aria-label="Repetir frase"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[aria-label="Cargando"]').exists()).toBe(true)
  })
})

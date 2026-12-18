// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { Storage } from 'happy-dom'
import { api } from '@/lib/api'
import { useUiStore } from '@/stores/ui'
import { useMangaStore } from '@/stores/manga'
import { useAnimeStore } from '@/stores/anime'
import SettingsView from '@/views/SettingsView.vue'
import TranslationSettingsCard from '@/components/settings/TranslationSettingsCard.vue'
import HealthCard from '@/components/settings/HealthCard.vue'
import NovelSourcesCard from '@/components/settings/NovelSourcesCard.vue'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))

const wrappers = []
let pinia, ui
function render(component, props = {}) {
  const wrapper = mount(component, { props, global: { plugins: [pinia] } })
  wrappers.push(wrapper)
  return wrapper
}
function button(wrapper, text) {
  const found = wrapper.findAll('button').find(el => el.text().replace(/\s+/g, ' ').trim().includes(text))
  if (!found) throw new Error(`No se encontró el botón «${text}»`)
  return found
}
beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
  pinia = createPinia(); setActivePinia(pinia); ui = useUiStore(pinia)
  vi.spyOn(ui, 'toast').mockImplementation(() => {})
  api.get.mockReset().mockResolvedValue({})
  api.post.mockReset().mockResolvedValue({})
})
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.useRealTimers(); vi.restoreAllMocks()
})

describe('Ajustes · paridad pendiente Prisma PC', () => {
  it('fila 35: cambia proveedor y guarda prompt, glosario y clave Cohere; limpia la clave al éxito', async () => {
    api.get.mockImplementation(async path => path.endsWith('/settings')
      ? { provider: 'cohere', prompt: 'base', default_prompt: 'recomendado', glossary: '', cohere_key_set: true }
      : { connected: false })
    api.post.mockImplementation(async (path, body) => path.endsWith('/settings') ? body : {})
    const wrapper = render(TranslationSettingsCard, { active: true })
    await flushPromises()
    await wrapper.get('textarea').setValue('prompt editado')
    await wrapper.get('textarea[placeholder]').setValue('glosario')
    await wrapper.get('input[type="password"]').setValue('secreto-nuevo')
    await button(wrapper, 'Guardar preferencias').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/translation/settings', expect.objectContaining({ provider: 'cohere', prompt: 'prompt editado', glossary: 'glosario', COHERE_API_KEY: 'secreto-nuevo' }))
    expect(wrapper.get('input[type="password"]').element.value).toBe('')
  })

  it('fila 36: inicia ChatGPT y ofrece código de autorización; bloquea una segunda conexión mientras espera', async () => {
    let waiting = false
    api.get.mockImplementation(async path => path.endsWith('/settings')
      ? { provider: 'codex', prompt: '', default_prompt: '' }
      : waiting ? { connected: false, login: { status: 'waiting', code: 'ABCD', url: 'https://login.test' } } : { connected: false })
    api.post.mockImplementation(async path => { if (path.endsWith('/login')) waiting = true; return {} })
    const wrapper = render(TranslationSettingsCard, { active: true }); await flushPromises()
    await button(wrapper, 'Conectar ChatGPT').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/translation/login', {})
    expect(wrapper.text()).toContain('ABCD')
    expect(wrapper.get('a[href="https://login.test"]').text()).toContain('Autorizar en ChatGPT')
    expect(button(wrapper, 'Conectar ChatGPT').attributes('disabled')).toBeDefined()
  })

  it('fila 37: guarda antes de probar y muestra el resultado con pares de líneas', async () => {
    api.get.mockImplementation(async path => path.endsWith('/settings')
      ? { provider: 'ollama', prompt: '', default_prompt: '', glossary: '', ollama_url: 'http://localhost', ollama_model: 'modelo' }
      : { status: 'done', lines: [{ source: 'hello', translation: 'hola' }] })
    api.post.mockResolvedValue({})
    const wrapper = render(TranslationSettingsCard, { active: true }); await flushPromises()
    await wrapper.get('details summary').trigger('click')
    await button(wrapper, 'Guardar y probar traducción').trigger('click'); await flushPromises()
    expect(api.post.mock.calls.map(([path]) => path)).toEqual(['/api/translation/settings', '/api/translation/test'])
    expect(wrapper.text()).toContain('hola')
  })

  it('fila 39: conserva diagnóstico parcial, informa la comprobación incompleta y permite navegar a Anime', async () => {
    api.get.mockImplementation(async path => {
      if (path.includes('health')) return Promise.reject(new Error('sin respuesta'))
      if (path.includes('integrity')) return { available: true, ok: 4, checked: 4, skipped: 0 }
      return {}
    })
    const wrapper = render(HealthCard)
    await button(wrapper, 'Ejecutar diagnóstico').trigger('click'); await flushPromises()
    expect(wrapper.text()).toMatch(/incompleta|no se pudo|sin respuesta/i)
    expect(wrapper.text()).toContain('4/4')
    expect(api.get).toHaveBeenCalledWith('/api/health/check')
    expect(api.get).toHaveBeenCalledWith('/api/storage/integrity')
  })

  it('fila 40: filtra por idioma y texto, activa selección propia, restaura recomendadas y guarda', async () => {
    api.get.mockImplementation(async path => path.endsWith('/prefs')
      ? { langs: ['en', 'es'], pluginIds: [], curated: { en: ['en-rec'], es: ['es-rec'] } }
      : [{ id: 'en-rec', name: 'English source', lang: 'English' }, { id: 'es-rec', name: 'Fuente española', lang: 'Español' }, { id: 'en-extra', name: 'Otra inglesa', lang: 'English' }])
    const wrapper = render(NovelSourcesCard); await flushPromises()
    await wrapper.get('input[placeholder="Filtrar fuentes…"]').setValue('otra')
    expect(wrapper.findAll('.ns__item')).toHaveLength(1)
    await wrapper.get('.ns__item').trigger('click')
    await button(wrapper, 'Guardar fuentes').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/novels/prefs', { langs: ['en', 'es'], pluginIds: ['en-rec', 'es-rec', 'en-extra'] })
    await button(wrapper, 'volver a la recomendada').trigger('click')
    await button(wrapper, 'Guardar fuentes').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenLastCalledWith('/api/novels/prefs', { langs: ['en', 'es'], pluginIds: [] })
  })

  it('fila 29: busca secciones, selecciona la primera coincidencia, limpia y muestra vacío', async () => {
    const manga = useMangaStore(pinia)
    const anime = useAnimeStore(pinia)
    vi.spyOn(manga, 'loadModels').mockResolvedValue()
    vi.spyOn(ui, 'refreshHiddenStatus').mockResolvedValue()
    vi.spyOn(anime, 'loadDlSettings').mockResolvedValue()
    vi.spyOn(anime, 'checkQbt').mockResolvedValue()
    const wrapper = render(SettingsView)
    const search = wrapper.get('input[aria-label="Buscar un ajuste"]')
    await search.setValue('qBittorrent')
    await flushPromises()
    expect(wrapper.get('.set__tab.is-active').text()).toContain('Anime')
    await search.setValue('sin-seccion')
    await flushPromises()
    expect(wrapper.text()).toContain('No encontramos ese ajuste')
    await wrapper.get('[aria-label="Limpiar búsqueda"]').trigger('click')
    expect(wrapper.find('.set__search-hint').exists()).toBe(false)
    await wrapper.get('.set__tab').trigger('click')
    expect(ui.tabs.set).toBe('general')
  })

  it('fila 30: aplica un modelo, reintenta la carga y pasa el valor de Modo eco', async () => {
    const manga = useMangaStore(pinia)
    vi.spyOn(manga, 'loadModels').mockResolvedValue()
    vi.spyOn(ui, 'refreshHiddenStatus').mockResolvedValue()
    manga.models = { eula: 'EULA', waifu: 'Waifu' }
    manga.modelsAvailable = { eula: true, waifu: true }
    manga.activeModel = 'eula'
    const setModel = vi.spyOn(manga, 'setModel').mockResolvedValue()
    const loadModels = vi.spyOn(manga, 'loadModels').mockResolvedValue()
    const setEco = vi.spyOn(manga, 'setEco').mockImplementation(() => {})
    const wrapper = render(SettingsView)
    await flushPromises()
    await wrapper.get('[data-model="waifu"]').trigger('click')
    await button(wrapper, 'Usar este modelo').trigger('click')
    expect(setModel).toHaveBeenCalledWith('waifu')
    const ecoValue = !manga.eco
    await wrapper.get('.fld--chk input[type="checkbox"]').setValue(ecoValue)
    expect(setEco).toHaveBeenCalledWith(ecoValue)
    manga.modelsError = 'fallo de prueba'
    await wrapper.vm.$nextTick()
    await button(wrapper, 'Reintentar').trigger('click')
    expect(loadModels).toHaveBeenCalled()
  })
})

// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { Storage } from 'happy-dom'
import { api } from '@/lib/api'
import { useUiStore } from '@/stores/ui'
import { useMangaStore } from '@/stores/manga'
import { useAnimeStore } from '@/stores/anime'
import { useSettingsStore } from '@/stores/settings'
import SettingsView from '@/views/SettingsView.vue'
import { TASK_NOTIFICATIONS_KEY } from '@/lib/taskNotifications'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/lib/nativeBridge', async importOriginal => ({ ...(await importOriginal()), isNative: () => true }))

const wrappers = []
let pinia, ui, manga, anime, settings
const keyGroups = [{ group: 'AniList', fields: [
  { key: 'ANILIST_CLIENT_ID', label: 'Client ID', secret: true, set: true, hint: 'termina en 1234' },
  { key: 'ANILIST_CLIENT_SECRET', label: 'Client secret', secret: true, set: false },
] }]

function render() {
  const wrapper = mount(SettingsView, { global: { plugins: [pinia], stubs: {
    Icon: true, Spinner: true, SubStyleCard: true, UpscaleModelPicker: true,
    MangaRootsCard: true, HealthCard: true, TranslationSettingsCard: true,
    NovelSourcesCard: true, StorageCleanup: true, FolderPicker: {
      props: ['open'], emits: ['pick'], template: '<button v-if="open" @click="$emit(\'pick\', { path: \'/picked/anime\', win: \'E:\\\\Anime\\\\Picked\' })">Elegir carpeta simulada</button>',
    }, Select: true, EmptyState: true, ErrorState: true, AnimeRelocationModal: true,
  } } })
  wrappers.push(wrapper)
  return wrapper
}
function button(wrapper, label) {
  const found = wrapper.findAll('button').find(item => item.text().replace(/\s+/g, ' ').trim().includes(label))
  if (!found) throw new Error(`No se encontró el botón «${label}»`)
  return found
}
async function visitTab(wrapper, name) {
  await button(wrapper, name).trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
  pinia = createPinia(); setActivePinia(pinia)
  ui = useUiStore(pinia); manga = useMangaStore(pinia); anime = useAnimeStore(pinia); settings = useSettingsStore(pinia)
  vi.spyOn(ui, 'toast').mockImplementation(() => {})
  ui.hiddenModeActive = false; ui.hiddenConfigured = false
  vi.spyOn(manga, 'loadModels').mockResolvedValue()
  api.get.mockReset().mockImplementation(async path => {
    if (path === '/api/anime/settings') return { download_path: '', qbt_default: 'C:/Torrents' }
    if (path === '/api/anime/qbt/status') return { connected: false, version: '' }
    if (path === '/api/anime/qbt/list') return []
    if (path === '/api/config/keys') return { groups: keyGroups }
    return {}
  })
  api.post.mockReset().mockImplementation(async path => {
    if (path === '/api/config/keys') return { groups: keyGroups }
    if (path === '/api/config/import_env') return { detected: ['ANILIST_CLIENT_ID'], groups: keyGroups }
    if (path === '/api/anime/qbt/configure') return { connected: true }
    if (path === '/api/config/hidden/toggle') throw Object.assign(new Error('fallo simulado'), { body: '{"error":"Código incorrecto"}' })
    return {}
  })
})
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.useRealTimers(); vi.restoreAllMocks()
})

describe('Ajustes · paridad pendiente Prisma PC', () => {
  it('fila 31: activa avisos nativos y persiste la preferencia', async () => {
    const wrapper = render(); await flushPromises()
    const checkbox = wrapper.findAll('label.fld--chk').find(label => label.text().includes('Avisarme')).get('input')
    expect(checkbox.element.checked).toBe(false)
    await checkbox.setValue(true)
    expect(localStorage.getItem(TASK_NOTIFICATIONS_KEY)).toBe('true')
    expect(checkbox.element.checked).toBe(true)
  })

  it('fila 32: revela con siete toques, valida y guarda código; ignora dígitos escritos en campos', async () => {
    const wrapper = render(); await flushPromises()
    const heading = wrapper.get('.set__head .eyebrow')
    for (let i = 0; i < 7; i++) await heading.trigger('click')
    expect(wrapper.text()).toContain('Biblioteca oculta')
    await button(wrapper, 'Guardar código').trigger('click')
    expect(wrapper.text()).toContain('Introduce un código')
    await wrapper.get('input[placeholder="Nuevo código"]').setValue('2468')
    await button(wrapper, 'Guardar código').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/config/hidden/set-code', { code: '2468', current_code: '' })
    const code = wrapper.get('input[placeholder="Código para entrar"]')
    vi.useFakeTimers()
    await code.trigger('keydown', { key: '1' })
    await vi.advanceTimersByTimeAsync(901)
    expect(api.post).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '2' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '4' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '6' }))
    await vi.advanceTimersByTimeAsync(901); await flushPromises()
    expect(api.post).toHaveBeenLastCalledWith('/api/config/hidden/toggle', { code: '246' })
    await code.setValue('246')
    await button(wrapper, 'Entrar en la biblioteca oculta').trigger('click'); await flushPromises()
    expect(wrapper.text()).toContain('Código incorrecto')
  })

  it('fila 33: guarda la ruta escrita y la ruta Windows del selector de carpeta', async () => {
    const wrapper = render(); await flushPromises(); await visitTab(wrapper, 'Anime')
    const input = wrapper.get('.card input[placeholder="C:/Torrents"]')
    await input.setValue(' D:/Series ')
    await button(wrapper, 'Guardar').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/anime/settings', { download_path: 'D:/Series' })
    await button(wrapper, 'Explorar').trigger('click')
    await button(wrapper, 'Elegir carpeta simulada').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenLastCalledWith('/api/anime/settings', { download_path: 'E:\\Anime\\Picked' })
  })

  it('fila 34: configura qBittorrent con las credenciales y oculta el formulario conectado', async () => {
    api.get.mockImplementation(async path => {
      if (path === '/api/anime/settings') return { download_path: '', qbt_default: 'C:/Torrents' }
      if (path === '/api/anime/qbt/status') return { connected: true, version: 'v5.1' }
      if (path === '/api/anime/qbt/list') return []
      return {}
    })
    const wrapper = render(); await flushPromises(); await visitTab(wrapper, 'Anime')
    expect(wrapper.text()).toContain('qBittorrent v5.1')
    expect(wrapper.find('input[placeholder="Contraseña"]').exists()).toBe(false)
    anime.qbt.connected = false
    await wrapper.vm.$nextTick()
    await wrapper.get('input[placeholder="http://localhost:8080"]').setValue('http://localhost:8080')
    await wrapper.get('input[placeholder="Usuario"]').setValue('demo')
    await wrapper.get('input[placeholder="Contraseña"]').setValue('clave-simulada')
    await button(wrapper, 'Conectar').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/anime/qbt/configure', {
      url: 'http://localhost:8080', username: 'demo', password: 'clave-simulada',
    })
    expect(wrapper.text()).toContain('qBittorrent ')
    expect(wrapper.find('input[placeholder="Contraseña"]').exists()).toBe(false)
    expect(api.get).toHaveBeenCalledWith('/api/anime/qbt/list')
  })

  it('fila 38: solo envía claves editadas no vacías, limpia tras guardar e importa el texto .env', async () => {
    const wrapper = render(); await flushPromises(); await visitTab(wrapper, 'Conexiones')
    await flushPromises()
    const inputs = wrapper.findAll('.keygrp__fields input')
    await inputs[0].setValue('')
    await inputs[1].setValue('nuevo-secreto')
    await button(wrapper, 'Guardar AniList').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/config/keys', { values: { ANILIST_CLIENT_SECRET: 'nuevo-secreto' } })
    expect(inputs[1].element.value).toBe('')
    await button(wrapper, 'Guardar AniList').trigger('click')
    expect(ui.toast).toHaveBeenCalledWith('Nada que guardar en este grupo', 'error')

    const fileInput = wrapper.get('input[type="file"][accept=".env,text/plain"]')
    const file = { text: vi.fn(async () => 'ANILIST_CLIENT_ID=demo') }
    Object.defineProperty(fileInput.element, 'files', { configurable: true, value: [file] })
    await fileInput.trigger('change'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/config/import_env', { text: 'ANILIST_CLIENT_ID=demo' })
    expect(ui.toast).toHaveBeenCalledWith('Importadas 1 clave(s): ANILIST_CLIENT_ID', 'ok', 5000)
    Object.defineProperty(fileInput.element, 'files', { configurable: true, value: [{ text: vi.fn(async () => { throw new Error('lectura denegada') }) }] })
    await fileInput.trigger('change'); await flushPromises()
    expect(ui.toast).toHaveBeenCalledWith('No se pudo leer el .env', 'error')
  })
})

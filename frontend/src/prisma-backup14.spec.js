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

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))

const wrappers = []
let pinia, ui, manga, anime
function render() {
  const wrapper = mount(SettingsView, { global: { plugins: [pinia], stubs: {
    Icon: true, Spinner: true, SubStyleCard: true, UpscaleModelPicker: true,
    MangaRootsCard: true, HealthCard: true, TranslationSettingsCard: true,
    NovelSourcesCard: true, FolderPicker: true, Select: true, EmptyState: true,
    ErrorState: true, AnimeRelocationModal: true,
  } } })
  wrappers.push(wrapper)
  return wrapper
}
function button(wrapper, name) {
  const found = wrapper.findAll('button').find(el => el.text().replace(/\s+/g, ' ').trim() === name)
  if (!found) throw new Error(`No se encontró el botón «${name}»`)
  return found
}
async function tab(wrapper, name) {
  const found = wrapper.findAll('.set__tab').find(el => el.text().includes(name))
  if (!found) throw new Error(`No se encontró la pestaña «${name}»`)
  await found.trigger('click'); await flushPromises()
}
function fileChange(input, file) {
  Object.defineProperty(input.element, 'files', { configurable: true, value: file ? [file] : [] })
  return input.trigger('change')
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
  pinia = createPinia(); setActivePinia(pinia)
  ui = useUiStore(pinia); manga = useMangaStore(pinia); anime = useAnimeStore(pinia)
  vi.spyOn(ui, 'toast').mockImplementation(() => {})
  vi.spyOn(ui, 'confirm').mockResolvedValue(true)
  vi.spyOn(ui, 'goto').mockImplementation(() => {})
  vi.spyOn(ui, 'refreshHiddenStatus').mockResolvedValue()
  vi.spyOn(manga, 'loadModels').mockResolvedValue()
  vi.spyOn(manga, 'loadDestinations').mockImplementation(async () => {
    manga.drive = { configured: true, connected: true, email: 'qa@example.test' }
    manga.webdav = { phoneUrl: 'http://192.0.2.1/library', localUrl: 'http://localhost/library' }
  })
  vi.spyOn(manga, 'qaSize').mockResolvedValue({ bytes: 2048, flags: 2 })
  vi.spyOn(manga, 'qaClear').mockResolvedValue({ bytes: 0, flags: 0 })
  vi.spyOn(manga, 'toggleQa')
  vi.spyOn(anime, 'loadDlSettings').mockResolvedValue()
  vi.spyOn(anime, 'checkQbt').mockResolvedValue()
  vi.spyOn(anime, 'loadLibrary').mockResolvedValue()
  api.get.mockReset().mockImplementation(async path => {
    if (path === '/api/pair') return { token: 'token-inicial', urls: [] }
    if (path === '/api/sync/status') return { remote_set: false, pat_set: false, auto: true }
    if (path === '/api/drive/status') return { configured: true, connected: true, email: 'qa@example.test' }
    if (path === '/api/webdav/status') return { library_url_phone: 'http://192.0.2.1/library', library_url_local: 'http://localhost/library' }
    if (path === '/api/transplant/qa/size') return { bytes: 2048, flags: 2 }
    return {}
  })
  api.post.mockReset().mockResolvedValue({})
})
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ''
})

describe('Ajustes · paridad pendiente Prisma PC', () => {
  it('fila 41: revela y copia el token; cancela la rotación y al confirmar muestra el nuevo', async () => {
    const clipboardWrite = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: clipboardWrite } })
    api.post.mockResolvedValue({ token: 'token-nuevo' })
    const wrapper = render(); await flushPromises()
    await tab(wrapper, 'Copia y sync')
    const pair = wrapper.findAll('section.card').find(card => card.text().includes('Acceso remoto'))
    expect(pair.text()).toContain('••••••••••••••••••••••••')
    await button(pair, 'Ver').trigger('click')
    expect(pair.text()).toContain('token-inicial')
    await button(pair, 'Copiar').trigger('click'); await flushPromises()
    expect(clipboardWrite).toHaveBeenCalledWith('token-inicial')
    ui.confirm.mockResolvedValueOnce(false)
    await button(pair, 'Cambiar').trigger('click')
    expect(api.post).not.toHaveBeenCalledWith('/api/pair/rotate')
    ui.confirm.mockResolvedValueOnce(true)
    await button(pair, 'Cambiar').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/pair/rotate')
    expect(pair.text()).toContain('token-nuevo')
  })

  it('fila 42: configura, guarda, recupera con confirmación y persiste la copia semanal', async () => {
    api.post.mockImplementation(async path => {
      if (path === '/api/sync/configure') return { remote_set: true, pat_set: true, auto: true }
      if (path === '/api/sync/save') return { changed: false }
      if (path === '/api/sync/restore') return { manga: { added: 1, merged: 2 }, anime: { added: 3, merged: 4 } }
      if (path === '/api/sync/auto') return { auto: false }
      return {}
    })
    const wrapper = render(); await flushPromises(); await tab(wrapper, 'Copia y sync')
    const card = wrapper.findAll('section.card').find(section => section.text().includes('Copia y sincronización'))
    await card.get('input[placeholder="https://github.com/usuario/mi-perfil.git"]').setValue(' https://example.test/perfil.git ')
    await card.get('input[placeholder="github_pat_…"]').setValue(' pat-qa ')
    await button(card, 'Configurar remoto').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/sync/configure', { remote_url: 'https://example.test/perfil.git', pat: 'pat-qa' })
    expect(card.get('input[placeholder="github_pat_…"]').element.value).toBe('')
    await button(card, 'Guardar biblioteca').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/sync/save', {})
    expect(ui.toast).toHaveBeenCalledWith('Sin cambios · ya estaba al día', 'ok')
    ui.confirm.mockResolvedValueOnce(false)
    await button(card, 'Recuperar biblioteca').trigger('click')
    expect(api.post).not.toHaveBeenCalledWith('/api/sync/restore', {})
    ui.confirm.mockResolvedValueOnce(true)
    await button(card, 'Recuperar biblioteca').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/sync/restore', {})
    expect(anime.loadLibrary).toHaveBeenCalledWith(true)
    expect(ui.toast).toHaveBeenCalledWith(expect.stringContaining('Recuperado: 3 manga (1 nuevos), 7 anime (3 nuevos)'), 'ok', 6000)
    await card.get('input[type="checkbox"]').setValue(false); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/sync/auto', { enabled: false })
  })

  it('fila 43: exporta mediante enlace, omite selección vacía, importa JSON y avisa ante JSON inválido', async () => {
    api.post.mockResolvedValue({ manga: { added: 1, merged: 2 }, anime: { added: 3, merged: 4 } })
    const wrapper = render(); await flushPromises(); await tab(wrapper, 'Copia y sync')
    const card = wrapper.findAll('section.card').find(section => section.text().includes('Respaldo de biblioteca'))
    expect(card.get('a[download]').attributes('href')).toBe('/api/backup/export')
    const input = card.get('input[type="file"]')
    await button(card, 'Importar listas').trigger('click')
    expect(input.element.click).toBeDefined()
    await fileChange(input, null); await flushPromises()
    expect(api.post).not.toHaveBeenCalledWith('/api/backup/import', expect.anything())
    await fileChange(input, new File(['{ roto'], 'invalido.json', { type: 'application/json' })); await flushPromises()
    expect(ui.toast).toHaveBeenCalledWith('Archivo de respaldo inválido', 'error')
    const backup = { anime: [{ id: 7 }], manga: [{ id: 9 }] }
    await fileChange(input, new File([JSON.stringify(backup)], 'listas.json', { type: 'application/json' })); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/backup/import', backup)
    expect(anime.loadLibrary).toHaveBeenCalledWith(true)
    expect(ui.toast).toHaveBeenCalledWith(expect.stringContaining('Importado: 3 mangas (1 nuevos), 7 animes (3 nuevos)'), 'ok', 6000)
  })

  it('fila 44: desconecta Drive, abre su autorización y copia la URL móvil', async () => {
    const clipboardWrite = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: clipboardWrite } })
    const open = vi.fn(); vi.stubGlobal('open', open)
    const wrapper = render(); await flushPromises(); await tab(wrapper, 'Copia y sync')
    const card = wrapper.findAll('section.card').find(section => section.text().includes('Exportar tomos'))
    expect(card.text()).toContain('Conectado · qa@example.test')
    expect(card.get('a.dest__link').attributes('href')).toBe('http://localhost/library')
    await button(card, 'Desconectar').trigger('click'); await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/drive/disconnect', {})
    expect(card.text()).not.toContain('Conectado · qa@example.test')
    api.get.mockResolvedValueOnce({ auth_url: 'https://drive.example.test/auth' })
    await button(card, 'Conectar Drive').trigger('click'); await flushPromises()
    expect(open).toHaveBeenCalledWith('https://drive.example.test/auth', '_blank')
    await button(card, 'Copiar').trigger('click'); await flushPromises()
    expect(clipboardWrite).toHaveBeenCalledWith('http://192.0.2.1/library')
    expect(card.text()).toContain('✓ Copiado')
  })

  it('fila 45: abre la Cocina, alterna QA y confirma el borrado solo tras aceptar', async () => {
    const wrapper = render(); await flushPromises()
    await tab(wrapper, 'Interno')
    const card = wrapper.findAll('section.card').find(section => section.text().includes('Modo QA de traducción'))
    expect(button(card, 'Borrar datos QA').attributes('disabled')).toBeUndefined()
    await button(wrapper, 'Abrir la cocina').trigger('click')
    expect(ui.goto).toHaveBeenCalledWith('kitchen')
    await card.get('input[type="checkbox"]').setValue(true)
    expect(manga.toggleQa).toHaveBeenCalledOnce()
    ui.confirm.mockResolvedValueOnce(false)
    await button(card, 'Borrar datos QA').trigger('click')
    expect(manga.qaClear).not.toHaveBeenCalled()
    ui.confirm.mockResolvedValueOnce(true)
    await button(card, 'Borrar datos QA').trigger('click'); await flushPromises()
    expect(manga.qaClear).toHaveBeenCalledOnce()
    expect(manga.qaSize).toHaveBeenCalledTimes(2)
  })
})

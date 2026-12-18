// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { api } from '@/lib/api'
import Select from '@/components/ui/Select.vue'
import MangaImportPanel from '@/components/manga/MangaImportPanel.vue'
import VolumeResultPreview from '@/components/manga/VolumeResultPreview.vue'
import VolumeExportSelector from '@/components/manga/VolumeExportSelector.vue'
import WorkshopView from '@/views/WorkshopView.vue'
import MangaModal from '@/components/manga/MangaModal.vue'
import { useMangaStore } from '@/stores/manga'
import { useWorkshopStore } from '@/stores/workshop'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), del: vi.fn(), upload: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onStatus: vi.fn(), onSSE: vi.fn() }))

const wrappers = []
let serial = 0

beforeEach(() => {
  vi.resetAllMocks()
  const storage = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
    clear: () => storage.clear(),
  })
  document.documentElement.dataset.theme = 'prisma'
  api.get.mockImplementation(async path => {
    if (path === '/api/import/list' || path === '/api/mangadex/local_library') return []
    if (path === '/api/library') return [{ name: 'Existente', source_meta: { source: 'local' } }]
    if (path === '/api/export/dir') return { dir: '/exports', display: 'D:\\Tomos' }
    if (path === '/api/drive/status') return { configured: true, connected: false, email: '' }
    if (path === '/api/webdav/status') return {}
    if (path.startsWith('/api/anime/browse?')) return { path: '', win_path: '', parent: null, items: [] }
    return {}
  })
  api.post.mockImplementation(async (path, body) => {
    if (path === '/api/import/impact') {
      const rows = (body.files || []).flatMap(file => file.chapters.map(chapter => ({
        token: file.token, title: file.title, chapter: chapter.chapter, status: 'new',
      })))
      return { counts: { new: rows.length, existing: 0, conflict: 0, invalid: 0 }, rows }
    }
    if (path === '/api/import/commit') return { title: body.files[0]?.title || 'Obra', chapter_count: body.files.reduce((n, f) => n + f.chapters.length, 0) }
    if (path === '/api/export/start') return { task_id: 'export-queued' }
    return {}
  })
  api.del.mockResolvedValue({})
  api.upload.mockImplementation(async (_path, data) => {
    const file = data.get('file')
    return { token: file.name, filename: file.name, suggestedTitle: 'Nueva', method: 'filenames', count: 1, cover: null, chapters: [{ chapter: '1', start: 0, count: 1 }] }
  })
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {}
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('data-theme')
})

function remember(wrapper) { wrappers.push(wrapper); return wrapper }
function button(wrapper, text) { return wrapper.findAll('button').find(item => item.text().includes(text)) }
function staged(token, filename, chapters, extra = {}) {
  return {
    token, filename, title: 'Obra', suggestedTitle: 'Obra', method: 'filenames',
    count: chapters.reduce((n, c) => n + c.count, 0), cover: null, chapters, busy: false, ...extra,
  }
}
async function settleImpact() {
  await vi.advanceTimersByTimeAsync(301)
  await flushPromises()
}
async function modalTab(wrapper, name) {
  await wrapper.findAll('.mtab').find(item => item.text().includes(name)).trigger('click')
  await flushPromises()
}
function openModal({ chapters = [], loadDestinations = true } = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const manga = useMangaStore(pinia)
  const workshop = useWorkshopStore(pinia)
  const id = `p13-${++serial}`
  manga.current = { id, name: 'Obra de prueba', cover: '/cover.jpg', al_id: 42, source_meta: { source: 'test' } }
  manga.chapters = chapters
  manga.modalLoading = false
  for (const action of ['loadModels', 'loadHealth', 'loadColorStatus', 'loadExportPreview', '_loadSourceChapters', '_refreshChapters'])
    vi.spyOn(manga, action).mockResolvedValue()
  vi.spyOn(manga, '_pollVer').mockImplementation(() => {})
  if (!loadDestinations) vi.spyOn(manga, 'loadDestinations').mockResolvedValue()
  const wrapper = remember(mount(MangaModal, {
    attachTo: document.body,
    global: { plugins: [pinia], stubs: { teleport: true } },
  }))
  return { manga, workshop, wrapper }
}
function mountWorkshop({ target = '', files = null } = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const workshop = useWorkshopStore(pinia)
  const manga = useMangaStore(pinia)
  if (files) { workshop.stagedFiles = files; workshop.staged = files[0] }
  const component = target ? MangaImportPanel : WorkshopView
  const wrapper = remember(mount(component, {
    ...(target ? { props: { target, sourceMeta: { source: 'fixed' } } } : {}),
    attachTo: document.body,
    global: { plugins: [pinia], stubs: { teleport: true } },
  }))
  return { workshop, manga, wrapper }
}

it('fila 32: Taller conserva el destino elegido y analiza solo CBZ, CBR, ZIP y RAR', async () => {
  const { workshop, wrapper } = mountWorkshop()
  await flushPromises()
  const destination = wrapper.findComponent(Select)
  expect(destination.props('options').map(option => option.value)).toEqual(['', 'Existente'])
  destination.vm.$emit('change', 'Existente')
  const input = wrapper.get('input[type="file"]')
  const files = ['uno.CBZ', 'dos.cbr', 'tres.zip', 'cuatro.RAR', 'nota.txt'].map(name => new File(['x'], name))
  Object.defineProperty(input.element, 'files', { configurable: true, value: files })
  await input.trigger('change')
  await flushPromises()
  expect(api.upload).toHaveBeenCalledTimes(4)
  expect(workshop.stagedFiles.map(file => file.filename)).toEqual(files.slice(0, 4).map(file => file.name))
  expect(workshop.stagedFiles.map(file => file.title)).toEqual(['Existente', 'Existente', 'Existente', 'Existente'])
  expect(api.upload.mock.calls.map(call => call[1].get('file').name)).toEqual(files.slice(0, 4).map(file => file.name))
})

it('fila 33: Importar desde la ficha conserva el destino y actualiza la identidad local al guardar', async () => {
  const { manga, workshop, wrapper } = openModal()
  manga.current.id = 'seguida'
  manga.current.trackedOnly = true
  await modalTab(wrapper, 'Importar CBR/CBZ')
  expect(wrapper.find('.pv__destination--fixed').text()).toContain('Obra de prueba')
  vi.useFakeTimers()
  const file = staged('ficha', 'capitulos.cbz', [{ chapter: '7', start: 0, count: 2 }])
  workshop.stagedFiles = [file]
  workshop.staged = file
  await settleImpact()
  await wrapper.get('.dz__go').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/import/commit', {
    files: [{ token: 'ficha', title: 'Obra', cover: null, chapters: file.chapters, source_meta: { source: 'test' } }],
  })
  expect(manga.current).toMatchObject({ id: 'Obra de prueba', trackedOnly: false, mdOnly: false })
  expect(manga._refreshChapters).toHaveBeenCalledOnce()
  expect(manga.libraryDirty).toBe(1)
})

it('fila 34: cambiar de archivo permite revisar y renumerar cada importación', async () => {
  vi.useFakeTimers()
  const files = [
    staged('a', 'primero.cbz', [{ chapter: '1', start: 0, count: 1 }]),
    staged('b', 'segundo.cbr', [{ chapter: '1', start: 0, count: 1 }]),
  ]
  const { workshop, wrapper } = mountWorkshop({ files })
  await settleImpact()
  const second = wrapper.findAll('.pv__files button')[1]
  await second.trigger('click')
  expect(workshop.staged.token).toBe('b')
  expect(second.attributes('aria-pressed')).toBe('true')
  await wrapper.get('.pv__renum input').setValue('40')
  await button(wrapper, 'Renumerar').trigger('click')
  expect(workshop.staged.chapters[0].chapter).toBe('40')
})

it('fila 35: anclar por contenido, ajustar cortes, unir un capítulo y fijar portada', async () => {
  vi.useFakeTimers()
  const { workshop, wrapper } = mountWorkshop()
  const file = staged('flat', 'plano.zip', [{ chapter: '38', start: 0, count: 4 }], { method: 'flat', count: 4 })
  workshop.stagedFiles = [file]
  workshop.staged = file
  await settleImpact()
  await wrapper.get('.pv__flatrow input').setValue('38')
  api.post.mockImplementation(async (path, body) => path === '/api/import/anchor'
    ? { method: 'anchored', cover: 0, chapters: [{ chapter: '38', start: 0, count: 2 }, { chapter: '39', start: 2, count: 2 }] }
    : path === '/api/import/impact'
      ? { counts: { new: 2, existing: 0, conflict: 0, invalid: 0 }, rows: [] }
      : {})
  await button(wrapper, 'Auto-detectar por contenido').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/import/anchor', { token: 'flat', title: 'Obra', startChapter: 38, anilistId: null })
  await button(wrapper, 'Ajustar cortes').trigger('click')
  const cells = wrapper.findAll('.pv__cell')
  await cells[3].trigger('contextmenu')
  await cells[2].trigger('click')
  expect(workshop.staged.cover).toBe(3)
  expect(workshop.staged.chapters).toHaveLength(1)
  await cells[1].trigger('click')
  expect(workshop.staged.chapters.map(chapter => chapter.chapter)).toEqual(['38', '39'])
})

it('fila 36: reintenta el impacto, bloquea incidencias y enfoca el capítulo desde Editar', async () => {
  vi.useFakeTimers()
  let impact = 0
  api.post.mockImplementation(async path => {
    if (path !== '/api/import/impact') return {}
    impact++
    if (impact === 1) throw new Error('Impacto sin conexión')
    if (impact === 2) return {
      counts: { new: 0, existing: 1, conflict: 1, invalid: 1 },
      rows: [
        { token: 'b', title: 'Obra', chapter: '9', status: 'existing' },
        { token: 'b', title: 'Obra', chapter: '9', status: 'conflict' },
        { token: 'b', title: 'Obra', chapter: '?', status: 'invalid' },
      ],
    }
    return { counts: { new: 2, existing: 0, conflict: 0, invalid: 0 }, rows: [] }
  })
  const files = [
    staged('a', 'uno.cbz', [{ chapter: '1', start: 0, count: 1 }]),
    staged('b', 'dos.cbz', [{ chapter: '9', start: 0, count: 1 }]),
  ]
  const { workshop, wrapper } = mountWorkshop({ files })
  await settleImpact()
  expect(wrapper.text()).toContain('Impacto sin conexión')
  expect(wrapper.get('.dz__go').element.disabled).toBe(true)
  await button(wrapper, 'Reintentar').trigger('click')
  await flushPromises()
  expect(wrapper.get('.dz__go').element.disabled).toBe(true)
  expect(wrapper.text()).toContain('Repetido entre archivos')
  const edit = wrapper.get('[aria-label="Editar capítulo 9 de dos.cbz"]')
  await edit.trigger('click')
  expect(workshop.staged.token).toBe('b')
  const chapterInput = wrapper.get('.pv__chaps input')
  expect(document.activeElement).toBe(chapterInput.element)
  await chapterInput.setValue('10')
  await settleImpact()
  expect(wrapper.get('.dz__go').element.disabled).toBe(false)
  expect(impact).toBe(3)
})

it('fila 37: bloquea capítulos duplicados y limpia la preparación tras importar correctamente', async () => {
  vi.useFakeTimers()
  const files = [
    staged('a', 'uno.cbz', [{ chapter: '1', start: 0, count: 1 }]),
    staged('b', 'dos.cbz', [{ chapter: '1', start: 0, count: 1 }]),
  ]
  const { manga, workshop, wrapper } = mountWorkshop({ files })
  await settleImpact()
  expect(wrapper.text()).toContain('Capítulos repetidos entre archivos')
  expect(wrapper.get('.dz__go').element.disabled).toBe(true)
  await wrapper.findAll('.pv__files button')[1].trigger('click')
  await wrapper.get('.pv__renum input').setValue('2')
  await button(wrapper, 'Renumerar').trigger('click')
  await settleImpact()
  expect(wrapper.get('.dz__go').element.disabled).toBe(false)
  await wrapper.get('.dz__go').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/import/commit', expect.objectContaining({ files: expect.arrayContaining([
    expect.objectContaining({ token: 'a', chapters: [{ chapter: '1', start: 0, count: 1 }] }),
    expect.objectContaining({ token: 'b', chapters: [{ chapter: '2', start: 0, count: 1 }] }),
  ]) }))
  expect(workshop.stagedFiles).toEqual([])
  expect(manga.libraryDirty).toBe(1)
})

it('fila 37: Cancelar descarta los archivos preparados', async () => {
  vi.useFakeTimers()
  const { workshop, wrapper } = mountWorkshop({ files: [staged('a', 'listo.cbz', [{ chapter: '1', start: 0, count: 1 }])] })
  await settleImpact()
  await button(wrapper, 'Cancelar').trigger('click')
  expect(workshop.staged).toBeNull()
  expect(workshop.stagedFiles).toEqual([])
})

it('fila 38: muestra carga, informa el fallo de lista y permite reintentar', async () => {
  let rejectList
  let attempts = 0
  api.get.mockImplementation(path => {
    if (path === '/api/import/list') {
      attempts++
      if (attempts === 1) return new Promise((_, reject) => { rejectList = reject })
      return Promise.resolve([])
    }
    if (path === '/api/library' || path === '/api/mangadex/local_library') return Promise.resolve([])
    return Promise.resolve({})
  })
  const { workshop, wrapper } = mountWorkshop()
  await nextTick()
  expect(workshop.loading).toBe(true)
  rejectList(new Error('Lista sin conexión'))
  await flushPromises()
  expect(wrapper.text()).toContain('Lista sin conexión')
  await button(wrapper, 'Reintentar').trigger('click')
  await flushPromises()
  expect(attempts).toBe(2)
  expect(workshop.loading).toBe(false)
  expect(wrapper.text()).toContain('Aún no has importado nada.')
})

it('fila 45: aplica el perfil al formato, códec, calidad y resolución y previsualiza el tomo saneado', async () => {
  const { wrapper } = openModal({ chapters: [{ chapter: '2' }, { chapter: '10' }] })
  await modalTab(wrapper, 'Exportar Tomo')
  for (const chapter of ['2', '10']) await wrapper.findAll('.pick').find(row => row.text().includes(`Cap. ${chapter}`)).trigger('click')
  await wrapper.get('.tomo__form input[type="text"]').setValue('Obra: Tomo 1')
  const profile = wrapper.findAllComponents(Select).find(select => select.props('ariaLabel') === 'Perfil de exportación')
  profile.vm.$emit('update:modelValue', 'tablet')
  profile.vm.$emit('change', 'tablet')
  await nextTick()
  await flushPromises()
  expect(wrapper.findComponent(VolumeResultPreview).exists()).toBe(true)
  const preview = wrapper.get('.volume-result')
  expect(preview.text()).toContain('Obra Tomo 1.cbz')
  expect(preview.text()).toContain('WEBP · Calidad 85')
  expect(preview.text()).toContain('Resolución reducida a la mitad')
  await preview.get('summary').trigger('click')
  expect(preview.text()).toContain('2 · 10')
})

it('fila 46: filtra y ordena capítulos al encolar y libera selección y portada conservando ajustes', async () => {
  const { manga, wrapper } = openModal({ chapters: [{ chapter: '2' }, { chapter: '10' }, { chapter: '99' }] })
  await modalTab(wrapper, 'Exportar Tomo')
  for (const chapter of ['10', '2', '99']) await wrapper.findAll('.pick').find(row => row.text().includes(`Cap. ${chapter}`)).trigger('click')
  const profile = wrapper.findAllComponents(Select).find(select => select.props('ariaLabel') === 'Perfil de exportación')
  profile.vm.$emit('update:modelValue', 'tablet')
  profile.vm.$emit('change', 'tablet')
  await nextTick()
  vi.stubGlobal('FileReader', class {
    result = 'data:image/jpeg;base64,Y292ZXI='
    readAsDataURL() { this.onload?.() }
  })
  const cover = wrapper.get('input[type="file"][accept="image/*"]')
  Object.defineProperty(cover.element, 'files', { configurable: true, value: [new File(['cover'], 'cover.jpg', { type: 'image/jpeg' })] })
  await cover.trigger('change')
  await nextTick()
  manga.chapters = [{ chapter: '10' }, { chapter: '2' }]
  await wrapper.findAll('.exportbtn').find(item => item.text().includes('Exportar')).trigger('click')
  await flushPromises()
  const request = api.post.mock.calls.find(([path]) => path === '/api/export/start')
  expect(request[1]).toMatchObject({ chapters: ['2', '10'], codec: 'webp', quality: 85, downscale_half: true, cover_data: 'data:image/jpeg;base64,Y292ZXI=' })
  expect.soft(wrapper.get('.tomo__pick h4').text()).toContain('0 de 2')
  expect(wrapper.text()).toContain('Tablet ligero')
  expect(wrapper.text()).toContain('Resolución reducida a la mitad')
  expect.soft(wrapper.find('.tcov__pv').exists()).toBe(false)
})

const volumes = [
  { volume: '1', label: 'Obra: Tomo 1', known: true, complete: true, chapters: ['1'], missing: [], range: '1' },
  { volume: '2', label: 'Tomo 2', known: true, complete: false, chapters: ['2'], missing: ['3'], range: '2-3' },
  { volume: '3', label: 'Tomo 3', known: false, complete: false, chapters: [], missing: [], range: '' },
  { volume: '4', label: 'Tomo 4', known: true, complete: false, chapters: [], missing: [], range: '4' },
]

it('fila 47: Todos disponibles incluye incompletos exportables y Ninguno o un rango invertido no encolan', async () => {
  const wrapper = remember(mount(VolumeExportSelector, { props: { plan: volumes, titleId: 'obra' } }))
  await button(wrapper, 'Todos disponibles').trigger('click')
  expect(wrapper.findAll('.vol-export__row input').map(input => input.element.checked)).toEqual([true, true, false, false])
  await button(wrapper, 'Ninguno').trigger('click')
  expect(button(wrapper, 'Exportar 0').element.disabled).toBe(true)
  const ranges = wrapper.findAllComponents(Select)
  ranges[0].vm.$emit('update:modelValue', '2')
  ranges[1].vm.$emit('update:modelValue', '1')
  await nextTick()
  expect(button(wrapper, 'Seleccionar rango').element.disabled).toBe(true)
})

it('fila 48: informa cobertura parcial y contradictoria, previsualiza nombres y bloquea mientras exporta', async () => {
  const plan = [
    { ...volumes[1], label: 'Obra: Tomo/2', coveragePartial: true, sourceLabel: 'MangaUpdates', chapters: ['2'], complete: false },
    { ...volumes[0], volume: '5', label: 'Tomo 5?', conflict: true, alternativeChapters: ['8'], chapters: ['5'], complete: false },
  ]
  const wrapper = remember(mount(VolumeExportSelector, { props: { plan, titleId: 'obra', format: 'cbr' } }))
  await button(wrapper, 'Todos disponibles').trigger('click')
  expect(wrapper.text()).toContain('cobertura parcial')
  expect(wrapper.text()).toContain('datos contradictorios')
  expect(wrapper.find('.vol-export__footer').text()).toContain('2 capítulos')
  await wrapper.get('.vol-export__files summary').trigger('click')
  expect(wrapper.findAll('.vol-export__files li').map(item => item.text())).toEqual(['Obra Tomo2.cbr', 'Tomo 5.cbr'])
  await wrapper.setProps({ busy: true })
  expect(button(wrapper, 'Exportar 2').element.disabled).toBe(true)
  await wrapper.setProps({ busy: false })
  await button(wrapper, 'Exportar 2').trigger('click')
  expect(wrapper.emitted('export')[0][0]).toEqual({ volumes: ['2', '5'], excludePages: [], coverPerVolume: true })
})

it('fila 50: ofrece Cancelar en cola o ejecución, Reintentar en error o cancelación y Quitar al terminar', async () => {
  const { manga, wrapper } = openModal({ chapters: [{ chapter: '1' }] })
  manga.exports = {
    queued: { title: manga.current.id, volume_name: 'En cola', status: 'queued', progress: 0, total: 10 },
    running: { title: manga.current.id, volume_name: 'En curso', status: 'running', progress: 4, total: 10 },
    failed: { title: manga.current.id, volume_name: 'Fallido', status: 'error', error: 'falló' },
    cancelled: { title: manga.current.id, volume_name: 'Cancelado', status: 'cancelled' },
    done: { title: manga.current.id, volume_name: 'Terminado', status: 'done' },
  }
  await modalTab(wrapper, 'Exportar Tomo')
  const row = label => wrapper.findAll('.xjob').find(item => item.text().includes(label))
  expect(row('En cola').text()).toContain('Cancelar')
  expect(row('En curso').text()).toContain('Cancelar')
  expect(row('Fallido').text()).toContain('Reintentar')
  expect(row('Fallido').text()).toContain('Quitar')
  expect(row('Cancelado').text()).toContain('Reintentar')
  expect(row('Terminado').text()).toContain('Quitar')
  expect(row('Terminado').text()).toContain('Guardar en Tomos')
  await row('En cola').findAll('button').find(item => item.text().includes('Cancelar')).trigger('click')
  await row('Fallido').findAll('button').find(item => item.text().includes('Reintentar')).trigger('click')
  await row('Terminado').findAll('button').find(item => item.text().includes('Quitar')).trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/export/cancel/queued', {})
  expect(api.post).toHaveBeenCalledWith('/api/export/retry/failed', {})
  expect(api.del).toHaveBeenCalledWith('/api/export/task/done')
})

it('fila 51: cambia y revela la carpeta y ofrece conectar o desconectar Drive según el estado', async () => {
  const { manga, wrapper } = openModal({ chapters: [{ chapter: '1' }] })
  const browseCalls = []
  const get = api.get.getMockImplementation()
  api.get.mockImplementation(async path => {
    if (path.startsWith('/api/anime/browse?')) {
      browseCalls.push(path)
      return browseCalls.length === 1
        ? { path: '', win_path: '', parent: null, items: [{ path: '/exports/new', name: 'Nueva carpeta' }] }
        : { path: '/exports/new', win_path: 'D:\\Tomos nuevos', parent: '', items: [] }
    }
    if (path === '/api/drive/auth') return { auth_url: 'https://drive.test/auth' }
    return get(path)
  })
  const popup = vi.spyOn(window, 'open').mockImplementation(() => null)
  await modalTab(wrapper, 'Exportar Tomo')
  expect(wrapper.text()).toContain('D:\\Tomos')
  await button(wrapper, 'Cambiar destino').trigger('click')
  await flushPromises()
  await wrapper.get('.picker__item').trigger('click')
  await flushPromises()
  await wrapper.get('.picker__use').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/config/prefs', { export_dir: '/exports/new' })
  await button(wrapper, 'Abrir carpeta').trigger('click')
  expect(api.post).toHaveBeenCalledWith('/api/export/reveal', {})
  await button(wrapper, 'Conectar Google Drive').trigger('click')
  await flushPromises()
  expect(popup).toHaveBeenCalledWith('https://drive.test/auth', '_blank')
  manga.drive = { configured: true, connected: true, email: 'demo@example.com' }
  await nextTick()
  expect(wrapper.text()).toContain('Drive: demo@example.com')
  await button(wrapper, 'Desconectar').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/drive/disconnect', {})
  expect(button(wrapper, 'Conectar Google Drive').exists()).toBe(true)
})

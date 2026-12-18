// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, reactive, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  ui: null, manga: null, anime: null, media: null, subbatch: null,
  api: { post: vi.fn() }, retrySse: vi.fn(), setSseState: vi.fn(),
}))
vi.mock('@/stores/ui', () => ({ useUiStore: () => mocks.ui }))
vi.mock('@/stores/manga', () => ({ useMangaStore: () => mocks.manga }))
vi.mock('@/stores/anime', () => ({ useAnimeStore: () => mocks.anime }))
vi.mock('@/stores/media', () => ({ useMediaStore: () => mocks.media }))
vi.mock('@/stores/subbatch', () => ({ useSubBatchStore: () => mocks.subbatch }))
vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('@/lib/sse', async () => {
  const { ref } = await import('vue')
  const state = ref('up')
  mocks.setSseState = value => { state.value = value }
  return { retrySse: mocks.retrySse, sseState: state }
})
vi.mock('@/lib/viewMemory', () => ({ rememberedRef: (_key, initial) => ref(initial) }))
vi.mock('@/lib/useModal', () => ({ useModal: () => {} }))
vi.mock('@/lib/nativeBridge', () => ({ isNative: () => false, onMessage: () => () => {}, send: vi.fn() }))
vi.mock('@/components/subtitle/SubtitleReviewDialog.vue', () => ({ default: defineComponent({ template: '<div />' }) }))

import ActivityIndicator from '@/components/ui/ActivityIndicator.vue'
import ActivityDrawer from '@/components/ui/ActivityDrawer.vue'
import TaskProgress from '@/components/ui/TaskProgress.vue'
import TaskDetailDialog from '@/components/ui/TaskDetailDialog.vue'
import ActivityView from '@/views/ActivityView.vue'

const wrappers = []
const passthrough = defineComponent({ template: '<div><slot /></div>' })
const ErrorStub = defineComponent({ emits: ['retry'], template: '<div data-test="error-state"><button @click="$emit(\'retry\')">Reintentar</button></div>' })
function render(component, options = {}) {
  const wrapper = mount(component, { attachTo: document.body, ...options, global: { stubs: { Icon: true, ActivityCover: true, Spinner: true, EmptyState: true, ErrorState: ErrorStub, TaskProgress: true, Transition: passthrough, Teleport: true }, ...options.global } })
  wrappers.push(wrapper)
  return wrapper
}
function task(overrides = {}) { return { id: 'job-1', title: 'Manga Uno', label: 'Descarga capítulo 1', kind: 'download', status: 'running', pct: 40, mangaId: 'm1', ...overrides } }

beforeEach(() => {
  document.body.innerHTML = ''
  mocks.ui = reactive({ activityOpen: false, activityTab: 'active', activityTask: null, taskTarget: null, goto: vi.fn().mockResolvedValue() })
  mocks.manga = reactive({ activeCount: 1, aggregatePct: 40, historyTasks: [], liveTasks: [], normalizedTasks: [], processingGroups: [], historyGroups: [], cancelAnyTask: vi.fn(), clearActivityHistory: vi.fn(), hideFromHistory: vi.fn(), downloadExportFile: vi.fn(), retryExport: vi.fn().mockResolvedValue('new-export'), open: vi.fn().mockResolvedValue(), coverCache: {}, init: vi.fn().mockResolvedValue(), series: [] })
  mocks.anime = reactive({ library: [], loadLibrary: vi.fn().mockResolvedValue(), openDetail: vi.fn().mockResolvedValue() })
  mocks.media = reactive({ series: [], init: vi.fn().mockResolvedValue(), openDetail: vi.fn().mockResolvedValue() })
  mocks.subbatch = { reopen: vi.fn() }
  mocks.api.post.mockReset().mockResolvedValue({ batch_id: 'batch-new' })
  mocks.retrySse.mockReset()
  mocks.setSseState('up')
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
})
afterEach(() => { wrappers.splice(0).forEach(w => w.unmount()); vi.unstubAllGlobals(); document.body.innerHTML = '' })

it('filas 54–55: indicador refleja actividad/error y el cajón se cierra, navega y reintenta', async () => {
  mocks.manga.liveTasks = [task({ status: 'error' })]
  mocks.manga.historyTasks = [task({ status: 'done' })]
  const indicator = render(ActivityIndicator)
  expect(indicator.get('button').classes()).toContain('is-error')
  expect(indicator.get('.ai__count').text()).toBe('1')
  await indicator.get('button').trigger('click')
  expect(mocks.ui.activityOpen).toBe(true)

  mocks.manga.processingGroups = [{ mangaId: 'm1', title: 'Manga Uno', pct: 40, tasks: [task()], anyError: false }]
  const drawer = render(ActivityDrawer)
  expect(drawer.get('[role="dialog"]').text()).toContain('Manga Uno')
  await drawer.get('.adr__x').trigger('click')
  expect(mocks.ui.activityOpen).toBe(false)
  mocks.ui.activityOpen = true; await nextTick()
  await drawer.get('.adr__scrim').trigger('click')
  expect(mocks.ui.activityOpen).toBe(false)
  mocks.ui.activityOpen = true; mocks.setSseState('down'); await nextTick()
  await drawer.get('.adr__warn button').trigger('click')
  expect(mocks.retrySse).toHaveBeenCalledOnce()
  await drawer.get('.adr__link').trigger('click')
  expect(mocks.ui.activityTab).toBe('active')
  expect(mocks.ui.goto).toHaveBeenCalledWith('activity')
})

it('filas 57–58: filtra por título, reintenta desconexión y expone progreso accesible acotado', async () => {
  const t = task()
  mocks.manga.processingGroups = [{ mangaId: 'm1', title: 'Manga Uno', pct: 40, tasks: [t] }, { mangaId: 'm2', title: 'Otro', pct: 10, tasks: [task({ id: 'job-2', title: 'Otro' })] }]
  const view = render(ActivityView)
  await view.get('input[type="search"]').setValue('MANGA')
  expect(view.findAll('.card')).toHaveLength(1)
  expect(view.text()).toContain('Manga Uno')
  await view.get('input[type="search"]').setValue('')
  mocks.setSseState('down'); mocks.manga.processingGroups = []; await nextTick()
  expect(view.text()).toContain('desconectada')
  await view.get('[data-test="error-state"] button').trigger('click')
  expect(mocks.retrySse).toHaveBeenCalledOnce()
  const bar = render(TaskProgress, { props: { value: 140, label: 'Trabajo' } })
  expect(bar.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('100')
  expect(render(TaskProgress, { props: { value: NaN, indeterminate: true, state: 'paused' } }).get('[role="progressbar"]').attributes('aria-valuenow')).toBeUndefined()
})

it('filas 59–61: detalle normalizado, cancelación permitida, reintento y acciones del historial', async () => {
  mocks.manga.normalizedTasks = [task({ id: 'job-1', status: 'error', error: 'falló', outcome: { total: 3, completed: 1, unit: 'episodios', retry: 'pending' }, batchId: 'batch-1', canCancel: false })]
  mocks.ui.activityTask = mocks.manga.normalizedTasks[0]
  const detail = render(TaskDetailDialog)
  expect(detail.text()).toContain('1 de 3 episodios completados')
  expect(detail.text()).toContain('Detalles técnicos')
  expect(detail.findAll('button').some(b => b.attributes('data-tip') === 'Cancelar')).toBe(false)
  await detail.findAll('button').find(b => b.text().includes('Reintentar solo pendientes')).trigger('click')
  expect(mocks.api.post).toHaveBeenCalledWith('/api/subtitle/batch/batch-1/retry', {})
  expect(mocks.subbatch.reopen).toHaveBeenCalledWith('batch-new', 'Manga Uno')

  mocks.manga.historyTasks = [task({ id: 'export-1', kind: 'export', file: '/tmp/book.cbz', status: 'done' }), task({ id: 'other', kind: 'download', status: 'done' })]
  mocks.manga.historyGroups = [{ mangaId: 'm1', title: 'Manga Uno', tasks: mocks.manga.historyTasks }]
  mocks.ui.activityTab = 'history'; await nextTick()
  const view = render(ActivityView)
  expect(view.findAll('[data-tip="Descargar tomo"]')).toHaveLength(1)
  await view.get('[data-tip="Descargar tomo"]').trigger('click')
  await view.get('[data-tip="Quitar del historial"]').trigger('click')
  await view.get('.act__clear').trigger('click')
  expect(mocks.manga.downloadExportFile).toHaveBeenCalledWith('export-1')
  expect(mocks.manga.hideFromHistory).toHaveBeenCalledWith('export-1')
  expect(mocks.manga.clearActivityHistory).toHaveBeenCalledOnce()
})

it('filas 62–64: detalle técnico, episodio desde biblioteca y descarta respuesta de otro trabajo', async () => {
  const broken = task({ status: 'error', animeId: 'anime-1', episode: 4, error: 'trace' })
  mocks.ui.activityTask = broken
  mocks.anime.library = [{ id: 'anime-1', episodes: [{ num: 4 }] }]
  const detail = render(TaskDetailDialog)
  expect(detail.text()).toContain('trace')
  await detail.findAll('button').find(b => b.text().includes('Ir al episodio 4')).trigger('click')
  await flushPromises()
  expect(mocks.anime.openDetail).toHaveBeenCalledWith(mocks.anime.library[0])
  expect(mocks.ui.taskTarget).toMatchObject({ episode: 4, view: 'anime', id: 'anime-1' })

  let finish
  mocks.ui.activityTask = task({ id: 'retry-old', outcome: { retry: 'pending' }, batchId: 'b-old' })
  mocks.api.post.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const retry = render(TaskDetailDialog)
  await retry.findAll('button').find(b => b.text().includes('Reintentar')).trigger('click')
  mocks.ui.activityTask = task({ id: 'new-open-task' }); await nextTick()
  finish({ batch_id: 'should-not-open' }); await flushPromises()
  expect(mocks.ui.activityTask.id).toBe('new-open-task')
  expect(mocks.subbatch.reopen).not.toHaveBeenCalledWith('should-not-open', expect.anything())
})

it('fila 56: el pie abre Historial y Ver todo vuelve a En proceso', async () => {
  mocks.ui.activityOpen = true
  mocks.manga.historyTasks = [task({ status: 'done' })]
  const drawer = render(ActivityDrawer)
  await drawer.get('.adr__histlink').trigger('click')
  expect(mocks.ui.goto).toHaveBeenCalledWith('activity')
  expect(mocks.ui.activityTab).toBe('history')
  await drawer.get('.adr__link').trigger('click')
  expect(mocks.ui.activityTab).toBe('active')
})

it('fila 59: detalle, lote y cancelación limitada al trabajo permitido', async () => {
  mocks.ui.activityOpen = true
  const job = task({ batchId: 'batch' })
  mocks.manga.processingGroups = [{ mangaId: 'm1', title: job.title, pct: 40, tasks: [job, task({ id: 'fixed', canCancel: false })] }]
  const drawer = render(ActivityDrawer)
  expect(drawer.findAll('[data-tip="Cancelar"]')).toHaveLength(1)
  await drawer.get('[data-tip="Cancelar"]').trigger('click')
  expect(mocks.manga.cancelAnyTask).toHaveBeenCalledWith(job)
  await drawer.get('[aria-label="Ver detalle del trabajo"]').trigger('click')
  expect(mocks.ui.activityTask).toEqual(job)
  expect(mocks.ui.activityOpen).toBe(false)
  mocks.ui.activityOpen = true
  await nextTick()
  await drawer.get('.row__label--link').trigger('click')
  expect(mocks.subbatch.reopen).toHaveBeenCalledWith('batch', job.title)
  expect(mocks.ui.activityOpen).toBe(false)
})

it('fila 62: abre la revisión guardada y el flujo del lote y permite cerrar desde el fondo', async () => {
  const job = task({ reviewId: 'rv', batchId: 'b', outcome: { completed: 1, total: 3, unit: 'episodios', failed: ['E4'] } })
  mocks.ui.activityTask = job
  const detail = render(TaskDetailDialog)
  expect(detail.get('.task-detail__summary').text()).toContain('2 pendientes')
  expect(detail.get('li').text()).toBe('E4')
  await detail.get('.task-detail-overlay').trigger('click')
  expect(mocks.ui.activityTask).toBeNull()
  mocks.ui.activityTask = job
  await nextTick()
  await detail.findAll('button').find(b => b.text().includes('Revisar subtítulos')).trigger('click')
  expect(detail.find('[job="rv"]').exists()).toBe(true)
  await detail.findAll('button').find(b => b.text().includes('Ver episodios')).trigger('click')
  expect(mocks.subbatch.reopen).toHaveBeenCalledWith('b', job.title)
  expect(mocks.ui.activityTask).toBeNull()
})

it('fila 63: conserva el destino de capítulo y localiza el episodio del lote tras recargar', async () => {
  mocks.ui.activityTask = task({ status: 'error', chapter: 8 })
  mocks.manga.current = { id: 'm1' }
  const detail = render(TaskDetailDialog)
  await detail.get('footer button').trigger('click')
  await flushPromises()
  expect(mocks.ui.taskTarget).toMatchObject({ view: 'manga', id: 'm1', chapter: 8 })
  const ep = { seriesId: 15, episodeId: 21, season: 2, episode: 3 }
  mocks.ui.activityTask = task({ id: 'other', batchId: 'series', outcome: { failedEpisodes: [ep] } })
  await nextTick()
  await detail.get('footer button').trigger('click')
  await flushPromises()
  expect(mocks.media.init).toHaveBeenCalledOnce()
  expect(detail.get('[role=alert]').text()).toContain('ya no está')
  mocks.media.series = [{ id: 15 }]
  await detail.get('footer button').trigger('click')
  await flushPromises()
  expect(mocks.ui.taskTarget).toMatchObject({ ...ep, id: 15, view: 'media' })
})

it('fila 64: impide duplicar la exportación y deja reintentar cuando falla', async () => {
  let finish
  mocks.manga.retryExport.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  mocks.ui.activityTask = task({ outcome: { retry: 'export' } })
  const detail = render(TaskDetailDialog)
  await detail.get('footer button').trigger('click')
  expect(detail.get('footer button').element.disabled).toBe(true)
  finish(null)
  await flushPromises()
  expect(detail.get('[role=alert]').text()).toContain('No se pudo')
  await detail.get('footer button').trigger('click')
  await flushPromises()
  expect(mocks.manga.retryExport).toHaveBeenCalledTimes(2)
  expect(mocks.ui.activityTask).toBeNull()
})

it('pliega la cola y mantiene visibles los trabajos en curso en ambas vistas', async () => {
  mocks.ui.activityOpen = true
  mocks.manga.processingGroups = [{ mangaId: 'm', title: 'Manga', tasks: [
    task(), task({ id: 'queued', status: 'queued' }),
  ] }]
  for (const component of [ActivityDrawer, ActivityView]) {
    const view = render(component)
    expect(view.findAll('.row')).toHaveLength(1)
    await view.get('.queue-toggle').trigger('click')
    expect(view.findAll('.row')).toHaveLength(2)
    await view.get('.queue-toggle').trigger('click')
    expect(view.findAll('.row')).toHaveLength(1)
  }
})

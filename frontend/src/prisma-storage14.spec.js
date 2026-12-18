// @vitest-environment happy-dom
import { nextTick, reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/stores/ui', () => ({ useUiStore: vi.fn() }))
vi.mock('@/stores/manga', () => ({ useMangaStore: vi.fn() }))
vi.mock('@/stores/anime', () => ({ useAnimeStore: vi.fn() }))
vi.mock('@/stores/settings', () => ({ useSettingsStore: vi.fn() }))

import { api } from '@/lib/api'
import { useUiStore } from '@/stores/ui'
import { useMangaStore } from '@/stores/manga'
import { useAnimeStore } from '@/stores/anime'
import { useSettingsStore } from '@/stores/settings'
import MangaRootsCard from '@/components/settings/MangaRootsCard.vue'
import StorageCleanup from '@/components/settings/StorageCleanup.vue'
import SettingsView from '@/views/SettingsView.vue'
import { useRootsStore } from '@/stores/roots'

const wrappers = []
const roots = [
  { id: 'c', label: 'C:', manga: 'C:\\Manga', online: true, removable: false, free: 40, total: 100 },
  { id: 'd', label: 'D:', manga: 'D:\\Manga', online: true, removable: true, free: 20, total: 100 },
  { id: 'e', label: 'E:', manga: 'E:\\Manga', online: false, removable: true, free: 0, total: 0 },
]

beforeEach(() => {
  vi.clearAllMocks()
  api.get.mockReset()
  api.post.mockReset()
  setActivePinia(createPinia())
  api.get.mockResolvedValue({ roots, active: 'c' })
  api.post.mockResolvedValue({})
})

function track(wrapper) { wrappers.push(wrapper); return wrapper }
function button(wrapper, label) {
  const found = wrapper.findAll('button').find(item => item.text().trim() === label)
  if (!found) throw new Error(`No se encontró el botón ${label}`)
  return found
}

it('filas 46–47: añade la ruta Windows elegida, ignora la vacía y limita acciones según disco y busy', async () => {
  const pinia = createPinia(); setActivePinia(pinia)
  useUiStore.mockReturnValue({ toast: vi.fn(), confirm: vi.fn(async () => true) })
  const wrapper = track(mount(MangaRootsCard, { global: { plugins: [pinia], stubs: {
    Icon: true, Spinner: true, FolderPicker: { props: ['open'], emits: ['pick'], template: '<button v-if="open" @click="$emit(\'pick\', {path:\'/mnt/d/Manga\',win:\'D:\\\\Manga\'})">Elegir carpeta</button>' },
  } } }))
  await flushPromises()
  expect(wrapper.text()).toContain('Disco no disponible')
  expect(wrapper.text()).toContain('40 B libres')
  expect(wrapper.findAll('.rts__row')[0].findAll('button')).toHaveLength(0)
  expect(wrapper.findAll('.rts__row')[1].findAll('button')).toHaveLength(2)
  const rootStore = useRootsStore(pinia)
  rootStore.busy = true
  await flushPromises()
  expect(wrapper.findAll('.rts__row')[1].findAll('button')[1].element.disabled).toBe(true)
  rootStore.busy = false
  await nextTick()
  expect(wrapper.findAll('button').some(el => el.text().trim() === 'Usar' && el.element.closest('li')?.textContent.includes('D:'))).toBe(true)
  expect(wrapper.findAll('button').some(el => el.element.closest('li')?.textContent.includes('E:') && el.text().trim() === 'Usar')).toBe(false)
  const add = wrapper.find('.rts__add'); await add.trigger('click')
  await wrapper.get('.rts__new button').trigger('click')
  await wrapper.findAll('button').find(el => el.text() === 'Elegir carpeta').trigger('click')
  await flushPromises()
  await wrapper.get('.rts__new button.rts__btn--go').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/roots/add', { manga: 'D:\\Manga', label: '' })
  await wrapper.find('.rts__add').trigger('click')
  await wrapper.get('.rts__new input').setValue('  ')
  expect(wrapper.get('.rts__new button.rts__btn--go').element.disabled).toBe(true)
  expect(api.post).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})

it('filas 49–50: combina filtros de tipo y disco y mueve desde ubicaciones disponibles filtradas', async () => {
  const ui = reactive({ tabs: { set: 'almacenamiento' }, hiddenModeActive: false, hiddenConfigured: false,
    confirm: vi.fn(async () => true), toast: vi.fn(), setTab: vi.fn(), goto: vi.fn(), refreshHiddenStatus: vi.fn(), setHiddenCode: vi.fn(), toggleHiddenMode: vi.fn() })
  const manga = reactive({ animeMoves:{}, models: {}, modelsColor: {}, activeModel: '', eco: false, qaMode: false, qaSize: vi.fn(async () => ({bytes:0,flags:0})), loadModels: vi.fn(), loadDestinations: vi.fn(), qaClear: vi.fn(), setModel: vi.fn(), setEco: vi.fn(), toggleQa: vi.fn(), drive: {connected:false,email:''}, webdav: {localUrl:'',phoneUrl:''}, connectDrive: vi.fn(), disconnectDrive: vi.fn() })
  const anime = reactive({ dlSettings: {download_path:'',qbt_default:''}, qbt: {connected:false,version:'',url:'',username:'',password:''}, loadDlSettings: vi.fn(), checkQbt: vi.fn(), saveDlPath: vi.fn(), configureQbt: vi.fn(), loadLibrary: vi.fn() })
  const settings = reactive({ keyGroups: [], keysLoading:false, keysSaving:false, sync:{remote_set:false,pat_set:false,last_saved_at:0,auto:true,auto_last_error:'',identity:''}, syncBusy:'', loadKeys:vi.fn(), loadSyncStatus:vi.fn() })
  useUiStore.mockReturnValue(ui); useMangaStore.mockReturnValue(manga); useAnimeStore.mockReturnValue(anime); useSettingsStore.mockReturnValue(settings)
  api.get.mockResolvedValue({ totals:{original:30,upscaled:0,anime:50,cache_total:0}, roots:[{id:'offline',label:'E:',online:false},{id:'unknown',label:'F:',online:true,total:0}], series:[
    {anime_id:'9',name:'Anime de prueba',kind:'anime',episodes:2,locations:[{path:'C:/a',drive:{id:'c',label:'C:'},available:true,bytes:10,shared_with:[{title:'Otra serie'}]},{path:'D:/a',drive:{id:'d',label:'D:'},available:false,bytes:20}]},
    {name:'Manga de prueba',kind:'manga',original_bytes:30,locations:[{path:'C:/m',drive:{id:'c',label:'C:'},available:true,bytes:30}]},
  ] })
  const wrapper = track(mount(SettingsView, { global: { stubs: { Icon:true, Spinner:true, SubStyleCard:true, MangaRootsCard:true, HealthCard:true, NovelSourcesCard:true, FolderPicker:true, Select:true, EmptyState:true, ErrorState:{props:['detail'],template:'<div class="error-stub">{{ detail }}</div>'}, AnimeRelocationModal:{name:'AnimeRelocationModal',props:['open','anime','initialSources'],template:'<div class="move-stub" />'} } } }))
  await flushPromises()
  api.get.mockRejectedValueOnce(new Error('resumen temporalmente no disponible'))
  await wrapper.get('.stg__refresh').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('resumen temporalmente no disponible')
  expect(wrapper.text()).toContain('Anime de prueba')
  expect(wrapper.text()).toContain('Unidad no disponible')
  expect(wrapper.text()).toContain('Capacidad no disponible')
  expect(wrapper.text()).toContain('Repartida entre discos')
  expect(wrapper.text()).toContain('Carpeta compartida con Otra serie')
  await wrapper.get('[aria-label="Filtrar por disco"] button:nth-child(3)').trigger('click')
  await wrapper.findAll('.stg__filters')[0].findAll('button')[2].trigger('click')
  expect(wrapper.findAll('.stg__row')).toHaveLength(1)
  expect(wrapper.find('.stg__row').text()).toContain('Anime de prueba')
  await wrapper.findAll('.stg__filters')[0].findAll('button')[1].trigger('click')
  expect(wrapper.findAll('.stg__row')).toHaveLength(0)
  await wrapper.get('[aria-label="Filtrar por disco"] button:nth-child(1)').trigger('click')
  await wrapper.findAll('.stg__filters')[0].findAll('button')[2].trigger('click')
  expect(wrapper.findAll('.stg__row')).toHaveLength(1)
  await wrapper.get('[aria-label="Mover Anime de prueba"]').trigger('click')
  expect(wrapper.findComponent({name:'AnimeRelocationModal'}).props('initialSources')).toEqual([])
  const loads = api.get.mock.calls.filter(([path]) => path === '/api/storage/summary').length
  manga.animeMoves['9'] = {state:'done'}
  await flushPromises()
  expect(api.get.mock.calls.filter(([path]) => path === '/api/storage/summary')).toHaveLength(loads + 1)
  wrapper.unmount()
})

describe('filas 51–53: limpieza segura', () => {
  it('omite categorías vacías, procesa en secuencia, valida resultados y permite reintento', async () => {
    let finishFirst
    api.post.mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve }))
      .mockResolvedValueOnce({ ok: true, freed: 0 })
      .mockResolvedValueOnce({ ok: false, freed: 5 })
      .mockRejectedValueOnce(new Error('falló la red'))
    const wrapper = track(mount(StorageCleanup, { props: { totals:{image_cache:0,stream_cache:20,export_orphan:30} } }))
    const checks = wrapper.findAll('input[type=checkbox]')
    expect(checks[0].element.disabled).toBe(true)
    await checks[1].setValue(true); await checks[2].setValue(true)
    expect(wrapper.text()).toContain('hasta 50 B')
    await button(wrapper, 'Limpiar 2 categorías').trigger('click')
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(wrapper.findAll('input').every(el => el.element.disabled)).toBe(true)
    finishFirst({ok:true,freed:12})
    await flushPromises()
    expect(api.post).toHaveBeenCalledTimes(2)
    expect(api.post.mock.calls.map(([, body]) => body.target)).toEqual(['stream_cache','export_temp'])
    expect(wrapper.text()).toContain('12 B')
    expect(wrapper.emitted('finished')).toHaveLength(1)
    await checks[1].setValue(false); await checks[2].setValue(false); await checks[1].setValue(true)
    await button(wrapper, 'Limpiar 1 categoría').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('5 B')
    expect(wrapper.text()).toContain('No se pudieron retirar todos')
    await checks[1].setValue(false); await checks[2].setValue(true)
    await button(wrapper, 'Limpiar 1 categoría').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('falló la red')
    expect(wrapper.emitted('finished')).toHaveLength(3)
    wrapper.unmount()
  })

  it('registra ok falso y rechaza freed inválido o negativo sin detener categorías posteriores', async () => {
    api.post.mockResolvedValueOnce({ok:false,freed:1}).mockResolvedValueOnce({ok:true,freed:NaN}).mockResolvedValueOnce({ok:true,freed:-1})
    const wrapper = track(mount(StorageCleanup, { props:{totals:{image_cache:1,stream_cache:2,export_orphan:3}} }))
    for (const input of wrapper.findAll('input')) await input.setValue(true)
    await button(wrapper, 'Limpiar 3 categorías').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledTimes(3)
    expect(wrapper.text()).toContain('no confirmó')
    expect(wrapper.findAll('[role="alert"]')).toHaveLength(3)
    expect(wrapper.emitted('finished')).toHaveLength(1)
    wrapper.unmount()
  })
})

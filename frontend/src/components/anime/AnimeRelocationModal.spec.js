// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { useUiStore } from '@/stores/ui'
import AnimeRelocationModal from './AnimeRelocationModal.vue'
import FolderPicker from '@/components/ui/FolderPicker.vue'
import { useMangaStore } from '@/stores/manga'
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })

afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = '' })

function setup(job = null, initialSources = []) {
  const pinia = createPinia(); setActivePinia(pinia)
  vi.spyOn(api, 'get').mockImplementation(async path => {
    if (path.endsWith('/jobs')) return job ? [job] : []
    return [{ path: '/disk/a', win: 'C:\\Show', available: true, episodes: 3, bytes: 400 },
      { path: '/disk/b', win: 'E:\\Show', available: true, episodes: 2, bytes: 300 }]
  })
  return mount(AnimeRelocationModal, { props: { open: true, anime: { id: '42', title: 'Show' }, initialSources },
    attachTo: document.body, global: { plugins: [pinia], stubs: { Teleport: true } } })
}

it('preselecciona solo las carpetas del disco filtrado', async () => {
  const wrapper = setup(null, ['/disk/b']); await flushPromises()
  expect(wrapper.findAll('input[type="checkbox"]').map(input => input.element.checked)).toEqual([false, true])
  wrapper.unmount()
})

it('prepara únicamente el origen elegido y pide confirmar el torrent compartido', async () => {
  const wrapper = setup(); await flushPromises()
  await wrapper.findAll('input[type="checkbox"]')[1].setValue(false)
  wrapper.findComponent(FolderPicker).vm.$emit('pick', { path: '/new', win: 'D:\\Anime' })
  await flushPromises()
  const post = vi.spyOn(api, 'post').mockImplementation(async path => path.endsWith('/plans')
    ? { plan_id: 'p', bytes: 400, locations: [{ source: '/disk/a', destination: '/new/Show' }],
      excluded: [], torrents: { hash: { series: [{ id: '42', title: 'Show' }, { id: '7', title: 'Other' }] } } }
    : { job_id: 'j', anime_id: '42', state: 'queued' })
  await wrapper.find('[data-action="prepare"]').trigger('click'); await flushPromises()
  expect(post.mock.calls[0][1]).toEqual({ anime_id: '42', sources: ['/disk/a'], destination: '/new' })
  const confirm = vi.spyOn(useUiStore(), 'confirm').mockResolvedValue(false)
  await wrapper.find('[data-action="start"]').trigger('click'); await flushPromises()
  expect(post).toHaveBeenCalledTimes(1)
  expect(confirm.mock.calls[0][0].body).toContain('Other')
  confirm.mockResolvedValue(true)
  await wrapper.find('[data-action="start"]').trigger('click'); await flushPromises()
  expect(post.mock.calls[1][1]).toEqual({ confirmed_hashes: ['hash'] })
  wrapper.unmount()
})

it('recupera el trabajo al abrir y no permite cancelar la publicación', async () => {
  const wrapper = setup({ job_id: 'j', anime_id: '42', state: 'publishing', bytes: 400, copied_bytes: 400 })
  await flushPromises()
  expect(wrapper.text()).toContain('Registrando nuevas ubicaciones')
  expect(wrapper.find('[data-action="cancel"]').exists()).toBe(false)
  await wrapper.find('[aria-label="Cerrar traslado"]').trigger('click')
  expect(wrapper.emitted('update:open')[0]).toEqual([false])
  wrapper.unmount()
})

it('limpieza pendiente no se presenta como completado', async () => {
  const wrapper = setup({ job_id: 'j', anime_id: '42', state: 'cleanup_pending', remaining_bytes: 100 })
  await flushPromises()
  expect(wrapper.text()).toContain('Limpieza pendiente')
  expect(wrapper.text()).not.toContain('Traslado completado')
  expect(wrapper.find('[data-action="retry"]').exists()).toBe(true)
  wrapper.unmount()
})

it('el snapshot compartido actualiza el modal y no ofrece cancelar una recuperación', async () => {
  const wrapper = setup({ job_id: 'j', anime_id: '42', state: 'queued' })
  await flushPromises()
  useMangaStore().animeMoves.j = { job_id: 'j', anime_id: '42', title: 'Show', state: 'queued', can_cancel: false }
  await flushPromises()
  expect(wrapper.find('[data-action="cancel"]').exists()).toBe(false)
  useMangaStore().animeMoves.j = { job_id: 'j', anime_id: '42', title: 'Show', state: 'recovery_required', error: 'Destino incierto' }
  await flushPromises()
  expect(wrapper.text()).toContain('Destino incierto')
  const task = useMangaStore().normalizedTasks.find(task => task.id === 'j')
  expect(task.status).toBe('error')
  expect(task.canCancel).toBe(false)
  useMangaStore().animeMoves.j = { job_id: 'j', anime_id: '42', title: 'Show', state: 'done' }
  await flushPromises()
  useMangaStore().animeMoves = {}
  await flushPromises()
  expect(wrapper.text()).toContain('Traslado completado')
  wrapper.unmount()
})

it('descarta un plan pendiente al cambiar de ficha', async () => {
  const wrapper = setup(); await flushPromises()
  let finish
  vi.spyOn(api, 'post').mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  wrapper.findComponent(FolderPicker).vm.$emit('pick', { path: '/new' })
  await flushPromises()
  await wrapper.get('[data-action="prepare"]').trigger('click')
  await wrapper.setProps({ anime: { id: '43', title: 'Otra' } })
  finish({ plan_id: 'anterior', bytes: 400, locations: [] }); await flushPromises()
  expect(wrapper.find('[data-action="start"]').exists()).toBe(false)
  expect(wrapper.get('[data-action="prepare"]').element.disabled).toBe(true)
  wrapper.unmount()
})

it.each([['copying', 'cancel'], ['error', 'retry']])('gestiona %s y permite otro traslado', async (state, action) => {
  const job = { job_id: 'j', anime_id: '42', state }
  const wrapper = setup(job); await flushPromises()
  const post = vi.spyOn(api, 'post').mockResolvedValue({ ...job, state: 'cancelled' })
  await wrapper.get('[data-action="' + action + '"]').trigger('click'); await flushPromises()
  expect(post.mock.calls[0][0]).toMatch(new RegExp('/jobs/j/' + action + '$'))
  await wrapper.findAll('button').find(b => b.text() === 'Otro traslado').trigger('click')
  await flushPromises()
  expect(wrapper.find('[data-action="prepare"]').exists()).toBe(true)
  wrapper.unmount()
})

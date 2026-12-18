// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))

import { api } from '@/lib/api'
import { useMediaStore } from '@/stores/media'
import { useMediaBatchStore } from '@/stores/mediaBatch'
import { useUiStore } from '@/stores/ui'
import ReleasePicker from '@/views/media/ReleasePicker.vue'
import MediaSchedule from '@/views/media/MediaSchedule.vue'
import MediaHistory from '@/views/media/MediaHistory.vue'
import MediaQueue from '@/components/media/MediaQueue.vue'

const mounted = []
let pinia
function stores() {
  pinia = createPinia()
  setActivePinia(pinia)
  return { media: useMediaStore(pinia), ui: useUiStore(pinia), batches: useMediaBatchStore(pinia) }
}
function render(component, options = {}) {
  const wrapper = mount(component, { ...options, global: { plugins: [pinia], ...(options.global || {}) } })
  mounted.push(wrapper)
  return wrapper
}
function button(wrapper, label) {
  const found = wrapper.findAll('button').find(el => el.text().replace(/\s+/g, ' ').trim() === label)
  if (!found) throw new Error(`No se encontró el botón «${label}»`)
  return found
}

beforeEach(() => {
  stores()
  api.get.mockReset().mockResolvedValue({})
  api.post.mockReset().mockResolvedValue({})
})
afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount())
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('paridad pendiente de Cine · Prisma PC', () => {
  it('fila 22: filtra releases sin seeders y vuelve a consultar desde el selector', async () => {
    api.get.mockResolvedValueOnce({ releases: [
      { guid: 'alive', title: 'Release disponible', seeders: 4 },
      { guid: 'dead', title: 'Release sin seeds', seeders: 0 },
    ], indexers_down: [{ name: 'Indexer caído' }] }).mockResolvedValueOnce({
      releases: [], via_prowlarr: true,
    })
    const wrapper = render(ReleasePicker, { props: { kind: 'episode', id: 22 } })
    await flushPromises()
    expect(wrapper.text()).toContain('Indexer caído no responde')
    expect(wrapper.text()).toContain('2 de 2')
    await wrapper.get('input[type="checkbox"]').setValue(true)
    expect(wrapper.text()).toContain('1 de 2')
    expect(wrapper.text()).toContain('Release disponible')
    expect(wrapper.text()).not.toContain('Release sin seeds')
    await button(wrapper, 'Buscar de nuevo').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith(expect.stringContaining('/api/media/releases?'))
    expect(wrapper.text()).toContain('Prowlarr')
    expect(wrapper.text()).toContain('Sin torrents')
  })

  it('fila 23: descarga un release con el objetivo y entrega los paquetes al selector de archivos', async () => {
    api.get.mockResolvedValue({ releases: [
      { guid: 'one', title: 'Episodio elegido', download_url: 'https://indexer/one', indexer_id: 3, via: 'sonarr' },
      { guid: 'pack', title: 'Paquete', selection_token: 'token-1' },
    ] })
    const { ui, batches } = stores()
    const toast = vi.spyOn(ui, 'toast')
    const openBatch = vi.spyOn(batches, 'openBatchSelector')
    const close = vi.fn(), grabbed = vi.fn()
    const wrapper = render(ReleasePicker, { props: { kind: 'episode', id: 23, season: 2, query: 'Serie' }, attrs: { onClose: close, onGrabbed: grabbed } })
    await flushPromises()
    await wrapper.findAll('button').find(el => el.text().includes('Descargar')).trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/media/releases/grab', expect.objectContaining({
      kind: 'series', id: 23, guid: 'one', indexer_id: 3, via: 'sonarr',
    }))
    expect(toast).toHaveBeenCalledWith('Enviado a descargar ✓', 'ok')
    expect(grabbed).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    await wrapper.findAll('button').find(el => el.text().includes('Elegir archivos')).trigger('click')
    expect(openBatch).toHaveBeenCalledWith(expect.objectContaining({ selection_token: 'token-1' }))
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('fila 24: cambia ventanas de estrenos, muestra estados mixtos y abre la ficha seleccionada', async () => {
    const now = Date.now() / 1000
    const { media } = stores()
    media.agendaLoaded = false
    api.get.mockResolvedValue({ items: [
      { id: 'past', kind: 'series', series_id: 4, title: 'Episodio pasado', ts: now - 86400, event: 'Episodio', season: 1, num: 2 },
      { id: 'movie', kind: 'movie', movie_id: 9, title: 'Película anunciada', day: new Date(Date.now() + 86400000).toISOString().slice(0, 10), event: 'Película', have: true },
    ], errors: { Sonarr: 'offline' } })
    const open = vi.spyOn(media, 'openById').mockImplementation(() => {})
    const wrapper = render(MediaSchedule)
    await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith('/api/media/agenda?back=7&days=31')
    expect(wrapper.text()).toContain('Sonarr no respondió')
    expect(wrapper.text()).toContain('No lo tienes')
    expect(wrapper.text()).toContain('En disco')
    expect(wrapper.text()).toContain('Película anunciada')
    await button(wrapper, 'Esta semana').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith('/api/media/agenda?back=2&days=7')
    await wrapper.findAll('.row').find(el => el.text().includes('Película anunciada')).trigger('click')
    expect(open).toHaveBeenCalledWith('movie', 9)
  })

  it('fila 25: separa Visto y Bajado, agrupa episodios de la tanda y abre la serie', async () => {
    const now = Math.floor(Date.now() / 1000)
    const { media } = stores()
    api.get.mockResolvedValue({ watched: [
      { id: 1, at: now, kind: 'series', series_id: 5, season: 1, num: 2, title: 'Serie vista', watched: false, pos: 120 },
      { id: 2, at: now - 20, kind: 'series', series_id: 5, season: 1, num: 1, title: 'Serie vista', watched: true },
      { id: 3, at: now - 40, kind: 'series', series_id: 5, season: 2, num: 1, title: 'Serie vista', watched: true },
    ], grabs: [{ id: 8, at: now, event: 'Importado', title: 'Release descargado', quality: '1080p' }] })
    const open = vi.spyOn(media, 'openById').mockImplementation(() => {})
    const wrapper = render(MediaHistory)
    await flushPromises()
    expect(wrapper.text()).toContain('T1 · Episodios 1-2')
    expect(wrapper.text()).toContain('a medias')
    expect(wrapper.findAll('.row')).toHaveLength(2)
    await wrapper.findAll('.row').find(el => el.text().includes('Episodios 1-2')).trigger('click')
    expect(open).toHaveBeenCalledWith('series', 5)
    await wrapper.findAll('button').find(el => el.text().includes('Bajado')).trigger('click')
    expect(wrapper.text()).toContain('Release descargado')
    expect(wrapper.text()).toContain('Importado')
    expect(wrapper.find('.row').classes()).toContain('is-static')
  })

  it('fila 26: presenta estados y progreso indeterminado, avisa de un servicio parcial y reintenta errores', async () => {
    api.get.mockRejectedValueOnce({ body: 'Radarr no disponible' }).mockResolvedValueOnce({
      items: [
        { id: 1, app: 'sonarr', title: 'Bajando', release: 'r1', status: 'downloading', pct: 25 },
        { id: 2, app: 'radarr', title: 'Importación', release: 'r2', state: 'importBlocked', pct: null },
        { id: 3, app: 'sonarr', title: 'Pausada', release: 'r3', status: 'paused', warning: 'En pausa' },
      ], errors: { Radarr: 'timeout' },
    })
    const wrapper = render(MediaQueue)
    await flushPromises()
    expect(wrapper.text()).toContain('Radarr no disponible')
    await button(wrapper, 'Reintentar').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Radarr no respondió')
    expect(wrapper.text()).toContain('Import bloqueado')
    expect(wrapper.text()).toContain('En pausa')
    expect(wrapper.get('[role="progressbar"][aria-label="Importación"]').attributes('aria-valuenow')).toBeUndefined()
    expect(wrapper.get('[role="progressbar"][aria-label="Bajando"]').attributes('aria-valuenow')).toBe('25')
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it('fila 27: exige confirmación para cancelar y descartar; no ofrece blocklist a un lote', async () => {
    const { media, ui } = stores()
    media.queue = [
      { id: 10, app: 'sonarr', title: 'Normal', release: 'r1', status: 'downloading', pct: 10 },
      { id: 'batch:20', download_id: 20, app: 'sonarr', title: 'Lote', release: 'r2', status: 'downloading', pct: 10 },
    ]
    api.get.mockResolvedValue({ items: media.queue })
    const confirm = vi.spyOn(ui, 'confirm').mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValueOnce(true)
    const wrapper = render(MediaQueue)
    await flushPromises()
    const rows = wrapper.findAll('.qi')
    expect(rows[1].find('[data-tip="Cancelar y no volver a coger esta versión"]').exists()).toBe(false)
    await rows[0].get('[aria-label="Cancelar la descarga"]').trigger('click')
    await flushPromises()
    expect(api.post).not.toHaveBeenCalled()
    await rows[0].get('[data-tip="Cancelar y no volver a coger esta versión"]').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/media/queue/remove', { app: 'sonarr', id: 10, blocklist: true })
    await wrapper.findAll('.qi')[1].get('[aria-label="Cancelar la descarga"]').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenLastCalledWith('/api/media/batch/jobs/20/cancel', {})
    expect(confirm).toHaveBeenCalledTimes(3)
  })

  it('fila 28: reintenta solo la importación fallida del lote y recarga la cola', async () => {
    const { media, ui } = stores()
    media.queue = [
      { id: 'batch:30', download_id: 30, app: 'sonarr', title: 'Lote fallido', release: 'r1', status: 'error' },
      { id: 'batch:31', download_id: 31, app: 'sonarr', title: 'Lote activo', release: 'r2', status: 'downloading' },
      { id: 32, app: 'radarr', title: 'Descarga normal', release: 'r3', status: 'error' },
    ]
    api.get.mockResolvedValue({ items: media.queue })
    const toast = vi.spyOn(ui, 'toast')
    const wrapper = render(MediaQueue)
    await flushPromises()
    const retry = wrapper.findAll('[aria-label="Reintentar importación"]')
    expect(retry).toHaveLength(1)
    await retry[0].trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/media/batch/jobs/30/retry', {})
    expect(api.get).toHaveBeenCalledWith('/api/media/queue')
    expect(toast).not.toHaveBeenCalled()
  })
})

it('espacia la cola vacía, acelera con actividad y evita peticiones solapadas', async () => {
  vi.useFakeTimers()
  let resolve
  api.get.mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({ items: [{ id: 9, title: 'Prueba', pct: 12 }] })
    .mockImplementationOnce(() => new Promise(done => { resolve = done }))
  render(MediaQueue)
  await vi.advanceTimersByTimeAsync(29999)
  expect(api.get).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(3001)
  expect(api.get).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(9000)
  expect(api.get).toHaveBeenCalledTimes(3)
  resolve({ items: [] })
})

import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { requestCinemaProfile } from './cinemaRtx'
import { send } from './nativeBridge'

const { listeners, toast } = vi.hoisted(() => ({ listeners: new Set(), toast: vi.fn() }))
vi.mock('./nativeBridge', () => ({ send: vi.fn(() => true), onMessage: fn => {
  listeners.add(fn); return () => listeners.delete(fn)
} }))
vi.mock('@/stores/ui', () => ({ useUiStore: () => ({ toast }) }))

beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks(); listeners.clear()
  const values = new Map()
  vi.stubGlobal('localStorage', { setItem: (k,v) => values.set(k,v), getItem: k => values.get(k) })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
function store() { return { nativePlayer: { isLive: true, tier: 'live_ravu' }, nativeLiveTier: 'live_ravu' } }
function ack(data) {
  const { request } = send.mock.calls.at(-1)[1]
  for (const listener of listeners) listener({ event: 'video_profile', request, ...data })
}

it('guarda RTX solo después de la confirmación y libera su escucha', async () => {
  const s = store(); const pending = requestCinemaProfile(s, 'live_rtx')
  expect(s.nativePlayer.profileChanging).toBe(true)
  expect(s.nativePlayer.tier).toBe('live_ravu')
  ack({ tier: 'live_rtx', error: null })
  expect(await pending).toBe(true)
  expect(s.nativeLiveTier).toBe('live_rtx')
  expect(localStorage.getItem('anime-native-live')).toBe('live_rtx')
  expect(listeners.size).toBe(0)
})
it('un fallo conserva el perfil anterior y explica el motivo', async () => {
  const s = store(); const pending = requestCinemaProfile(s, 'live_rtx')
  ack({ tier: 'live_ravu', error: 'El vídeo no necesita ampliarse' })
  expect(await pending).toBe(false)
  expect(s.nativePlayer.tier).toBe('live_ravu')
  expect(toast).toHaveBeenCalledWith('El vídeo no necesita ampliarse', 'error', 8000)
})
it('un ejecutable antiguo no deja selección ni espera infinitas', async () => {
  const s = store(); const pending = requestCinemaProfile(s, 'live_rtx')
  await vi.advanceTimersByTimeAsync(12000)
  expect(await pending).toBe(false)
  expect(s.nativePlayer.profileChanging).toBe(false)
  expect(s.nativePlayer.tier).toBe('live_ravu')
  expect(send).toHaveBeenLastCalledWith('shaders', { tier: 'live_ravu' })
  expect(listeners.size).toBe(0)
})
it('ignora confirmaciones de otra solicitud y de una reproducción cerrada', async () => {
  const s = store(); const pending = requestCinemaProfile(s, 'live_rtx')
  ack({ request: 'foreign', tier: 'live_rtx' })
  expect(s.nativePlayer.tier).toBe('live_ravu')
  s.nativePlayer = null
  ack({ tier: 'live_rtx' })
  expect(await pending).toBe(false)
  expect(s.nativeLiveTier).toBe('live_ravu')
})
it('no permite solicitudes RTX desde anime ni duplica una pendiente', async () => {
  const s = store(); s.nativePlayer.isLive = false
  expect(await requestCinemaProfile(s, 'live_rtx')).toBe(false)
  expect(send).not.toHaveBeenCalled()
  s.nativePlayer.isLive = true
  const pending = requestCinemaProfile(s, 'live_rtx')
  expect(await requestCinemaProfile(s, 'live_rtx')).toBe(false)
  ack({ tier: 'live_rtx' }); await pending
  expect(send).toHaveBeenCalledTimes(1)
})

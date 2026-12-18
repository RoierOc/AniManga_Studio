// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({ listener: null, send: vi.fn() }))
vi.mock('@/lib/nativeBridge', () => ({
  isNative: () => true,
  send: bridge.send,
  onMessage: fn => { bridge.listener = fn; return () => { bridge.listener = null } },
}))
vi.mock('@/lib/api', () => ({ api: { post: vi.fn().mockResolvedValue({ ok: true }) } }))
import { api } from './api'
import { releaseNativeUsage } from './nativeUsage'

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks() })
afterEach(() => vi.useRealTimers())

it('libera la reserva solo tras confirmar reposo del motor y el token correcto', async () => {
  const promise = releaseNativeUsage('a'.repeat(32))
  bridge.listener({ event: 'file_idle', token: 'b'.repeat(32) })
  expect(api.post).not.toHaveBeenCalled()
  bridge.listener({ event: 'file_idle', token: 'a'.repeat(32) })
  await promise
  expect(api.post).toHaveBeenCalledWith('/api/anime/relocation/usage/release', { token: 'a'.repeat(32) })
})

it('un shell antiguo sin confirmación mantiene la reserva en lugar de fingir cierre', async () => {
  const result = releaseNativeUsage('a'.repeat(32)).catch(error => error)
  await vi.runAllTimersAsync()
  expect(await result).toBeInstanceOf(Error)
  expect(api.post).not.toHaveBeenCalled()
  expect(bridge.listener).toBeNull()
})

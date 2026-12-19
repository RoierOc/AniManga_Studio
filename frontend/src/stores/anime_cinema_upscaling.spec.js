import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAnimeStore } from './anime'
import { send } from '@/lib/nativeBridge'

vi.mock('@/lib/nativeBridge', () => ({ send: vi.fn(), isNative: () => true, onMessage: vi.fn() }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))

beforeEach(() => {
  const values = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  })
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

it('recupera RAVU y lo cambia sin modificar la preferencia de anime', () => {
  localStorage.setItem('anime-native-live', 'live_ravu')
  localStorage.setItem('anime-native-4k', 'high')
  const store = useAnimeStore()
  expect(store.nativeLiveTier).toBe('live_ravu')
  const animeTier = store.native4kTier
  store.nativePlayer = { isLive: true, tier: 'live' }
  store.setNative4kTier('live_ravu')
  expect(store.nativePlayer.tier).toBe('live_ravu')
  expect(send).toHaveBeenCalledWith('shaders', { tier: 'live_ravu' })
  expect(store.native4kTier).toBe(animeTier)
  expect(localStorage.getItem('anime-native-4k')).toBe('high')
  store.setNative4kTier('off')
  expect(localStorage.getItem('anime-native-live')).toBe('off')
  expect(store.nativePlayer.tier).toBe('off')
})

it('cambiar Anime4K no altera el perfil de cine', () => {
  const store = useAnimeStore()
  store.nativeLiveTier = 'live_ravu'
  localStorage.setItem('anime-native-live', 'live_ravu')
  store.nativePlayer = { isLive: false, tier: 'high' }
  store.setNative4kTier('ultra')
  expect(store.nativeLiveTier).toBe('live_ravu')
  expect(localStorage.getItem('anime-native-live')).toBe('live_ravu')
  expect(store.nativePlayer.tier).toBe('ultra')
})

it('no acepta RTX desde el dominio de anime', () => {
  const store = useAnimeStore()
  store.nativePlayer = { isLive: false, tier: 'high' }
  expect(store.setNative4kTier('live_rtx')).toBe(false)
  expect(store.nativePlayer.tier).toBe('high')
  expect(send).not.toHaveBeenCalled()
})

it('separa el perfil de imagen de cine y anime conservando los ajustes anteriores', async () => {
  const { imageSettings } = await import('@/lib/nativeImage')
  localStorage.setItem('anime-native-sat', '1.2')
  const store = useAnimeStore()
  store.nativePlayer = { isLive: true, ...imageSettings(true) }
  store.setNativeSat(1.1)
  store.setNativeHdr({ peak: 800, expand: true })
  expect(send).toHaveBeenCalledWith('hdr', { peak: 800, expand: true, original: false })
  expect(imageSettings(false)).toMatchObject({ sat: 1.2, peak: 0, expand: false })
  expect(imageSettings(true)).toMatchObject({ sat: 1.1, peak: 800, expand: true })
})

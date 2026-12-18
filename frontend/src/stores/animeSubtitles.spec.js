import { expect, it, vi } from 'vitest'
import { animeSubtitleActions } from './animeSubtitles'
import { api } from '@/lib/api'
import { send, onMessage } from '@/lib/nativeBridge'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))
vi.mock('@/lib/nativeBridge', () => ({ send: vi.fn(), onMessage: vi.fn() }))
vi.mock('@/stores/ui', () => ({ useUiStore: () => ({ toast: vi.fn() }) }))

it('recarga una pista y actualiza sus ids reales sin reiniciar el vídeo', async () => {
  const player = { anime: { id: '42' }, ep: { num: 1 } }
  const store = { nativePlayer: player, subKey: () => '42:1', _applyNativeSubStyle: vi.fn() }
  api.get.mockResolvedValue({ video: 'E:\\Film.mkv', subtitle: 'E:\\Film.spa.srt' })
  let listener
  onMessage.mockImplementation(callback => { listener = callback; return vi.fn() })
  send.mockImplementation((cmd, args) => {
    if (cmd === 'subreplace') listener({ event: 'subtitle_replaced', request: args.request, data: { sid: 4, tracks: [{ index: 3, lang: 'es' }] } })
  })
  await animeSubtitleActions.refreshNativeSubtitles.call(store, '42:1')
  expect(player.sid).toBe(4)
  expect(player.subTracks).toEqual([{ index: 3, lang: 'es' }])
  expect(send).not.toHaveBeenCalledWith('loadfile', expect.anything())
  expect(store._applyNativeSubStyle).toHaveBeenCalled()
})

it('no aplica la pista si cambia de episodio mientras se consulta', async () => {
  const player = { anime: { id: '42' }, ep: { num: 1 } }
  const store = { nativePlayer: player, subKey: () => '42:1' }
  send.mockClear()
  api.get.mockImplementation(async () => { store.nativePlayer = null; return { subtitle: 'old.srt' } })
  await animeSubtitleActions.refreshNativeSubtitles.call(store, '42:1')
  expect(send).not.toHaveBeenCalled()
})

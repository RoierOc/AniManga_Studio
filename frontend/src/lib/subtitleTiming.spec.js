import { describe, expect, it, vi } from 'vitest'
import { calibrationTiming, applySubtitleTiming } from './subtitleTiming'
import { send } from './nativeBridge'
vi.mock('./nativeBridge', () => ({ send: vi.fn() }))

describe('calibración no destructiva', () => {
  it('calcula desfase y deriva con dos frases autoritativas', () => {
    const rows = [{ id: 'a', start: 10 }, { id: 'b', start: 110 }]
    expect(calibrationTiming([{ segment_id: 'a', video_time: 12 }], rows)).toEqual({ speed: 1, delay: 2 })
    expect(calibrationTiming([{ segment_id: 'a', video_time: 12 }, { segment_id: 'b', video_time: 116 }], rows)).toEqual({ speed: 1.04, delay: 1.5999999999999996 })
    expect(() => calibrationTiming([{ segment_id: 'a', video_time: 12 }, { segment_id: 'b', video_time: 4 }], rows)).toThrow()
    expect(() => calibrationTiming([{ segment_id: 'a', video_time: NaN }], rows)).toThrow()
  })
  it('restaura también la velocidad al pasar a una pista sin calibración', () => {
    const player = {}
    applySubtitleTiming(player, { speed: 1.04, delay: 1.6 })
    applySubtitleTiming(player)
    expect(player).toMatchObject({ subSpeed: 1, subSync: 0 })
    expect(send).toHaveBeenLastCalledWith('setprop', { name: 'sub-delay', value: '0' })
    expect(send).toHaveBeenCalledWith('setprop', { name: 'sub-speed', value: '1' })
  })
})
it('asocia el sid real aunque se hayan retirado pistas durante una recarga', async () => {
  const { nativeSubtitleIndex } = await import('./subtitleTiming')
  expect(nativeSubtitleIndex({ sid: 4, subTracks: [{ index: 0 }, { index: 3 }] })).toBe(1)
  expect(nativeSubtitleIndex({ sid: 0, subTracks: [{ index: 0 }] })).toBe(-1)
})

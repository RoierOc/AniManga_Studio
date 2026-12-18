import { send } from './nativeBridge'

export const NEUTRAL_TIMING = Object.freeze({ speed: 1, delay: 0 })
export function nativeSubtitleIndex(player) {
  if (!player || !(player.sid > 0)) return -1
  return (player.subTracks || []).findIndex((track, index) => (track.index ?? index) + 1 === player.sid)
}
export function validTiming(value) {
  return Number.isFinite(value?.speed) && value.speed >= .1 && value.speed <= 10
    && Number.isFinite(value?.delay) && Math.abs(value.delay) <= 300
}
export function calibrationTiming(anchors, segments) {
  if (!Array.isArray(anchors) || anchors.length > 2) throw new Error('Elige una o dos referencias.')
  const points = anchors.map(a => {
    const row = segments.find(s => s.id === a.segment_id)
    if (!row || !Number.isFinite(a.video_time) || a.video_time < 0 || a.video_time > 604800) throw new Error('Referencia inválida.')
    return [row.start, a.video_time]
  })
  if (!points.length) return { ...NEUTRAL_TIMING }
  let speed = 1
  if (points.length === 2) {
    const delta = points[1][0] - points[0][0]
    if (delta < 10 || points[1][1] <= points[0][1]) throw new Error('Elige una segunda frase posterior, separada al menos 10 segundos.')
    speed = (points[1][1] - points[0][1]) / delta
  }
  const timing = { speed, delay: points[0][1] - points[0][0] * speed }
  if (!validTiming(timing)) throw new Error('El ajuste excede el margen permitido. Revisa las referencias o elige otra versión.')
  return timing
}
export function applySubtitleTiming(player, timing = NEUTRAL_TIMING) {
  if (!player) return
  const value = validTiming(timing) ? timing : NEUTRAL_TIMING
  player.subSpeed = value.speed; player.subSync = value.delay
  send('setprop', { name: 'sub-speed', value: String(value.speed) })
  send('setprop', { name: 'sub-delay', value: String(value.delay) })
}

import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { onMessage } from '@/lib/nativeBridge'
import { api } from '@/lib/api'
import { animeEpisodeKey } from '@/lib/anime'
import { applySubtitleTiming, calibrationTiming, nativeSubtitleIndex } from '@/lib/subtitleTiming'
import { useAnimeStore } from './anime'

export const useSubtitleTimingStore = defineStore('subtitleTiming', () => {
  const visible = ref(false), loading = ref(false), saving = ref(false), error = ref('')
  const segments = ref([]), anchors = ref([]), selectedId = ref(''), second = ref(false), previewing = ref(false), resetting = ref(false), marking = ref(false)
  let player, track, sid, original, body, key, revision = 0, stopMark
  const current = () => player && useAnimeStore().nativePlayer === player && player.sid === sid && player.subTracks?.[nativeSubtitleIndex(player)] === track
  const selected = computed(() => segments.value.find(s => s.id === selectedId.value))
  const candidate = computed(() => {
    try { return { timing: calibrationTiming(anchors.value, segments.value), error: '' } }
    catch (e) { return { timing: null, error: e.message } }
  })
  const canSave = computed(() => visible.value && !loading.value && !saving.value && !marking.value && !!key && !candidate.value.error && (anchors.value.length > 0 || resetting.value) && (!second.value || anchors.value.length === 2))
  function cancel() {
    revertPreview()
    revision++; visible.value = false; loading.value = false; saving.value = false; previewing.value = false
    segments.value = []; anchors.value = []; selectedId.value = ''; error.value = ''; key = null; player = null
  }
  async function open() {
    cancel()
    const anime = useAnimeStore()
    player = anime.nativePlayer
    if (!player || player.loading || player.studyActive || !(player.sid > 0)) return
    sid = player.sid; track = player.subTracks?.[nativeSubtitleIndex(player)]
    if (!track) return
    original = { speed: player.subSpeed || 1, delay: player.subSync || 0 }
    const ep = player.ep
    body = { anime_id: String(player.anime.id || ''), episode: ep.num, episode_key: animeEpisodeKey(ep),
      info_hash: ep.info_hash || '', relative_path: ep.relative_path || '',
      ...(ep.local_path ? { local_path: ep.local_path } : {}),
      ...(Number.isInteger(ep.file_index) ? { file_index: ep.file_index } : {}),
      track: { external: !!track.external, index: track.index ?? sid - 1, ...(track.win_path ? { win_path: track.win_path } : {}) } }
    visible.value = true; loading.value = true; second.value = false; resetting.value = false
    const version = revision
    try {
      const result = await api.post('/api/subtitle/timing/prepare', body)
      if (version !== revision || !current()) return
      if (!result.key || !Array.isArray(result.segments) || !Array.isArray(result.anchors)) throw new Error('Respuesta de sincronización inválida.')
      key = result.key; segments.value = result.segments; anchors.value = result.anchors
      second.value = anchors.value.length > 1
      nearby()
    } catch (e) { if (version === revision && current()) error.value = e.message }
    finally { if (version === revision) loading.value = false }
  }
  function nearby() {
    if (!current() || !segments.value.length) return
    const raw = (player.pos - original.delay) / original.speed
    selectedId.value = segments.value.reduce((best, row) => Math.abs(row.start - raw) < Math.abs(best.start - raw) ? row : best).id
  }
  function revertPreview() {
    // Al editar las referencias, una pausa pendiente ya pertenece al ajuste anterior.
    stopMark?.(); stopMark = null; marking.value = false
    if (previewing.value && current()) applySubtitleTiming(player, original)
    previewing.value = false
  }
  async function mark() {
    if (!current() || loading.value || saving.value || marking.value || !selected.value || !Number.isFinite(player.pos)) return
    const version = revision, segmentId = selected.value.id
    let time = player.pos
    if (!player.paused) {
      marking.value = true
      try {
        time = await new Promise((resolve, reject) => {
          let unsubscribe
          const timer = setTimeout(() => { unsubscribe?.(); stopMark = null; reject(new Error('El reproductor no confirmó la pausa. Pausa el vídeo y vuelve a marcar la frase.')) }, 4000)
          stopMark = () => { clearTimeout(timer); unsubscribe?.(); resolve(null) }
          unsubscribe = onMessage(message => {
            if (current() && message.event === 'time' && message.paused === true && Number.isFinite(message.pos)) {
              clearTimeout(timer); unsubscribe?.(); stopMark = null; resolve(message.pos)
            }
          })
          useAnimeStore().nativePause(true)
        })
      } catch (e) { if (version === revision && current()) error.value = e.message; return }
      finally { if (version === revision) marking.value = false }
      if (version !== revision || !current() || time === null) return
    }
    revertPreview()
    const anchor = { segment_id: segmentId, video_time: time }
    resetting.value = false
    anchors.value = second.value && anchors.value[0] ? [anchors.value[0], anchor] : [anchor]
    error.value = ''
  }
  function editFirst() { revertPreview(); second.value = false; anchors.value = []; error.value = '' }
  function addSecond() { revertPreview(); second.value = true; error.value = '' }
  function removeSecond() { revertPreview(); second.value = false; anchors.value = anchors.value.slice(0, 1); error.value = '' }
  function preview() {
    if (!current() || !canSave.value || (!anchors.value.length && !resetting.value)) return
    applySubtitleTiming(player, candidate.value.timing); previewing.value = true
    replay()
  }
  function replay() {
    if (!current() || !selected.value) return
    const timing = previewing.value ? candidate.value.timing : original
    const anime = useAnimeStore()
    anime.nativeSeek(Math.max(0, selected.value.start * timing.speed + timing.delay - 2))
    anime.nativePause(false)
  }
  function nudge(delta) {
    if (!current() || !Number.isFinite(delta)) return
    const anime = useAnimeStore()
    anime.nativePause(true); anime.nativeSeek(Math.max(0, player.pos + delta))
  }
  function reset() { resetting.value = true; revertPreview(); anchors.value = []; second.value = false; error.value = '' }
  async function save() {
    if (!current() || !canSave.value) return
    saving.value = true; const version = revision
    try {
      const result = await api.post('/api/subtitle/timing/save', { ...body, key, anchors: anchors.value.map(a => ({ ...a })) })
      if (version !== revision || !current()) return
      const saved = calibrationTiming(result.anchors, segments.value)
      track.timing = saved; track.timing_key = result.key
      applySubtitleTiming(player, saved)
      previewing.value = false; cancel()
    } catch (e) { if (version === revision && current()) error.value = e.message }
    finally { if (version === revision) saving.value = false }
  }
  return { visible, loading, saving, marking, resetting, error, segments, anchors, selectedId, selected, second, previewing, candidate, canSave,
    open, cancel, nearby, mark, editFirst, addSecond, removeSecond, preview, revertPreview, replay, nudge, reset, save }
})

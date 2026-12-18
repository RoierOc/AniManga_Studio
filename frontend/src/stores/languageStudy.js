import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { api } from '@/lib/api'
import { send, onMessage } from '@/lib/nativeBridge'
import { useAnimeStore } from './anime'

const STORAGE = 'animanga:language-study'
const pathKey = path => String(path || '').replace(/\\/g, '/').toLowerCase()
export const studyLanguage = lang => ({ en: 'en', eng: 'en', ja: 'ja', jpn: 'ja', es: 'es', spa: 'es' }[String(lang || '').toLowerCase().split(/[-_]/)[0]] || '')

// Sólo huellas e IDs opacos: las rutas de EpisodeRef no se copian a preferencias.
function episodeKey(episode) {
  const text = JSON.stringify(Object.keys(episode).sort().map(key => [key, episode[key]]))
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return (hash >>> 0).toString(16)
}
function preferences() {
  try {
    const p = JSON.parse(localStorage.getItem(STORAGE)) || {}
    return {
      language: ['en', 'ja'].includes(p.language) ? p.language : 'en',
      supportMode: ['always', 'on-demand'].includes(p.supportMode) ? p.supportMode : 'on-demand',
      pauseAtEnd: typeof p.pauseAtEnd === 'boolean' ? p.pauseAtEnd : true,
      primaryScale: Number.isFinite(p.primaryScale) ? Math.max(.5, Math.min(2, p.primaryScale)) : 1,
      secondaryScale: Number.isFinite(p.secondaryScale) ? Math.max(.5, Math.min(2, p.secondaryScale)) : .7,
      delays: Array.isArray(p.delays) ? p.delays.filter(d => typeof d.key === 'string' && d.key.length < 256 && Number.isFinite(d.value) && Math.abs(d.value) <= 300).slice(-128) : [],
      selections: Array.isArray(p.selections) ? p.selections.filter(s => typeof s.key === 'string' && s.key.length < 64 && typeof s.primary === 'string' && s.primary.length < 256 && typeof s.secondary === 'string' && s.secondary.length < 256).slice(-128) : [],
    }
  } catch { return { language: 'en', supportMode: 'on-demand', pauseAtEnd: true, primaryScale: 1, secondaryScale: .7, delays: [], selections: [] } }
}

export const useLanguageStudyStore = defineStore('languageStudy', () => {
  const prefs = preferences()
  const primaryScale = ref(prefs.primaryScale), secondaryScale = ref(prefs.secondaryScale)
  const active = ref(false), session = ref(''), episode = ref(null)
  const panelOpen = ref(false), inspectedSegment = ref(null)
  const tracks = ref([]), nativeTracks = ref([]), capabilities = ref({}), ready = ref(false)
  const inventoryLoading = ref(false), segmentsLoading = ref(false), error = ref('')
  const secondarySegments = ref([]), supportLoading = ref(false), supportError = ref('')
  const nativePositionInvalid = ref(false)
  const primaryId = ref(''), secondaryId = ref(''), segments = ref([]), selectedSegmentId = ref('')
  const primaryDelay = ref(0), secondaryDelay = ref(0), position = ref(0), paused = ref(true), phrasePlaying = ref(false)
  const language = ref(prefs.language), supportMode = ref(prefs.supportMode), supportVisible = ref(false), pauseAtEnd = ref(prefs.pauseAtEnd)
  let inventoryController, segmentController, supportController, unsubscribe, readyTimer, revision = 0, supportRevision = 0, segmentPromise, player
  const cache = new Map()
  let pendingTrack = null
  function failPendingTrack(message) {
    if (!pendingTrack) return
    clearTimeout(pendingTrack.timer)
    pendingTrack.reject(new Error(message)); pendingTrack = null
  }
  function attachExternal(track, winPath) {
    if (!active.value || !ready.value || !player || pendingTrack) return Promise.reject(new Error('No se puede cargar una pista ahora.'))
    if (!track?.id || track.source !== 'sidecar' || !track.text_supported || !['en', 'ja'].includes(studyLanguage(track.language)) || typeof winPath !== 'string' || !winPath)
      return Promise.reject(new Error('El servidor devolvió una pista inválida.'))
    cache.delete(track.id)
    if (!tracks.value.some(t => t.id === track.id)) tracks.value.push(track)
    player.subTracks ||= []
    if (!player.subTracks.some(t => t.win_path === winPath)) player.subTracks.push({ ...track, lang: track.language, external: true, win_path: winPath })
    return new Promise((resolve, reject) => {
      pendingTrack = { track, resolve, reject, timer: setTimeout(() => failPendingTrack('El reproductor no confirmó la pista. Comprueba que el shell esté actualizado.'), 10000) }
      if (!command('add_track', { path: winPath })) failPendingTrack('No se pudo comunicar con el reproductor.')
    })
  }
  let primaryPos = 70, secondaryPos = 84, resumePosition = 0, hasRepeated = false, restoredSession = '', inspectionPauseConfirmed = false
  const loading = computed(() => inventoryLoading.value || (active.value && !ready.value && !error.value))
  const selectedIndex = computed(() => segments.value.findIndex(s => s.id === selectedSegmentId.value))
  const currentSegments = computed(() => segments.value.filter(s => position.value >= s.start + primaryDelay.value && position.value < s.end + primaryDelay.value))
  const currentReadingSegments = computed(() => active.value && ready.value && !segmentsLoading.value && !error.value && !nativePositionInvalid.value ? currentSegments.value : [])
  const inspectedSupportSegments = computed(() => inspectedSegment.value && !supportLoading.value && !supportError.value && !nativePositionInvalid.value
    ? secondarySegments.value.filter(s => s.start + secondaryDelay.value < inspectedSegment.value.end && s.end + secondaryDelay.value > inspectedSegment.value.start) : [])
  // ponytail: máximo 20.000 eventos del backend, sin sondeo nuevo del reproductor.
  const currentSupportSegments = computed(() => active.value && primaryId.value && secondaryId.value && supportVisible.value && !supportLoading.value && !supportError.value && !nativePositionInvalid.value
    ? secondarySegments.value.filter(s => position.value >= s.start + secondaryDelay.value && position.value < s.end + secondaryDelay.value) : [])

  function persist() {
    try { localStorage.setItem(STORAGE, JSON.stringify({ language: language.value, supportMode: supportMode.value, pauseAtEnd: pauseAtEnd.value, primaryScale: primaryScale.value, secondaryScale: secondaryScale.value, delays: prefs.delays, selections: prefs.selections })) } catch { /* almacenamiento opcional */ }
  }
  function setTextScale(role, value) {
    if (!['primary', 'secondary'].includes(role) || !Number.isFinite(value)) return
    const scale = role === 'primary' ? primaryScale : secondaryScale
    scale.value = Math.round(Math.max(.5, Math.min(2, value)) * 10) / 10
    persist()
    if (role === 'primary' && active.value && ready.value && primaryId.value) command('configure', { primary_scale: scale.value })
  }
  function saveSelection() {
    if (!episode.value) return
    const key = episodeKey(episode.value)
    prefs.selections = [...prefs.selections.filter(s => s.key !== key), { key, primary: primaryId.value, secondary: secondaryId.value }].slice(-128)
    persist()
  }
  async function restoreSelection() {
    if (!active.value || !ready.value || inventoryLoading.value || restoredSession === session.value) return
    const currentSession = session.value
    restoredSession = currentSession
    const selected = prefs.selections.find(s => s.key === episodeKey(episode.value))
    if (!selected) return
    const primary = selected.primary, secondary = selected.secondary, initialSupportRevision = supportRevision
    const primarySelection = tracks.value.some(t => t.id === primary && t.text_supported) ? selectTrack(primary, 'primary') : Promise.resolve()
    if (session.value === currentSession && supportRevision === initialSupportRevision && tracks.value.some(t => t.id === secondary && t.text_supported && studyLanguage(t.language) === 'es')) await selectTrack(secondary, 'secondary')
    await primarySelection
  }
  const delayKey = id => `${episodeKey(episode.value)}:${id}`
  const savedDelay = id => prefs.delays.find(d => d.key === delayKey(id))?.value || 0
  function command(action, payload = {}) { return send('study', { action, session: session.value, ...payload }) }
  function hidePanel() { panelOpen.value = false }
  function showPanel() { if (active.value) panelOpen.value = true }
  function dismissInspection() { inspectedSegment.value = null; inspectionPauseConfirmed = false }
  function resumeWatching() {
    if (!active.value) return
    hasRepeated = false
    if (player) { player.studyRepeating = false; player.studyConsulting = false; resumePosition = Math.max(0, Number(player.pos) || 0) }
    dismissInspection()
  }
  function inspectPhrase(id) {
    const segment = currentReadingSegments.value.find(s => s.id === id) || segments.value.find(s => s.id === id)
    if (!active.value || !ready.value || segmentsLoading.value || error.value || nativePositionInvalid.value || !segment) return
    cancelPhrase()
    useAnimeStore().nativePause(true)
    if (player) player.studyConsulting = true
    inspectionPauseConfirmed = false
    inspectedSegment.value = { ...segment, start: segment.start + primaryDelay.value, end: segment.end + primaryDelay.value }
  }
  function cancelPhrase() {
    if (active.value) command('cancel_phrase')
    phrasePlaying.value = false
  }
  function close() {
    failPendingTrack('La sesión de estudio se cerró.')
    if (active.value) { cancelPhrase(); command('stop') }
    if (player && player === useAnimeStore().nativePlayer) {
      if (player.subSpeed && player.subSpeed !== 1) send('setprop', { name: 'sub-speed', value: String(player.subSpeed) })
      if (hasRepeated) {
        player.studyRestorePosition = resumePosition
        player.pos = resumePosition
        send('pause', { value: true })
        send('seek', { pos: resumePosition })
      }
      player.studyActive = false
      player.studyRepeating = false
      player.studyConsulting = false
    }
    else if (player) { player.studyActive = false; player.studyRepeating = false; player.studyConsulting = false }
    player = null
    inventoryController?.abort(); segmentController?.abort(); supportController?.abort(); unsubscribe?.(); clearTimeout(readyTimer)
    unsubscribe = null; revision++; supportRevision++; cache.clear(); segmentPromise = null
    active.value = false; session.value = ''; episode.value = null; ready.value = false
    panelOpen.value = false; dismissInspection(); hasRepeated = false; restoredSession = ''
    tracks.value = []; nativeTracks.value = []; capabilities.value = {}; segments.value = []
    secondarySegments.value = []; supportLoading.value = false; supportError.value = ''
    nativePositionInvalid.value = false
    primaryId.value = ''; secondaryId.value = ''; selectedSegmentId.value = ''
    primaryDelay.value = 0; secondaryDelay.value = 0; supportVisible.value = false
    primaryPos = 70; secondaryPos = 84
    inventoryLoading.value = false; segmentsLoading.value = false; error.value = ''; position.value = 0; paused.value = true
  }
  function receive(message) {
    if (!active.value || message.session !== session.value) return
    switch (message.event) {
      case 'study_ready':
        clearTimeout(readyTimer); ready.value = true
        nativeTracks.value = message.tracks || []; capabilities.value = message.capabilities || {}
        if (pendingTrack) {
          const pending = pendingTrack
          try { mpvTrack(pending.track) } catch { break }
          clearTimeout(pending.timer); pendingTrack = null
          const currentSession = session.value
          void selectTrack(pending.track.id, 'primary').then(() => {
            if (session.value !== currentSession || error.value) pending.reject(new Error(error.value || 'La sesión se cerró.'))
            else pending.resolve()
          }).catch(pending.reject)
          break
        }
        void restoreSelection()
        break
      case 'study_track_error': failPendingTrack(message.error || 'No se pudo cargar la pista externa.'); break
      case 'study_position':
        if (Number.isFinite(message.pos) && message.pos >= 0) { position.value = message.pos; nativePositionInvalid.value = false }
        if (typeof message.paused === 'boolean') {
          paused.value = message.paused
          if (message.paused) { phrasePlaying.value = false; if (inspectedSegment.value) inspectionPauseConfirmed = true }
          else if (inspectionPauseConfirmed) dismissInspection()
        }
        break
      case 'study_phrase_end': phrasePlaying.value = false; break
      case 'study_error':
        dismissInspection()
        nativePositionInvalid.value = true
        clearTimeout(readyTimer); phrasePlaying.value = false
        error.value = message.error || message.message || 'El reproductor no pudo activar el estudio.'
        break
    }
  }
  async function open(ref) {
    const identity = { ...ref, anime_id: String(ref.anime_id) }
    close(); episode.value = identity; session.value = crypto.randomUUID(); active.value = true
    panelOpen.value = true
    player = useAnimeStore().nativePlayer
    if (player?.subSpeed && player.subSpeed !== 1) send('setprop', { name: 'sub-speed', value: '1' })
    resumePosition = Math.max(0, Number(player?.pos) || 0)
    if (player) { player.studyActive = true; player.studyRepeating = false; player.studyConsulting = false }
    supportVisible.value = supportMode.value === 'always'; inventoryLoading.value = true
    unsubscribe = onMessage(receive)
    if (!command('start')) { error.value = 'Modo estudio requiere el reproductor nativo.'; inventoryLoading.value = false; return }
    readyTimer = setTimeout(() => { if (!ready.value) error.value = 'El reproductor no confirmó las pistas. Reintenta abrir el modo estudio.' }, 15000)
    const currentSession = session.value
    inventoryController = new AbortController()
    try {
      const result = await api.post('/api/language-study/tracks', identity, { signal: inventoryController.signal })
      if (session.value === currentSession) tracks.value = result.tracks
    } catch (e) { if (session.value === currentSession && e.name !== 'AbortError') error.value = e.message }
    finally { if (session.value === currentSession) { inventoryLoading.value = false; void restoreSelection() } }
  }
  function mpvTrack(track) {
    let matches
    if (track.source === 'embedded') {
      matches = nativeTracks.value.filter(t => t.type === 'sub' && !t.external && Number.isInteger(track.stream_index) && t.src_id != null && Number(t.src_id) === track.stream_index)
    } else {
      // El inventario sólo trae el nombre del sidecar. La ruta autorizada ya está en np.
      const associated = (useAnimeStore().nativePlayer?.subTracks || []).filter(t => t.external && t.title === track.title && t.win_path)
      if (associated.length !== 1) throw new Error('No se pudo asociar la pista externa con el episodio abierto.')
      matches = nativeTracks.value.filter(t => t.type === 'sub' && t.external && pathKey(t.external_filename) === pathKey(associated[0].win_path))
    }
    if (matches.length !== 1 || !Number.isInteger(matches[0].id) || matches[0].id <= 0) throw new Error('No se pudo asociar la pista con una pista real del reproductor.')
    return matches[0].id
  }
  function configure() {
    if (!primaryId.value || !ready.value) return
    const primary = tracks.value.find(t => t.id === primaryId.value)
    const payload = { primary_sid: mpvTrack(primary), primary_delay: primaryDelay.value, primary_scale: primaryScale.value, primary_pos: primaryPos,
      primary_visible: segmentsLoading.value || !segments.value.length || !!error.value }
    // El español lo pinta Vue; apagar la secundaria mpv evita duplicar la ayuda.
    if (capabilities.value.secondary_sid) payload.secondary_sid = 0
    command('configure', payload)
  }
  async function readSegments(id, signal) {
    const result = cache.get(id) || await api.post('/api/language-study/segments', { ...episode.value, track_id: id }, { signal })
    if (result.track_id !== id || result.truncated !== false || !Array.isArray(result.segments) || result.segments.some(s => !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start < 0 || s.end <= s.start || typeof s.text !== 'string'))
      throw new Error('El servidor devolvió frases inválidas o incompletas.')
    // Una petición abortada no puede repoblar la caché de otra sesión.
    if (!signal.aborted) { cache.set(id, result); if (cache.size > 8) cache.delete(cache.keys().next().value) }
    return result.segments
  }
  async function selectSupport(id) {
    if (id !== secondaryId.value) dismissInspection()
    supportController?.abort(); const currentRevision = ++supportRevision, currentSession = session.value
    secondarySegments.value = []; supportError.value = ''; supportLoading.value = false
    if (!id) { secondaryId.value = ''; secondaryDelay.value = 0; saveSelection(); return }
    try {
      const track = tracks.value.find(t => t.id === id)
      if (!track?.text_supported || studyLanguage(track.language) !== 'es') throw new Error('La ayuda requiere una pista textual declarada en español.')
      secondaryId.value = id; secondaryDelay.value = savedDelay(id); supportLoading.value = true
      saveSelection()
      supportController = new AbortController()
      const result = await readSegments(id, supportController.signal)
      if (session.value === currentSession && supportRevision === currentRevision) secondarySegments.value = result
    } catch (e) {
      if (session.value === currentSession && supportRevision === currentRevision && e.name !== 'AbortError') supportError.value = e.message
    } finally { if (session.value === currentSession && supportRevision === currentRevision) supportLoading.value = false }
  }
  async function selectTrack(id, role) {
    if (!active.value || !ready.value || !['primary', 'secondary'].includes(role)) return
    if (role === 'secondary') return selectSupport(id)
    if (role === 'primary' && primaryId.value === id && segmentsLoading.value) return segmentPromise
    error.value = ''
    try {
      const track = tracks.value.find(t => t.id === id)
      if (!track) throw new Error('La pista seleccionada ya no está disponible.')
      if (!track.text_supported) throw new Error('Esta pista no contiene texto extraíble. Elige otra pista.')
      mpvTrack(track) // validar antes de cambiar selección o enviar configuración
      cancelPhrase()
      dismissInspection()
      segmentController?.abort(); const currentRevision = ++revision; const currentSession = session.value
      primaryId.value = id; primaryDelay.value = savedDelay(id); segments.value = []; selectedSegmentId.value = ''; segmentsLoading.value = true
      saveSelection()
      configure(); segmentController = new AbortController()
      segmentPromise = (async () => {
        try {
          const result = await readSegments(id, segmentController.signal)
          if (session.value !== currentSession || revision !== currentRevision) return
          segments.value = result
        } catch (e) { if (session.value === currentSession && revision === currentRevision && e.name !== 'AbortError') error.value = e.message }
        finally { if (session.value === currentSession && revision === currentRevision) { segmentsLoading.value = false; configure() } }
      })()
      await segmentPromise
    } catch (e) { error.value = e.message }
  }
  function playPhrase(id) {
    const segment = segments.value.find(s => s.id === id)
    if (!active.value || !ready.value || !segment || segmentsLoading.value || error.value) return
    const start = Math.max(0, segment.start + primaryDelay.value), end = segment.end + primaryDelay.value
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) { error.value = 'El desfase deja la frase fuera del vídeo. Ajusta la sincronización.'; return }
    selectedSegmentId.value = id; phrasePlaying.value = true
    if (!hasRepeated && player) resumePosition = Math.max(0, Number(player.pos) || 0)
    hasRepeated = true; if (player) player.studyRepeating = true
    dismissInspection()
    command('play_phrase', { start, end, pause_at_end: pauseAtEnd.value })
  }
  function setDelay(role, value) {
    if (!['primary', 'secondary'].includes(role) || !Number.isFinite(value) || Math.abs(value) > 300) return
    const id = role === 'primary' ? primaryId.value : secondaryId.value
    if (!id) return
    dismissInspection()
    if (role === 'primary') cancelPhrase()
    const delay = role === 'primary' ? primaryDelay : secondaryDelay
    delay.value = value
    const key = delayKey(id)
    prefs.delays = [...prefs.delays.filter(d => d.key !== key), { key, value }].slice(-128)
    persist(); if (role === 'primary') configure()
  }
  function setSupportMode(mode) {
    if (!['always', 'on-demand'].includes(mode)) return
    supportMode.value = mode; supportVisible.value = mode === 'always'; persist()
  }
  function setPositions(primary, secondary) {
    if (!active.value || !Number.isFinite(primary) || !Number.isFinite(secondary) || primary < 0 || secondary > 100 || primary >= secondary || (primaryPos === primary && secondaryPos === secondary)) return
    primaryPos = primary; secondaryPos = secondary
    cancelPhrase(); configure()
  }
  function toggleSupport() { if (!secondaryId.value || supportMode.value !== 'on-demand') return; supportVisible.value = !supportVisible.value }
  function setLanguage(value) { if (['en', 'ja'].includes(value)) { language.value = value; persist() } }
  function setPauseAtEnd(value) { pauseAtEnd.value = !!value; cancelPhrase(); persist() }
  function retry() { return primaryId.value && ready.value ? selectTrack(primaryId.value, 'primary') : open(episode.value) }
  function retrySupport() { return selectTrack(secondaryId.value, 'secondary') }
  return { active, panelOpen, hidePanel, showPanel, attachExternal, inspectedSegment, inspectedSupportSegments, currentReadingSegments, inspectPhrase, dismissInspection, resumeWatching,
    session, episode, tracks, nativeTracks, capabilities, ready, loading, segmentsLoading, error,
    secondarySegments, currentSupportSegments, supportLoading, supportError, retrySupport,
    primaryId, secondaryId, segments, selectedSegmentId, selectedIndex, currentSegments, primaryDelay, secondaryDelay,
    position, paused, phrasePlaying, language, supportMode, supportVisible, pauseAtEnd, primaryScale, secondaryScale, setTextScale,
    open, close, selectTrack, playPhrase, cancelPhrase, setSupportMode, toggleSupport, setDelay, setLanguage, setPauseAtEnd, setPositions, retry }
})

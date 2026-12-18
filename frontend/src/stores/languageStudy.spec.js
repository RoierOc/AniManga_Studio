// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
const bridge = vi.hoisted(() => ({ send: vi.fn(() => true), listener: null }))
vi.mock('@/lib/nativeBridge', () => ({ send: bridge.send, onMessage: fn => { bridge.listener = fn; return () => { bridge.listener = null } } }))
vi.mock('@/lib/api', () => ({ api: { post: vi.fn() } }))
import { api } from '@/lib/api'
import { useLanguageStudyStore } from './languageStudy'
import { useAnimeStore } from './anime'

const episode = { anime_id: 7, episode: 1, episode_key: 'regular:1' }
const tracks = [
  { id: 'en', source: 'embedded', stream_index: 3, subtitle_index: 1, language: 'eng', title: 'Dialogue', codec: 'ass', forced: false, text_supported: true },
  { id: 'ja', source: 'embedded', stream_index: 4, subtitle_index: 2, language: 'jpn', title: '', codec: 'subrip', forced: false, text_supported: true },
  { id: 'es', source: 'sidecar', stream_index: null, subtitle_index: null, language: 'spa', title: 'Ep01.spa.srt', codec: 'subrip', forced: false, text_supported: true },
]
const capabilities = { secondary_sid: true, secondary_visibility: true, secondary_pos: true, secondary_scale: true, secondary_delay: true }
const segments = [{ id: 's1', start: 2, end: 4, text: 'First\nline' }, { id: 's2', start: 5, end: 7, text: 'Second' }]
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { resolve, promise } }
async function ready(store, inventory = tracks, caps = capabilities) {
  api.post.mockResolvedValueOnce({ tracks: inventory })
  await store.open(episode)
  bridge.listener({ event: 'study_ready', session: store.session, capabilities: caps, tracks: [
    { id: 11, type: 'sub', src_id: 3, external: false, codec: 'ass', lang: 'eng', title: 'Dialogue' },
    { id: 22, type: 'sub', src_id: 4, external: false, codec: 'subrip', lang: 'jpn', title: '' },
    { id: 35, type: 'sub', src_id: null, external: true, external_filename: 'D:/Anime/Ep01.spa.srt', codec: 'subrip', lang: 'spa', title: '' },
  ] })
}
beforeEach(() => {
  const storage = new Map()
  vi.stubGlobal('localStorage', { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), clear: () => storage.clear() })
  setActivePinia(createPinia()); vi.clearAllMocks(); api.post.mockReset(); bridge.listener = null
  api.post.mockImplementation(async (_url, data) => ({ track_id: data.track_id,
    segments: [{ id: 'es1', start: 2.5, end: 4.5, text: 'Primera frase' }, { id: 'es2', start: 4, end: 6, text: 'Segunda frase' }], truncated: false }))
})
afterEach(() => { useLanguageStudyStore().close(); vi.unstubAllGlobals() })

describe('sesión de estudio', () => {
  it('guarda tamaños independientes sin modificar los subtítulos normales', () => {
    const anime = useAnimeStore(); const original = anime.nativeSubScale
    const store = useLanguageStudyStore()
    store.setTextScale('primary', 1.4); store.setTextScale('secondary', .9)
    expect(store.primaryScale).toBe(1.4); expect(store.secondaryScale).toBe(.9)
    expect(anime.nativeSubScale).toBe(original)
    store.setTextScale('primary', NaN); expect(store.primaryScale).toBe(1.4)
    const saved = JSON.parse(localStorage.getItem('animanga:language-study'))
    expect(saved.primaryScale).toBe(1.4); expect(saved.secondaryScale).toBe(.9)
  })
  it('espera confirmación nativa antes de seleccionar una pista descargada', async () => {
    const anime = useAnimeStore(); anime.nativePlayer = { pos: 10, subTracks: [] }
    const store = useLanguageStudyStore(); await ready(store)
    const track = { id: 'new-ja', source: 'sidecar', title: 'Ep01.study.ja.ass', language: 'ja', text_supported: true, codec: 'ass' }
    const attaching = store.attachExternal(track, 'D:/Anime/Ep01.study.ja.ass')
    expect(store.primaryId).toBe('')
    api.post.mockResolvedValueOnce({ track_id: track.id, segments, truncated: false })
    bridge.listener({ event: 'study_ready', session: store.session, tracks: [{ id: 40, type: 'sub', external: true, external_filename: 'D:/Anime/Ep01.study.ja.ass' }], capabilities: {} })
    await attaching
    expect(store.primaryId).toBe('new-ja')
    expect(store.segments).toEqual(segments)
  })
  it('oculta ajustes sin perder sesión, pistas ni enviar stop', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary'); await store.selectTrack('es', 'secondary')
    const session = store.session; bridge.send.mockClear()
    store.hidePanel()
    expect(store.active).toBe(true); expect(store.panelOpen).toBe(false)
    expect(store.session).toBe(session); expect(store.primaryId).toBe('en'); expect(store.secondaryId).toBe('es')
    store.showPanel(); expect(store.panelOpen).toBe(true)
    expect(bridge.send).not.toHaveBeenCalled()
  })
  it('consulta una línea congelada por intervalo con desfases independientes y pausa', async () => {
    useAnimeStore().nativePlayer = { pos: 3, paused: false, subTracks: [] }
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary'); await store.selectTrack('es', 'secondary')
    store.setDelay('primary', 1); store.setDelay('secondary', -1)
    store.inspectPhrase('s1')
    bridge.listener({ event: 'study_position', session: store.session, pos: 3, paused: false })
    expect(store.inspectedSegment).not.toBeNull() // latido anterior a confirmar la pausa
    bridge.listener({ event: 'study_position', session: store.session, pos: 3, paused: true })
    expect(useAnimeStore().nativePlayer.paused).toBe(true)
    expect(store.inspectedSegment.text).toBe('First\nline')
    expect(store.inspectedSupportSegments.map(s => s.text)).toEqual(['Primera frase', 'Segunda frase'])
    store.position = 20; expect(store.inspectedSupportSegments).toHaveLength(2)
    store.dismissInspection(); expect(store.inspectedSegment).toBeNull()
    expect(useAnimeStore().nativePlayer.paused).toBe(true)
  })
  it('restaura pistas y desfases válidos al reabrir, sin guardar rutas privadas', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary'); await store.selectTrack('es', 'secondary')
    store.setDelay('primary', 1.5); store.setDelay('secondary', -.5); store.close()
    await ready(store)
    await vi.waitFor(() => { expect(store.primaryId).toBe('en'); expect(store.secondaryId).toBe('es') })
    expect(store.primaryDelay).toBe(1.5); expect(store.secondaryDelay).toBe(-.5)
    expect(localStorage.getItem('animanga:language-study')).not.toContain('D:/')
  })
  it('conserva la pista española al cerrar mientras restaura las frases principales', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    await store.selectTrack('en', 'primary'); await store.selectTrack('es', 'secondary'); store.close()
    const pending = deferred()
    api.post.mockImplementation(async (url, data) => url.endsWith('/tracks') ? { tracks } : data.track_id === 'en' ? pending.promise : { segments: [], truncated: false })
    await ready(store)
    expect(store.secondaryId).toBe('es')
    store.close(); pending.resolve({ segments, truncated: false })
    await ready(store)
    await vi.waitFor(() => expect(store.secondaryId).toBe('es'))
  })
  it('sólo sustituye el subtítulo nativo al tener frases utilizables y conserva posición al salir sin repetir', async () => {
    const anime = useAnimeStore(); anime.nativePlayer = { pos: 10, paused: false, subTracks: [] }
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary')
    expect(bridge.send).toHaveBeenLastCalledWith('study', expect.objectContaining({ primary_visible: false }))
    bridge.send.mockClear(); anime.nativePlayer.pos = 20; store.close()
    expect(anime.nativePlayer.pos).toBe(20)
    expect(bridge.send.mock.calls.some(([cmd]) => cmd === 'seek' || cmd === 'pause')).toBe(false)
  })
  it('vuelve al minuto anterior al cerrar y conserva el límite al mostrar ayuda', async () => {
    const anime = useAnimeStore()
    anime.nativePlayer = { pos: 10, subTracks: [{ external: true, title: 'Ep01.spa.srt', win_path: 'D:/Anime/Ep01.spa.srt' }] }
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary'); await store.selectTrack('es', 'secondary')
    store.playPhrase('s1'); const calls = bridge.send.mock.calls.length; store.toggleSupport()
    expect(bridge.send.mock.calls).toHaveLength(calls)
    expect(store.phrasePlaying).toBe(true)
    anime.nativePlayer.pos = 99; store.close()
    expect(anime.nativePlayer.pos).toBe(10)
    expect(anime.nativePlayer.studyRestorePosition).toBe(10)
    expect(bridge.send).toHaveBeenCalledWith('seek', { pos: 10 })
    expect(bridge.send).toHaveBeenCalledWith('pause', { value: true })
    anime.nativePause(false)
    expect(anime.nativePlayer.studyRestorePosition).toBeUndefined()
    anime.nativePlayer.studyRestorePosition = 10
    anime.nativeSeek(20)
    expect(anime.nativePlayer.studyRestorePosition).toBeUndefined()
  })
  it('normaliza anime_id para backend y permite pista principal sin secondary_visibility', async () => {
    const store = useLanguageStudyStore(); await ready(store, tracks, { ...capabilities, secondary_visibility: false })
    expect(api.post.mock.calls[0][1]).toEqual({ anime_id: '7', episode: 1, episode_key: 'regular:1' })
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary')
    const config = bridge.send.mock.calls.find(([, payload]) => payload.action === 'configure')[1]
    expect(config).not.toHaveProperty('support_visible')
    store.playPhrase('s1'); expect(store.phrasePlaying).toBe(true)
  })
  it('rechaza desfases fuera del rango nativo y nunca los envía', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false }); await store.selectTrack('en', 'primary')
    store.setDelay('primary', 300); expect(store.primaryDelay).toBe(300)
    bridge.send.mockClear(); store.setDelay('primary', 300.1); store.setDelay('primary', -301)
    expect(store.primaryDelay).toBe(300); expect(bridge.send).not.toHaveBeenCalled()
  })
  it('mantiene las dos pistas por encima de los controles cuando cambia el espacio disponible', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false }); await store.selectTrack('en', 'primary')
    store.setPositions(61, 75)
    expect(bridge.send).toHaveBeenLastCalledWith('study', expect.objectContaining({ action: 'configure', primary_pos: 61 }))
  })
  it('rechaza ff-index ausente aunque el orden de pistas coincida', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    store.nativeTracks[0].src_id = null; store.nativeTracks[0].ff_index = null
    await store.selectTrack('en', 'primary')
    expect(store.error).toMatch(/asociar/); expect(store.primaryId).toBe('')
    expect(api.post).toHaveBeenCalledTimes(1)
  })
  it('evita avance automático y progreso durante repetición y limpia al cerrar el player', async () => {
    const anime = useAnimeStore()
    anime.nativePlayer = { anime: { id: 7, episodes: [{ num: 2, in_local: true }] }, ep: { num: 1 }, pos: 10, duration: 100, paused: false, subTracks: [] }
    const report = vi.spyOn(anime, '_reportNativeProgress').mockImplementation(() => {})
    const autoplay = vi.spyOn(anime, 'showAutoplay').mockImplementation(() => {})
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary'); store.playPhrase('s1')
    expect(anime.nativePlayer.studyActive).toBe(true)
    anime._ensureNativeSub()
    bridge.listener({ event: 'time', pos: 100, duration: 100, paused: true })
    expect(anime.nativePlayer).not.toBeNull(); expect(autoplay).not.toHaveBeenCalled(); expect(report).not.toHaveBeenCalled()
    anime.closeNative()
    expect(store.active).toBe(false); expect(report).not.toHaveBeenCalled()
    expect(bridge.send).toHaveBeenCalledWith('study', expect.objectContaining({ action: 'stop' }))
  })
  it('mantiene progreso normal con ajustes ocultos y deja de bloquearlo al reanudar explícitamente', async () => {
    const anime = useAnimeStore()
    anime.nativePlayer = { anime: { id: 7 }, ep: { num: 1 }, pos: 10, duration: 100, paused: false, subTracks: [] }
    const report = vi.spyOn(anime, '_reportNativeProgress').mockImplementation(() => {})
    const store = useLanguageStudyStore(); await ready(store); store.hidePanel()
    anime._ensureNativeSub(); bridge.listener({ event: 'time', pos: 20, duration: 100, paused: false })
    expect(report).toHaveBeenCalled(); report.mockClear()
    store.segments = segments; store.playPhrase('s1')
    expect(anime.nativePlayer.studyRepeating).toBe(true)
    anime.nativePause(false)
    expect(anime.nativePlayer.studyRepeating).toBe(false)
    bridge.send.mockClear(); store.close()
    expect(bridge.send.mock.calls.some(([cmd]) => cmd === 'seek')).toBe(false)
  })
  it('no encadena el siguiente episodio mientras se consulta una última línea', async () => {
    const anime = useAnimeStore()
    anime.nativePlayer = { anime: { id: 7, episodes: [] }, ep: { num: 1 }, pos: 99.5, duration: 100, paused: false, subTracks: [] }
    vi.spyOn(anime, '_reportNativeProgress').mockImplementation(() => {})
    const closing = vi.spyOn(anime, 'closeNative').mockImplementation(() => {})
    const store = useLanguageStudyStore(); await ready(store)
    store.segments = [{ id: 'last', start: 99, end: 100, text: 'Last line' }]
    store.inspectPhrase('last')
    anime._ensureNativeSub()
    bridge.listener({ event: 'time', pos: 99.5, duration: 100, paused: true })
    expect(closing).not.toHaveBeenCalled()
    store.dismissInspection()
    bridge.listener({ event: 'time', pos: 99.5, duration: 100, paused: true })
    expect(closing).not.toHaveBeenCalled()
    anime.nativePause(false)
    bridge.listener({ event: 'time', pos: 99.5, duration: 100, paused: false })
    expect(closing).toHaveBeenCalledOnce()
  })
  it('descarta inventario atrasado después de cerrar y aborta la petición', async () => {
    const pending = deferred(); api.post.mockReturnValueOnce(pending.promise)
    const store = useLanguageStudyStore(); const opening = store.open(episode)
    const signal = api.post.mock.calls[0][2].signal
    store.close(); pending.resolve({ tracks }); await opening
    expect(signal.aborted).toBe(true); expect(store.tracks).toEqual([]); expect(store.active).toBe(false)
    expect(bridge.send).toHaveBeenCalledWith('study', expect.objectContaining({ action: 'stop' }))
  })
  it('descarta segmentos atrasados al cambiar pista y eventos de otra sesión', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    const pending = deferred(); api.post.mockReturnValueOnce(pending.promise)
    const selecting = store.selectTrack('en', 'primary')
    api.post.mockResolvedValueOnce({ track_id: 'ja', segments, truncated: false })
    await store.selectTrack('ja', 'primary')
    pending.resolve({ track_id: 'en', segments: [{ ...segments[0], text: 'OLD' }], truncated: false }); await selecting
    bridge.listener({ event: 'study_position', session: 'old', pos: 99, paused: false })
    expect(store.primaryId).toBe('ja'); expect(store.segments).toEqual(segments); expect(store.position).toBe(0)
  })
  it('permite estudiar sin español y configura el ID mpv, no el índice relativo', async () => {
    const store = useLanguageStudyStore(); await ready(store, tracks.slice(0, 2))
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary'); store.playPhrase('s1')
    expect(bridge.send).toHaveBeenCalledWith('study', expect.objectContaining({ action: 'configure', primary_sid: 11, secondary_sid: 0 }))
    expect(bridge.send).toHaveBeenLastCalledWith('study', { action: 'play_phrase', session: store.session, start: 2, end: 4, pause_at_end: true })
  })
  it('asocia sidecar por ruta existente y empieza bajo demanda oculto', async () => {
    useAnimeStore().nativePlayer = { subTracks: [{ external: true, title: 'Ep01.spa.srt', win_path: 'D:\\Anime\\Ep01.spa.srt' }] }
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary'); await store.selectTrack('es', 'secondary')
    expect(store.supportVisible).toBe(false)
    expect(store.secondarySegments).toHaveLength(2)
    expect(bridge.send.mock.calls.some(([, p]) => p.secondary_sid === 35)).toBe(false)
    store.toggleSupport(); expect(store.supportVisible).toBe(true)
    store.setSupportMode('always'); expect(store.supportVisible).toBe(true)
    store.setSupportMode('on-demand'); expect(store.supportVisible).toBe(false)
  })
  it('extrae ayuda real sin requerir pista secundaria cargada ni capacidades mpv', async () => {
    const store = useLanguageStudyStore(); await ready(store, tracks, {})
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary')
    await store.selectTrack('es', 'secondary')
    expect(store.secondaryId).toBe('es'); expect(store.supportError).toBe('')
    expect(store.secondarySegments[0].text).toBe('Primera frase')
    store.position = 3; expect(store.currentSupportSegments).toEqual([])
    store.toggleSupport(); expect(store.currentSupportSegments.map(s => s.text)).toEqual(['Primera frase'])
    store.setDelay('secondary', 1); expect(store.currentSupportSegments).toEqual([])
    store.position = 5.2
    expect(store.currentSupportSegments.map(s => s.text)).toEqual(['Primera frase', 'Segunda frase'])
    store.primaryDelay = -2; expect(store.currentSupportSegments).toHaveLength(2)
    store.setSupportMode('always'); expect(store.supportVisible).toBe(true)
    store.position = 7; expect(store.currentSupportSegments).toEqual([])
  })
  it('descarta ayuda tardía al quitar la pista y al cerrar la sesión', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    const pending = deferred(); api.post.mockReturnValueOnce(pending.promise)
    const selecting = store.selectTrack('es', 'secondary')
    await store.selectTrack('', 'secondary')
    pending.resolve({ track_id: 'es', segments, truncated: false }); await selecting
    expect(store.secondarySegments).toEqual([]); expect(store.secondaryId).toBe('')
    const second = deferred(); api.post.mockReturnValueOnce(second.promise)
    const again = store.selectTrack('es', 'secondary'); store.close()
    second.resolve({ track_id: 'es', segments, truncated: false }); await again
    expect(store.secondarySegments).toEqual([]); expect(store.supportLoading).toBe(false)
  })
  it('separa fallo de ayuda del estudio principal y permite reintentar', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockRejectedValueOnce(new Error('Extracción española falló'))
    await store.selectTrack('es', 'secondary')
    expect(store.supportError).toBe('Extracción española falló'); expect(store.error).toBe('')
    await store.retrySupport(); expect(store.supportError).toBe(''); expect(store.secondarySegments).toHaveLength(2)
  })
  it('oculta ayuda tras fallo nativo hasta recibir una posición válida nueva', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary'); await store.selectTrack('es', 'secondary')
    store.setSupportMode('always'); store.position = 3
    expect(store.currentSupportSegments).toHaveLength(1)
    bridge.listener({ event: 'study_error', session: store.session, error: 'Seek falló' })
    expect(store.currentSupportSegments).toEqual([])
    bridge.listener({ event: 'study_position', session: store.session, pos: NaN })
    expect(store.currentSupportSegments).toEqual([])
    bridge.listener({ event: 'study_position', session: store.session, pos: 3, paused: true })
    expect(store.currentSupportSegments).toHaveLength(1)
  })
  it('guarda desfases separados por episodio/pista y ajusta la frase', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false })
    await store.selectTrack('en', 'primary'); store.setDelay('primary', 1.5); store.playPhrase('s1')
    expect(bridge.send).toHaveBeenLastCalledWith('study', expect.objectContaining({ start: 3.5, end: 5.5 }))
    api.post.mockResolvedValueOnce({ track_id: 'ja', segments, truncated: false }); await store.selectTrack('ja', 'primary')
    expect(store.primaryDelay).toBe(0)
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false }); await store.selectTrack('en', 'primary')
    expect(store.primaryDelay).toBe(1.5)
    api.post.mockResolvedValueOnce({ tracks }); await store.open({ ...episode, episode: 2, local_path: '/private/Ep02.mkv' })
    expect(store.primaryDelay).toBe(0); expect(localStorage.getItem('animanga:language-study')).not.toContain('/private')
  })
  it('se recupera del fallo de extracción sin confundirlo con ausencia de frases', async () => {
    const store = useLanguageStudyStore(); await ready(store)
    api.post.mockRejectedValueOnce(new Error('Archivo ocupado')); await store.selectTrack('en', 'primary')
    expect(store.error).toBe('Archivo ocupado'); expect(store.segments).toEqual([])
    api.post.mockResolvedValueOnce({ track_id: 'en', segments, truncated: false }); await store.retry()
    expect(store.error).toBe(''); expect(store.segments).toEqual(segments)
    bridge.listener({ event: 'study_position', session: store.session, pos: 3, paused: true })
    expect(store.position).toBe(3); expect(store.paused).toBe(true)
    store.playPhrase('s1'); bridge.listener({ event: 'study_phrase_end', session: store.session })
    expect(store.phrasePlaying).toBe(false)
  })
})

it('mantiene la deriva del reproductor fuera del estudio y la restaura al salir', async () => {
  const anime = useAnimeStore(); anime.nativePlayer = { pos: 10, subTracks: [], subSpeed: 1.04 }
  const store = useLanguageStudyStore(); await ready(store)
  expect(bridge.send).toHaveBeenCalledWith('setprop', { name: 'sub-speed', value: '1' })
  bridge.send.mockClear(); store.close()
  expect(bridge.send).toHaveBeenCalledWith('setprop', { name: 'sub-speed', value: '1.04' })
})

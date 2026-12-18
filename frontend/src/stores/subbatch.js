import { defineStore } from 'pinia'
import { api } from '@/lib/api'
import { useUiStore } from '@/stores/ui'
import { useAnimeStore } from '@/stores/anime'
import { useMangaStore } from '@/stores/manga'
import { subtitleBatchKey as key } from '@/lib/subtitleBatchKey'
import { animeEpisodeKey } from '@/lib/anime'

/* Traducción/búsqueda de subtítulos POR LOTES (anime + series/pelis).
 *
 * El backend hace todo el trabajo (escanea idiomas, orquesta en serie premade→IA). Este store solo
 * gobierna el modal: recibe los `items` (episodios con cómo resolver su vídeo + títulos) de quien
 * lo abre, escanea, deja elegir alcance/política y lanza el lote, siguiendo el estado global de Actividad.
 */


export const useSubBatchStore = defineStore('subbatch', {
  state: () => ({
    open: false,
    title: '',
    items: [],            // items originales (con path/info_hash/anime_id/local_path/titles/season)
    scanning: false,
    scanError: '', followError: '', starting: false, cancelling: false,
    scanSequence: 0, translation: null, knownStatuses: {}, jobItems: {},
    episodes: [],         // resultado de /scan: [{episode, es_status, source_langs, recommended, …}]
    summary: null,
    selected: new Set(),  // identidades de episodio (incluyen temporada cuando corresponde)
    policy: 'buscar_o_traducir',
    // Reinyectar: rehacer episodios que YA tienen español (el anterior salió mal). Sin esto el
    // worker los salta con «ya tiene español» y no hay forma de repetirlos desde la UI.
    force: false,
    // Fuente elegida A MANO por episodio: { [ep]: {kind:'premade'|'track'|'external', …} }.
    // Con elección explícita el worker no aplica la política ni cae a otra fuente si falla.
    choices: {},
    picking: 0,           // episodio cuyo selector se está abriendo (o 0)
    // Ejecución
    batchId: '',
    batch: null,          // agregado de GET /<id>
    running: false,
  }),

  getters: {
    activeJob: () => Object.values(useMangaStore().subtitleBatches).find(b => b.status === 'running') || null,
    jobFor: () => title => Object.values(useMangaStore().subtitleBatches)
      .filter(b => b.title === title).sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || (b.started_at || 0) - (a.started_at || 0))[0] || null,
    // Un episodio es elegible si tiene archivo y aún no está en español (o se fuerza).
    processable: (s) => s.episodes.filter(e => e.file_present && e.recommended === 'process'),
    // Rehacer sólo tiene sentido sobre NUESTRO sidecar: el ES incrustado es el oficial del grupo.
    redoable: (s) => s.episodes.filter(e => e.file_present && e.es_status === 'sidecar'),
    itemByEp: (s) => (ep) => s.items.find(i => key(i) === ep),
    // Estado en vivo por episodio durante la ejecución.
    liveOf: (s) => (ep) => s.batch?.items?.find(i => key(i) === ep) || null,
    isCurrent: (s) => (item) => s.batch?.current_episode != null && key(item) === key({
      episode: s.batch.current_episode, season: s.batch.current_season, episode_key: s.batch.current_episode_key,
    }),
    // Al REABRIR un lote en marcha no hay escaneo, así que la lista sale del propio lote. El
    // escaneo trae más (idioma detectado, fuentes), pero para mirar el progreso basta con esto.
    filas: (s) => s.batchId && s.batch ? (s.batch.items || []).map(i => ({ ...i, file_present: true })) : s.episodes,
    // Progreso REAL: episodios terminados + la fracción del que está en curso.
    pctLote: (s) => {
      const b = s.batch
      if (!b || !b.total) return 0
      const frac = Math.min(100, b.current_progress || 0) / 100
      return Math.min(100, ((b.done || 0) + frac) / b.total * 100)
    },
  },

  actions: {
    openFor({ title, items }) {
      const active = this.jobFor(title)
      if (active?.status === 'running') { this.reopen(active.batch_id, title, items); return }
      this.scanSequence++
      this.scanError = ''; this.followError = ''
      this.open = true
      this.title = title || ''
      this.items = items || []
      this.episodes = []
      this.summary = null
      this.selected = new Set()
      this.policy = 'buscar_o_traducir'
      this.force = false
      this.choices = {}
      this.batchId = ''
      this.batch = null
      this.running = false
      this.runScan()
    },

    close() {
      this.open = false

    },

    /** Vuelve a ABRIR un lote que ya está corriendo, sin re-escanear ni arrancar otro.
     *
     * `openFor` no vale para esto: resetea `batchId`/`batch` y lanza un escaneo nuevo, así que
     * cerrar el modal con un lote en marcha dejaba la única vista detallada del progreso
     * inaccesible durante los 40 minutos que dura. Se entra desde el Centro de Actividad. */
    reopen(batchId, title, items, show = true) {
      if (!batchId) return
      this.scanError = ''; this.followError = ''; this.scanning = false
      if (this.batchId !== batchId) {
        this.scanSequence++; this.episodes = []; this.summary = null
        this.items = this.jobItems[batchId] || []
        this.choices = {}; this.force = false; this.picking = 0; this.translation = null
      }
      if (items) this.items = items
      this.open = show; this.title = title || this.title; this.batchId = batchId
      const batch = useMangaStore().subtitleBatches[batchId]
      this.batch = batch || { batch_id: batchId, status: 'running', items: [] }
      this.running = this.batch.status === 'running'
      this.selected = new Set((this.batch.items || []).map(key))
      this.refreshBatch(batchId)
    },

    async runScan() {
      if (!this.items.length) return
      const sequence = ++this.scanSequence
      this.scanning = true; this.scanError = ''
      try {
        const d = await api.post('/api/subtitle/batch/scan', { items: this.items })
        if (sequence !== this.scanSequence) return
        this.items = d.items || this.items
        this.episodes = d.episodes || []; this.summary = d.summary || null
        this.translation = d.translation || null
        this.selected = new Set(this.processable.map(key))
      } catch (e) {
        if (sequence === this.scanSequence) this.scanError = e.message || 'No se pudieron comprobar los episodios.'
      } finally { if (sequence === this.scanSequence) this.scanning = false }
    },

    toggle(ep) {
      const s = new Set(this.selected)
      s.has(ep) ? s.delete(ep) : s.add(ep)
      this.selected = s
    },
    selectAll() { this.selected = new Set(this.episodes.filter(e => e.file_present).map(key)) },
    selectNone() { this.selected = new Set() },
    selectProcess() { this.selected = new Set(this.processable.map(key)) },
    // Rehacer los ya hechos: sin `force` el worker los saltaría, así que van juntos.
    selectRedo() { this.force = true; this.selected = new Set(this.redoable.map(key)) },
    setPolicy(p) { this.policy = p },
    setForce(v) { this.force = !!v },

    /* Elegir A MANO la fuente de UN episodio, con el mismo selector del clic derecho → Traducir.
     * Se reutiliza `translateSubs` en modo `onPick`: en vez de lanzar la traducción, devuelve lo
     * elegido y aquí se apunta para el lote. Es una llamada de red por episodio (busca premade en
     * OpenSubtitles y compañía), por eso es bajo demanda y no parte del escaneo. */
    async pickSource(ep) {
      const item = this.itemByEp(ep)
      if (!item) return
      const anime = useAnimeStore()
      this.picking = ep
      const sequence = this.scanSequence
      try {
        await anime.translateSubs(
          { id: item.anime_id || '', title: this.title },
          {
            num: item.episode, season: item.season || 1, titles: item.titles || [],
            ep_type: item.ep_type || 'episode', info_hash: item.info_hash || '',
            episode_key: item.episode_key || '', relative_path: item.relative_path || '',
            local_path: item.local_path || item.path || '',
          },
          {
            policy: this.policy,
            onPick: (choice) => {
              if (sequence !== this.scanSequence) { anime.subTrackModal = null; return }
              this.choices = { ...this.choices, [ep]: choice }
              this.selected = new Set(this.selected).add(ep)   // elegir fuente = querer procesarlo
              anime.subTrackModal = null
            },
          },
        )
      } finally { if (sequence === this.scanSequence) this.picking = 0 }
    },

    clearChoice(ep) {
      const c = { ...this.choices }
      delete c[ep]
      this.choices = c
    },

    async start() {
      if (this.starting || this.running) return
      const ui = useUiStore()
      const chosen = this.items
        .filter(i => this.selected.has(key(i)))
        .map(i => {
          const choice = this.choices[key(i)]
          return choice && (this.policy !== 'solo_ia' || choice.kind === 'track') ? { ...i, choice } : i
        })
      if (!chosen.length) { ui.toast('Selecciona al menos un episodio', 'warn'); return }
      const title = this.title, sequence = this.scanSequence
      this.starting = true
      try {
        const d = await api.post('/api/subtitle/batch/start',
          { items: chosen, policy: this.policy, title, force: this.force })
        if (d.error) { ui.toast(d.error, 'error'); return }
        const batch = d.batch || { batch_id: d.batch_id, title, status: 'running', total: chosen.length, done: 0, items: chosen.map(i => ({ ...i, status: 'pending' })) }
        this.jobItems[d.batch_id] = chosen
        this.knownStatuses[d.batch_id] = 'running'
        const manga = useMangaStore()
        manga.subtitleBatches = { ...manga.subtitleBatches, [d.batch_id]: batch }
        if (this.title === title && this.scanSequence === sequence) {
          this.batchId = d.batch_id; this.batch = batch; this.running = true
        }
        this.refreshBatch(d.batch_id)
      } catch (e) {
        if (e?.status === 409) ui.toast('Ya hay un lote en curso', 'warn')
        else ui.toast(e.message || 'No se pudo iniciar el trabajo', 'error')
      } finally { this.starting = false }
    },

    async retryFailed() {
      if (this.starting || this.running || this.activeJob || !this.batch?.can_retry) return
      const { batchId, scanSequence, items, title } = this
      this.starting = true
      try {
        const d = await api.post(`/api/subtitle/batch/${batchId}/retry`, {})
        const batch = d.batch
        if (!batch?.batch_id) throw new Error('No se pudo preparar el reintento.')
        const manga = useMangaStore()
        manga.subtitleBatches = { ...manga.subtitleBatches, [batch.batch_id]: batch }
        this.knownStatuses[batch.batch_id] = 'running'
        this.jobItems[batch.batch_id] = items
        if (this.batchId === batchId && this.scanSequence === scanSequence)
          this.reopen(batch.batch_id, title, items, this.open)
      } catch (e) {
        useUiStore().toast(e.message || 'No se pudo reintentar el lote.', 'error')
      } finally { this.starting = false }
    },

    syncBatches(batches) {
      for (const [id, batch] of Object.entries(batches)) {
        if (this.knownStatuses[id] === 'running' && batch.status !== 'running') this.finishBatch(batch)
        this.knownStatuses[id] = batch.status
        if (this.batchId === id) {
          this.batch = batch; this.running = batch.status === 'running'; this.followError = ''
          if (batch.translation) this.translation = batch.translation
        }
      }
      this.knownStatuses = Object.fromEntries(Object.entries(this.knownStatuses).filter(([id]) => id in batches))
    },

    async refreshBatch(id = this.batchId) {
      if (!id) return
      const manga = useMangaStore()
      const previous = manga.subtitleBatches[id]
      try {
        const batch = await api.get(`/api/subtitle/batch/${id}`)
        // Un evento de Actividad puede haber actualizado este lote durante la consulta.
        if (manga.subtitleBatches[id] !== previous) return
        if (batch?.batch_id !== id) throw new Error('Respuesta de progreso inválida.')
        manga.subtitleBatches = { ...manga.subtitleBatches, [id]: batch }
        this.syncBatches(manga.subtitleBatches)
      } catch (e) { if (this.batchId === id && manga.subtitleBatches[id] === previous) this.followError = e.message || 'No se pudo actualizar el progreso.' }
    },

    finishBatch(batch) {
      const ui = useUiStore(), items = batch.items || []
      const done = items.filter(i => i.status === 'done').length
      const errors = items.filter(i => i.status === 'error').length
      if (batch.status === 'interrupted') ui.toast(`Trabajo interrumpido · ${done} episodios preparados`, 'warn', 8000)
      else if (batch.status === 'cancelled') ui.toast('Trabajo de subtítulos detenido', 'info')
      else if (batch.status === 'error' || errors) ui.toast(`${done} episodios preparados · ${errors || 1} requieren revisión`, 'warn', 8000)
      else ui.toast(`Subtítulos preparados · ${done} episodios`, 'ok', 8000)
      if (this.batchId === batch.batch_id) for (const i of items) if (i.status === 'done') this.clearChoice(key(i))
      const sourceItems = this.jobItems[batch.batch_id] || (this.batchId === batch.batch_id ? this.items : [])
      const anime = useAnimeStore(), player = anime.nativePlayer
      const playingKey = player && key({ episode: player.ep.num, season: player.ep.season,
        episode_key: player.isLive ? undefined : animeEpisodeKey(player.ep) })
      if (player && sourceItems.some(item => key(item) === playingKey
        && (player.isLive ? (item.path || item.local_path) === player.ep.local_path : String(item.anime_id) === String(player.anime.id))
        && items.some(done => key(done) === key(item) && done.status === 'done')))
        anime.refreshNativeSubtitles(anime.subKey(player.anime, player.ep))
      delete this.jobItems[batch.batch_id]
    },

    prepareAgain() {
      const choices = this.choices, force = this.force
      this.openFor({ title: this.title, items: this.items })
      this.choices = choices; this.force = force
    },

    async cancel(hard = false) {
      if (!this.batchId || this.cancelling) return
      this.cancelling = true
      const id = this.batchId
      try { await api.post(`/api/subtitle/batch/${id}/cancel`, { hard }); await this.refreshBatch(id) }
      catch (e) { useUiStore().toast(e.message || 'No se pudo detener el trabajo', 'error') }
      finally { this.cancelling = false }
    },
  },
})

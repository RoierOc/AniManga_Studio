<script setup>
import { usePrisma } from '@/lib/usePrisma'
import { tintArtwork } from '@/lib/prismaPalette'
import TaskProgress from '@/components/ui/TaskProgress.vue'
import { rememberedRef } from '@/lib/viewMemory'
import { computed, onMounted, ref, watch } from 'vue'
import { useAnimeStore } from '@/stores/anime'
import { useUiStore } from '@/stores/ui'
import { formatBytes, formatSpeed, formatEta, qbtStateLabel } from '@/lib/format'
import { parseRelease, matchLibrary } from '@/lib/anime'
import { imgProxy } from '@/lib/img'
import ContentToolbar from '@/components/ui/ContentToolbar.vue'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import FolderPicker from '@/components/ui/FolderPicker.vue'
import MediaQueue from '@/components/media/MediaQueue.vue'
import { useGridKeyboard } from '@/lib/useGridKeyboard'
import { groupAnimeDownloads } from '@/lib/animeDownloads'
import QbtBandwidth from '@/components/anime/QbtBandwidth.vue'

const prisma = usePrisma()
const store = useAnimeStore()
const ui = useUiStore()
const priorityPending = ref(new Set())
async function prioritize(torrent) {
  if (priorityPending.value.has(torrent.hash)) return
  priorityPending.value.add(torrent.hash)
  try { await store.qbtAction('priority', torrent.hash) }
  finally { priorityPending.value.delete(torrent.hash) }
}

// Los dos botones de quitar están juntos y solo este BORRA el vídeo: confirmación obligatoria.
async function removeWithFiles(t) {
  if (await ui.confirm({ title: 'Borrar archivos', danger: true, confirmLabel: 'Borrar del disco',
      body: `¿Borrar los archivos de "${t.name}"?\nEsto elimina el vídeo del disco, no solo el torrent.` }))
    store.qbtAction('delete', t.hash, true)
}

const pathInput = ref('')
const browsing = ref(false)
watch(() => store.dlSettings.download_path, (v) => { pathInput.value = v || '' }, { immediate: true })

const checked = ref(false)
watch(() => checked.value && store.qbt.connected, (connected, _, onCleanup) => {
  if (!connected) return
  onCleanup(() => store.stopQbtPolling())
  store.startQbtPolling()
})
onMounted(async () => {
  store.loadDlSettings()
  // Los pósters salen de cruzar el release con TU biblioteca, y esta vista se puede abrir sin
  // haber pasado por «Mi Anime» — sin esto, la mayoría de filas quedaban sin portada.
  if (!store.library.length) store.loadLibrary(true)
  await store.checkQbt()
  checked.value = true
})

const isDone = (t) => t.progress >= 100
// qBittorrent reports paused as 'pausedDL/UP' (v4) or 'stoppedDL/UP' (v5).
const isPaused = (t) => /^(paused|stopped)/.test(t.state || '')
const globalBusy = ref(false)
const globalGroups = computed(() => [
  { id: 'downloads', label: 'Descargas', pauseLabel: 'Pausar todas las descargas', resumeLabel: 'Reanudar todas las descargas', done: false },
  { id: 'seeding', label: 'Sembrado', pauseLabel: 'Pausar todo el sembrado', resumeLabel: 'Reanudar todo el sembrado', done: true },
].map(group => {
  const torrents = store.qbtTorrents.filter(t => isDone(t) === group.done)
  return { ...group, active: torrents.filter(t => !isPaused(t)), paused: torrents.filter(isPaused) }
}))
async function globalAction(action, torrents) {
  if (globalBusy.value || store.qbtLoading || store.qbtError || !torrents.length) return
  globalBusy.value = true
  // Hashes explícitos: una petición para todo el grupo, nunca «all» ni la lista filtrada.
  try { await store.qbtAction(action, [...new Set(torrents.map(t => t.hash))].join('|')) }
  finally { globalBusy.value = false }
}

/* La vista mostraba los 87 torrents de golpe y MEDIDO ninguno estaba descargando (83 detenidos
   sembrando + 4 en cola de subida): la pantalla cuyo trabajo es «qué se está bajando ahora» era
   una lista de cosas terminadas. Por defecto se ven las activas; lo terminado sigue a un clic. */
const FILTROS = [
  { id: 'activas',   label: 'Descargando' },
  { id: 'sembrando', label: 'Sembrando' },
  { id: 'todas',     label: 'Todas' },
]
const filtro = rememberedRef('anime:downloads:filter', 'activas')
const busca = rememberedRef('anime:downloads:search', '')

// Un torrent + lo que se puede saber de él: serie, episodio y el póster de tu biblioteca.
const filas = computed(() => store.qbtTorrents.map(t => {
  const r = parseRelease(t.name)
  const anime = matchLibrary(r.title, store.library)
  return { t, r, anime, cover: anime?.cover || '' }
}))

const cuenta = computed(() => ({
  activas:   filas.value.filter(f => !isDone(f.t)).length,
  sembrando: filas.value.filter(f => isDone(f.t)).length,
  todas:     filas.value.length,
}))
const filtros = computed(() => FILTROS.map(f => ({ ...f, n: cuenta.value[f.id] })))

// Con 87 torrents sembrando y ninguno bajando, la vista entera era un cartel en el tercio
// superior y 700 px de negro debajo, más un botón para ver lo que ya tenemos aquí mismo. Si no
// hay nada activo, se enseñan los terminados directamente y se avisa arriba; el filtro NO cambia,
// así que la pestaña «Descargando» sigue diciendo la verdad sobre lo que hay descargando.
const cayendoASembrando = computed(() =>
  filtro.value === 'activas' && !busca.value.trim() &&
  !filas.value.some(f => !isDone(f.t)) && cuenta.value.sembrando > 0)

const visibles = computed(() => {
  const q = busca.value.trim().toLowerCase()
  const modo = cayendoASembrando.value ? 'sembrando' : filtro.value
  return filas.value.filter(f => {
    if (modo === 'activas' && isDone(f.t)) return false
    if (modo === 'sembrando' && !isDone(f.t)) return false
    return !q || f.r.title.toLowerCase().includes(q) || f.t.name.toLowerCase().includes(q)
  })
})

const groups = computed(() => groupAnimeDownloads(visibles.value))
const expanded = rememberedRef('anime:downloads:expanded', new Set())
function toggleGroup(key) {
  if (expanded.value.has(key)) expanded.value.delete(key)
  else expanded.value.add(key)
}
const { selected: selectedHashes, count: selectedCount, clear: clearSelection, onKey: onGridKey, onSelect: onGridSelect } =
  useGridKeyboard(() => groups.value.filter(g => expanded.value.has(g.key)).flatMap(g => g.rows.map(({ t }) => t.hash)))
const selectedRows = computed(() => visibles.value.filter(({ t }) => selectedHashes.value.has(String(t.hash))))
const selectedActive = computed(() => selectedRows.value.filter(({ t }) => !isDone(t) && !isPaused(t)))
const selectedPaused = computed(() => selectedRows.value.filter(({ t }) => !isDone(t) && isPaused(t)))

async function batchQbtAction(action, rows) {
  if (globalBusy.value) return
  globalBusy.value = true
  try {
    const result = await store.qbtActionBatch(action, rows.map(({ t }) => t.hash))
    if (result?.successful) clearSelection()
  } finally { globalBusy.value = false }
}

function selectTorrent(hash, e) { return onGridSelect(hash, e) }

// «T1 · Ep 3 · 1080p», sin las partes que no se saben (y sin el `·` huérfano de cada una).
function detalle(r) {
  return [
    r.season != null ? `T${r.season}` : '',
    r.batch ? 'Temporada completa' : (r.episode != null ? `Ep ${r.episode}` : ''),
    r.quality,
  ].filter(Boolean).join(' · ')
}

const ajustes = ref(false)
</script>

<template>
  <div class="dl">
    <!-- Sin titular: la barra superior ya dice «Descargas» a 15 px de aquí, y un <h1> de 48 px
         repitiendo la misma palabra no informa de nada. Mi Anime —la vista mejor resuelta— tampoco
         tiene titular: el contenido empieza arriba. Lo que sí aporta (el estado de qBittorrent) se
         queda. -->
    <header class="dl__head stagger">
      <div v-if="store.qbt.connected && store.qbtTorrents.length" class="dl__global" :aria-busy="globalBusy">
        <div v-for="group in globalGroups" :key="group.id" class="dl__global-group" role="group" :aria-label="group.label">
          <span>{{ group.label }}</span>
          <button class="dl__selection-action" :aria-label="group.pauseLabel" :data-tip="group.pauseLabel + ' (sin aplicar filtros)'"
                  :disabled="globalBusy || store.qbtLoading || !!store.qbtError || !group.active.length" @click="globalAction('pause', group.active)">
            <Icon name="pause" :size="13" /> Pausar {{ group.active.length }}
          </button>
          <button v-if="group.paused.length" class="dl__selection-action" :aria-label="group.resumeLabel" :data-tip="group.resumeLabel + ' (sin aplicar filtros)'"
                  :disabled="globalBusy || store.qbtLoading || !!store.qbtError" @click="globalAction('resume', group.paused)">
            <Icon name="play" :size="13" /> Reanudar {{ group.paused.length }}
          </button>
        </div>
      </div>
      <div class="dl__conn" style="--i:0" :class="{ 'is-on': store.qbt.connected }">
        <span class="dl__conn-dot" />
        {{ store.qbt.connected ? `qBittorrent ${store.qbt.version}` : 'Desconectado' }}
      </div>
    </header>

    <!-- Not connected → config -->
    <div v-if="!store.qbt.connected" class="qcfg">
      <Icon name="download" :size="30" />
      <p>Conecta tu qBittorrent (WebUI) para gestionar descargas.</p>
      <div class="qcfg__form">
        <input v-model="store.qbt.url" placeholder="http://localhost:8080" />
        <input v-model="store.qbt.username" placeholder="Usuario" />
        <input v-model="store.qbt.password" type="password" placeholder="Contraseña" />
        <button class="btn" @click="store.configureQbt()">Conectar</button>
      </div>
    </div>

    <template v-else>
      <QbtBandwidth />
      <!-- Ajustes de carpeta: es configuración, no contenido. Ocupaba el sitio de honor cada vez
           que entrabas a mirar una descarga; ahora se despliega cuando la buscas. -->
      <section v-if="ajustes" class="loc">
        <div class="loc__head">
          <Icon name="folder" :size="16" />
          <div>
            <span class="loc__title">Carpeta de descargas</span>
            <p class="loc__hint">Dónde se guardan las series nuevas (cada anime en su subcarpeta). Útil para usar otro disco y no llenar C:.</p>
          </div>
        </div>
        <div class="loc__row">
          <input v-model="pathInput" class="loc__input" :placeholder="store.dlSettings.qbt_default || 'D:\\Anime'" spellcheck="false" />
          <button class="loc__btn" @click="browsing = true"><Icon name="folder" :size="14" /> Explorar</button>
          <button class="loc__btn loc__btn--save" @click="store.saveDlPath(pathInput)">Guardar</button>
        </div>
        <p class="loc__cur">
          <template v-if="store.dlSettings.download_path">Actual: <code>{{ store.dlSettings.download_path }}</code></template>
          <template v-else>Usando la carpeta por defecto de qBittorrent<template v-if="store.dlSettings.qbt_default">: <code>{{ store.dlSettings.qbt_default }}</code></template>. Deja el campo vacío y guarda para volver a ella.</template>
        </p>
      </section>

      <!-- La cola de Sonarr/Radarr, ARRIBA y no en una vista propia: sus descargas ya salen en la
           lista de torrents de abajo, pero sólo aquí se ve si un fichero al 100 % está atascado
           importando. Se dibuja sola cuando hay algo; si no usas Cine, no existe. -->
      <MediaQueue />

      <ContentToolbar :filters="filtros" v-model:filter="filtro"
                      v-model:search="busca" search-placeholder="Buscar en la cola…">
        <template #extra>
          <button class="ti" :class="{ 'is-on': ajustes }" aria-label="Carpeta de descargas" data-tip="Carpeta de descargas"
                  @click="ajustes = !ajustes"><Icon name="folder" :size="14" /></button>
        </template>
      </ContentToolbar>

      <div v-if="store.qbtLoading && !store.qbtTorrents.length" class="center"><Spinner /></div>
      <!-- qBittorrent apagado (o la VPN caída) NO es «no hay descargas»: son estados distintos y
           el segundo te haría creer que tus torrents desaparecieron. -->
      <ErrorState v-else-if="store.qbtError" title="No se pudo hablar con qBittorrent."
                  hint="Comprueba que está abierto y, si usas VPN, que sigue conectada."
                  :detail="store.qbtError" @retry="store.loadQbt()" />
      <EmptyState v-else-if="!store.qbtTorrents.length" icon="download" title="No hay descargas activas."
                  hint="Lo que descargues desde Buscar Anime aparecerá aquí." />
      <!-- «Nada bajando ahora» NO es «no tienes torrents»: con 87 sembrando, decir lo segundo
           te haría pensar que se han perdido. -->
      <EmptyState v-else-if="!visibles.length && filtro === 'activas'" full icon="download"
                  title="No hay nada descargando ahora."
                  hint="Lo que envíes a qBittorrent desde Buscar Anime aparecerá aquí." />
      <EmptyState v-else-if="!visibles.length" full icon="search" title="Nada coincide con la búsqueda." />

      <div v-else class="dl__list" @keydown="onGridKey">
        <div v-if="selectedCount" class="dl__selection" aria-live="polite">
          <span>{{ selectedCount }} marcada(s)</span>
          <button v-if="selectedActive.length" type="button" class="dl__selection-action"
                  :disabled="globalBusy" @click="batchQbtAction('pause', selectedActive)">
            Pausar {{ selectedActive.length }}
          </button>
          <button v-if="selectedPaused.length" type="button" class="dl__selection-action"
                  :disabled="globalBusy" @click="batchQbtAction('resume', selectedPaused)">
            Reanudar {{ selectedPaused.length }}
          </button>
          <button type="button" data-tip="Quitar marcas" @click="clearSelection">Limpiar</button>
        </div>
        <p v-if="cayendoASembrando" class="dl__nota">
          No hay nada descargando ahora — estos son tus {{ cuenta.sembrando }} torrents terminados.
        </p>
        <section v-for="g in groups" :key="g.key" class="dl__group" data-artwork role="group" :aria-label="g.title">
          <button class="dl__group-head" type="button" :aria-expanded="expanded.has(g.key)" @click="toggleGroup(g.key)">
            <img v-if="prisma && g.rows[0].anime?.banner" class="dl__panorama" alt="" loading="lazy"
                 :src="imgProxy(g.rows[0].anime.banner, 900)" @load="tintArtwork" @error="$event.target.hidden = true" />
            <img v-if="g.cover" :src="imgProxy(g.cover, 96)" alt="" loading="lazy" decoding="async" />
            <span class="dl__group-title">{{ g.title }}<small v-if="g.season != null"> · T{{ g.season }}</small>
              <small class="dl__group-summary">{{ g.rows.length === 1 ? detalle(g.rows[0].r) : `${g.rows.length} torrents` }} · {{ g.active ? `${g.active} pendientes` : 'Completado' }}</small>
            </span>
            <span v-if="g.progress != null" class="dl__group-progress">
              <span>{{ g.progress }}% · {{ formatBytes(g.downloaded) }} / {{ formatBytes(g.size) }}</span>
              <TaskProgress :value="g.progress" :label="`Progreso de ${g.title}`" />
            </span>
            <span v-if="g.speed">↓ {{ formatSpeed(g.speed) }}
              <small v-if="prisma && g.size && g.active" class="dl__group-summary">≈ {{ formatEta(Math.ceil((g.size - g.downloaded) / g.speed)) }}</small></span>
            <Icon :name="expanded.has(g.key) ? 'collapse' : 'expand'" :size="16" />
          </button>
        <div v-if="expanded.has(g.key)" role="listbox" :aria-label="'Torrents de ' + g.title" :aria-multiselectable="true">
        <div v-for="{ t, r, cover } in g.rows" :key="t.hash" class="trow"
             :class="{ 'trow--done': isDone(t), 'trow--selected': selectedHashes.has(String(t.hash)) }"
             data-grid-item :data-grid-key="t.hash" role="option" tabindex="0"
             :aria-selected="selectedHashes.has(String(t.hash))" @click="selectTorrent(t.hash, $event)">
          <!-- Sin blur-up: la caja mide 44 px, así que el micro-thumb de 28 px no es un
               placeholder, es prácticamente la imagen final. Una petición por fila, no dos. -->
          <div class="trow__poster">
            <img v-if="cover" :src="imgProxy(cover, 96)" :alt="r.title" loading="lazy" decoding="async" />
            <Icon v-else name="download" :size="16" />
          </div>
          <div class="trow__main">
            <div class="trow__name" :data-tip="t.name">{{ r.title }}</div>
            <div v-if="detalle(r)" class="trow__meta">{{ detalle(r) }}</div>
            <TaskProgress class="trow__bar" :value="t.progress" :state="isDone(t) ? 'done' : isPaused(t) ? 'paused' : /error|missingFiles/i.test(t.state) ? 'error' : 'active'" :label="`Progreso de ${r.title}`" />
            <div class="trow__stats">
              <span class="trow__state" :class="{ 'is-dl': !isDone(t) }">{{ qbtStateLabel(t.state) }}</span>
              <span v-if="!isDone(t) && t.priority > 0" class="muted">Cola {{ t.priority }}</span>
              <span v-if="!isDone(t)">{{ Math.round(t.progress) }}%</span>
              <span class="muted">{{ formatBytes(t.size) }}</span>
              <span v-if="!isDone(t)" class="trow__speed">↓ {{ formatSpeed(t.dlspeed) }}</span>
              <span v-if="!isDone(t)" class="muted">{{ formatEta(t.eta) }}</span>
              <span class="muted">{{ t.num_seeds }}S / {{ t.num_leechs }}L</span>
            </div>
          </div>
          <div class="trow__actions" @click.stop>
            <button v-if="!isDone(t)" class="ti" :class="{ 'is-on': t.priority === 1 }"
                    :disabled="t.priority === 1 || priorityPending.has(t.hash)" aria-label="Descargar este primero"
                    :data-tip="t.priority === 1 ? 'Primero en la cola' : 'Descargar este primero'"
                    @click="prioritize(t)"><Icon name="star" :size="14" /></button>
            <button class="ti" :class="{ 'is-on': isPaused(t) }" :data-tip="isPaused(t) ? 'Reanudar' : 'Pausar'"
                    @click="store.qbtAction(isPaused(t) ? 'resume' : 'pause', t.hash)">
              <Icon :name="isPaused(t) ? 'play' : 'pause'" :size="14" />
            </button>
            <button class="ti" data-tip="Verificar" @click="store.qbtAction('recheck', t.hash)"><Icon name="refresh" :size="14" /></button>
            <!-- Quitar de qBittorrent CONSERVANDO los archivos: la forma de dejar de sembrar sin
                 perder el episodio. Es la acción habitual, por eso va antes y sin estilo de peligro. -->
            <button class="ti" data-tip="Dejar de sembrar (conserva los archivos)"
                    @click="store.qbtAction('delete', t.hash, false)"><Icon name="close" :size="14" /></button>
            <button class="ti ti--danger" data-tip="Eliminar CON los archivos"
                    @click="removeWithFiles(t)"><Icon name="trash" :size="14" /></button>
          </div>
        </div>
        </div>
        </section>
      </div>
    </template>

    <FolderPicker v-model:open="browsing" title="Elegir carpeta de descargas de anime"
                  @pick="p => store.saveDlPath(p.win || p.path)" />
  </div>
</template>

<style scoped>
.dl { max-width: var(--content-max); margin: 0 auto; padding: 0 var(--s-6) var(--s-8); }
.dl__group { border-bottom: 1px solid var(--line); }
.dl__group-head { width: 100%; display: flex; align-items: center; flex-wrap: wrap; gap: var(--s-3); padding: var(--s-3); text-align: left; color: var(--ink-soft); font-size: var(--fs-xs); }
.dl__group-head:hover { background: var(--surface); }
.dl__group-head:focus-visible { outline: 2px solid var(--azure); outline-offset: -2px; }
.dl__group-head img { width: 2.5rem; height: 3.5rem; object-fit: cover; border-radius: var(--r-xs); }
.dl__group-summary { display: block; margin-top: var(--s-1); color: var(--ink-soft); font-size: var(--fs-xs); font-weight: 400; }
.dl__group-progress { display: grid; gap: var(--s-2); min-width: 10rem; font-variant-numeric: tabular-nums; }
.dl__group-title { flex: 1; min-width: 10rem; color: var(--ink); font-size: var(--fs-sm); font-weight: 600; }

/* download location */
.loc { margin-bottom: var(--s-5); padding: var(--s-4); border: 1px solid var(--line-2); border-radius: var(--r-md); background: var(--surface); }
.loc__head { display: flex; align-items: flex-start; gap: var(--s-3); color: var(--azure); }
.loc__title { font-weight: 600; color: var(--ink); }
.loc__hint { font-size: var(--fs-xs); color: var(--ink-faint); margin-top: 2px; }
.loc__row { display: flex; gap: var(--s-2); margin-top: var(--s-3); flex-wrap: wrap; }
.loc__input { flex: 1; min-width: 12.5rem; padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); background: var(--base); border: 1px solid var(--line-2); color: var(--ink); font-size: var(--fs-sm); font-family: var(--font-mono); }
.loc__input:focus { outline: none; border-color: var(--azure); }
.loc__btn { display: inline-flex; align-items: center; gap: 0.375rem; padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); font-size: var(--fs-sm); color: var(--ink-soft); border: 1px solid var(--line-2); transition: all var(--t-fast); }
.loc__btn:hover { color: var(--ink); border-color: var(--line-strong); }
.loc__btn--save { background: var(--azure); color: #fff; border-color: transparent; font-weight: 600; }
.loc__btn--save:hover:not(:disabled) { background: var(--azure-bright); color: #fff; }
.loc__btn--save:disabled { opacity: .5; cursor: not-allowed; }
.loc__cur { margin-top: var(--s-2); font-size: var(--fs-xs); color: var(--ink-faint); }
.loc__cur code { font-family: var(--font-mono); color: var(--ink-soft); }

/* folder picker */
/* Acciones globales a la izquierda; el estado de qBittorrent conserva su sitio a la derecha. */
.dl__head { display: flex; align-items: flex-end; justify-content: flex-end; flex-wrap: wrap; gap: var(--s-4); padding: var(--s-5) 0 var(--s-3); }
.dl__global { display: flex; flex-wrap: wrap; gap: var(--s-4); margin-right: auto; }
.dl__global-group { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s-2); color: var(--ink-soft); font-size: var(--fs-xs); }
.dl__global-group button { display: inline-flex; align-items: center; gap: var(--s-1); min-height: 2rem; }
.dl__global-group button:disabled { opacity: .5; cursor: not-allowed; }
.dl__global-group button:focus-visible { outline: 2px solid var(--azure-bright); outline-offset: 2px; }
.eyebrow { display: flex; align-items: center; gap: var(--s-2); font-family: var(--font-mono); font-size: var(--fs-2xs); letter-spacing: var(--tracking-caps); color: var(--azure); margin-bottom: var(--s-2); }
.tick { width: 0.875rem; height: 1px; background: var(--azure); box-shadow: 0 0 8px var(--azure-glow); }

.dl__conn { display: inline-flex; align-items: center; gap: var(--s-2); padding: 0.375rem 0.875rem; border-radius: var(--r-pill); font-size: var(--fs-xs); color: var(--ink-faint); border: 1px solid var(--line); }
.dl__conn.is-on { color: var(--jade); border-color: color-mix(in srgb, var(--jade) 30%, transparent); }
.dl__conn-dot { width: 0.4375rem; height: 0.4375rem; border-radius: 50%; background: var(--ink-ghost); }
.dl__conn.is-on .dl__conn-dot { background: var(--jade); box-shadow: 0 0 10px color-mix(in srgb, var(--jade) 60%, transparent); }

.qcfg { display: flex; flex-direction: column; align-items: center; gap: var(--s-3); padding: var(--s-8) var(--s-4); color: var(--ink-faint); text-align: center; }
.qcfg__form { display: flex; flex-wrap: wrap; gap: var(--s-2); justify-content: center; margin-top: var(--s-2); }
.qcfg__form input { padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); background: var(--surface); border: 1px solid var(--line-2); color: var(--ink); font-size: var(--fs-sm); min-width: 11.25rem; }
.qcfg__form input:focus { outline: none; border-color: var(--azure); }

.btn { padding: var(--s-2) var(--s-5); border-radius: var(--r-sm); background: var(--azure); color: #fff; font-weight: 600; font-size: var(--fs-sm); transition: background var(--t-fast); }
.btn:hover { background: var(--azure-bright); }

.center { display: grid; place-items: center; padding: var(--s-8); }
.empty { display: flex; flex-direction: column; align-items: center; gap: var(--s-3); padding: var(--s-8) 0; color: var(--ink-faint); }

.dl__list { display: flex; flex-direction: column; gap: var(--s-2); }
.dl__selection { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s-3); padding: var(--s-2) var(--s-3); border: 1px solid color-mix(in srgb, var(--azure) 34%, transparent); border-radius: var(--r-md); background: var(--azure-haze); color: var(--azure-bright); font-size: var(--fs-xs); }
.dl__selection-action { padding: var(--s-1) var(--s-2); border: 1px solid var(--azure); border-radius: var(--r-sm); color: var(--azure-bright); font-size: var(--fs-xs); }
.dl__selection-action:hover { background: color-mix(in srgb, var(--azure) 14%, transparent); }
.dl__selection > button:last-child { margin-left: auto; color: var(--ink-soft); font-size: var(--fs-xs); text-decoration: underline; text-underline-offset: 2px; }
.dl__nota { color: var(--ink-faint); font-size: var(--fs-sm); margin-bottom: var(--s-1); }
.trow { display: flex; align-items: center; gap: var(--s-4); padding: var(--s-3) var(--s-4); border-radius: var(--r-md); background: var(--surface); border: 1px solid var(--line); transition: border-color var(--t-fast); }
.trow:hover { border-color: var(--line-strong); }
.trow--selected { border-color: var(--azure); box-shadow: 0 0 0 1px var(--azure-glow); }
.trow--done { opacity: .72; }
.trow__poster {
  position: relative; flex-shrink: 0; width: 2.75rem; aspect-ratio: 2 / 3; overflow: hidden;
  border-radius: var(--r-sm); background: var(--surface-2);
  display: grid; place-items: center; color: var(--ink-ghost);
}
.trow__poster img { width: 100%; height: 100%; object-fit: cover; }
.trow__main { flex: 1; min-width: 0; }
.trow__meta { font-size: var(--fs-xs); color: var(--ink-faint); margin-bottom: 0.375rem; }
.trow__name { font-size: var(--fs-sm); font-weight: 600; margin-bottom: 0.125rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.trow__stats { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); margin-top: 0.375rem; font-size: var(--fs-xs); color: var(--ink-soft); font-family: var(--font-mono); }
.trow__stats .muted { color: var(--ink-faint); }
.trow__state { color: var(--ink-faint); }
.trow__state.is-dl { color: var(--cyan); }
.trow__speed { color: var(--azure-bright); }
.trow__actions { display: flex; gap: var(--s-1); }
.ti { width: 2rem; height: 2rem; display: grid; place-items: center; border-radius: var(--r-sm); border: 1px solid var(--line); color: var(--ink-faint); transition: all var(--t-fast); }
.ti:hover { color: var(--ink); border-color: var(--line-strong); background: var(--surface-2); }
.ti.is-on { color: var(--azure-bright); border-color: var(--azure); background: var(--azure-haze); }
.ti--danger:hover { color: var(--coral); border-color: color-mix(in srgb, var(--coral) 40%, transparent); }

@media (max-width: 640px) { .dl { padding: 0 var(--s-4) var(--s-8); } }
</style>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useAnimeRelocationStore, MOVE_LABELS, moveCancelable } from '@/stores/animeRelocation'
import { useAnimeStore } from '@/stores/anime'
import { useUiStore } from '@/stores/ui'
import { useModal } from '@/lib/useModal'
import { formatBytes } from '@/lib/format'
import { sseState } from '@/lib/sse'
import FolderPicker from '@/components/ui/FolderPicker.vue'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'

const props = defineProps({ open: Boolean, anime: { type: Object, required: true }, initialSources: { type: Array, default: () => [] } })
const emit = defineEmits(['update:open'])
const store = useAnimeRelocationStore()
const ui = useUiStore()
const modal = ref(null), picker = ref(false), busy = ref(false), error = ref('')
const sources = ref([]), selected = ref([]), destination = ref(null), plan = ref(null), jobId = ref('')
const job = computed(() => store.snapshot[jobId.value])
const active = computed(() => job.value && !['done', 'cancelled', 'error', 'cleanup_pending', 'recovery_required'].includes(job.value.state))
const phase = computed(() => MOVE_LABELS[job.value?.state] || 'Preparando traslado')
const shared = computed(() => Object.entries(plan.value?.torrents || {}).filter(([, torrent]) => torrent.series.length > 1))
function close() { emit('update:open', false) }
useModal(() => props.open && !picker.value, close, modal)
let generation = 0
onBeforeUnmount(() => { generation++ })
async function load(resume = true) {
  const mine = ++generation, animeId = String(props.anime.id)
  busy.value = true; error.value = ''; plan.value = null; jobId.value = ''; destination.value = null
  try {
    sources.value = []; selected.value = []
    const [origins, jobs] = await Promise.all([store.loadSources(animeId), store.loadJobs()])
    if (mine !== generation) return
    sources.value = origins; selected.value = origins.filter(row => row.available && (!props.initialSources.length || props.initialSources.includes(row.path))).map(row => row.path)
    const previous = jobs.filter(row => String(row.anime_id) === animeId).at(-1)
    if (previous && resume) jobId.value = previous.job_id
  } catch (e) { if (mine === generation) error.value = e.message }
  finally { if (mine === generation) busy.value = false }
}
watch(() => [props.open, props.anime.id], ([open]) => { picker.value = false; if (open) load(); else generation++ }, { immediate: true })
watch(() => job.value?.state, state => {
  // Activity prunes old terminal snapshots; keep the outcome of this open modal.
  if (['done', 'cancelled', 'error'].includes(state)) store.jobs[jobId.value] = { ...job.value }
  if (['done', 'cleanup_pending'].includes(state)) useAnimeStore().loadLibrary(true)
})
async function action(fn, apply) {
  const mine = generation
  busy.value = true; error.value = ''
  try {
    const result = await fn()
    if (mine === generation) apply?.(result)
  } catch (e) { if (mine === generation) error.value = e.message }
  finally { if (mine === generation) busy.value = false }
}
function prepare() { return action(() => store.createPlan(props.anime.id, selected.value, destination.value.path), result => { plan.value = result }) }
async function start() {
  const approved = plan.value, mine = generation
  const affected = shared.value.flatMap(([, torrent]) => torrent.series.map(series => series.title))
  if (!await ui.confirm({ title: 'Mover a otro disco', confirmLabel: 'Mover archivos',
    body: `Se trasladarán ${formatBytes(plan.value.bytes)}. Tu biblioteca y el progreso se conservarán. Los originales locales se retirarán solo después de verificar las copias.` +
      (affected.length ? `\nEl torrent completo también afecta a: ${[...new Set(affected)].join(', ')}.` : '') })) return
  if (mine !== generation || approved !== plan.value) return
  await action(() => store.start(approved.plan_id, shared.value.map(([hash]) => hash)), result => { jobId.value = result.job_id })
}
function reset() { jobId.value = ''; plan.value = null; load(false) }
function choose(value) { destination.value = value; plan.value = null }
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="move-overlay" @click.self="close">
      <section ref="modal" class="move-modal" role="dialog" aria-modal="true" aria-labelledby="move-title" tabindex="-1">
        <header class="move-head">
          <div><h2 id="move-title">Mover a otro disco</h2><p>{{ anime.title }}</p></div>
          <button aria-label="Cerrar traslado" @click="close"><Icon name="close" :size="18" /></button>
        </header>
        <div class="move-body">
          <ErrorState v-if="error" title="No se pudo continuar" :detail="error" hint="Los archivos no se eliminarán sin verificación." @retry="job ? action(() => store.loadJob(jobId)) : load()" />
          <div v-if="busy && !job" class="move-loading"><Spinner :size="20" /> Preparando…</div>
          <template v-else-if="job">
            <div class="move-progress" role="status" aria-live="polite">
              <Spinner v-if="active" :size="20" /><Icon v-else :name="job.state === 'done' ? 'check' : 'alert'" :size="20" />
              <h3>{{ phase }}</h3>
            </div>
            <p v-if="sseState === 'down'" class="move-warning">La conexión de progreso se ha interrumpido; el estado puede estar desactualizado.</p>
            <progress v-if="job.state !== 'moving_torrent' && active" :value="job.copied_bytes || 0" :max="job.bytes || 1" aria-label="Archivos verificados" />
            <p v-if="job.bytes" class="move-summary">{{ formatBytes(job.copied_bytes || 0) }} de {{ formatBytes(job.bytes) }} verificados<span v-if="job.files_total"> · {{ job.files_verified || 0 }}/{{ job.files_total }} archivos</span></p>
            <p v-if="job.state === 'moving_torrent'">La aceptación de qBittorrent no es una confirmación de finalización. Esperamos a verificar el destino.</p>
            <p v-if="job.state === 'done'">Biblioteca conservada · {{ formatBytes(job.freed_bytes || 0) }} liberados en el origen.</p>
            <p v-if="job.state === 'cleanup_pending'">El destino está registrado, pero quedan {{ formatBytes(job.remaining_bytes || 0) }} en el origen. Puedes reintentar la limpieza.</p>
            <p v-if="job.error" class="move-warning">{{ job.error }}</p>
            <dl v-if="job.locations?.length" class="move-locations"><template v-for="location in job.locations" :key="location.source"><dt>{{ location.source }}</dt><dd><Icon name="chevron" :size="12" /> {{ location.destination }}</dd></template></dl>
            <p class="move-summary">Cerrar esta ventana no cancela el traslado. También puedes seguirlo en Actividad.</p>
          </template>
          <template v-else-if="!busy">
            <h3>Ubicaciones de origen</h3><p class="move-summary">Elige qué carpetas trasladar. Las demás permanecerán donde están.</p>
            <div class="move-sources"><label v-for="source in sources" :key="source.path" class="move-source">
              <input v-model="selected" type="checkbox" :value="source.path" :disabled="busy || !source.available" @change="plan = null" />
              <span><strong>{{ source.win || source.path }}</strong><small>{{ source.available ? `${source.episodes} episodios · ${formatBytes(source.bytes)}` : 'Ubicación no disponible' }}</small></span>
            </label></div>
            <EmptyState v-if="!sources.length" icon="folder" title="No hay carpetas registradas" hint="Vincula una carpeta local a esta serie antes de trasladarla." />
            <div class="move-destination"><div><h3>Destino</h3><p>{{ destination?.win || destination?.path || 'Selecciona la carpeta del otro disco' }}</p></div><button :disabled="busy || !sources.length" @click="picker = true"><Icon name="folder" :size="15" /> Elegir carpeta</button></div>
            <template v-if="plan">
              <h3>Resumen del traslado · {{ formatBytes(plan.bytes) }}</h3>
              <dl class="move-locations"><template v-for="location in plan.locations" :key="location.source"><dt>{{ location.source }}</dt><dd><Icon name="chevron" :size="12" /> {{ location.destination }}</dd></template></dl>
              <p v-if="plan.excluded?.length" class="move-summary">{{ plan.excluded.length }} archivos ajenos permanecerán en el origen.</p>
              <p v-for="([hash, torrent]) in Object.entries(plan.torrents || {})" :key="hash" class="move-warning">qBittorrent trasladará el torrent completo: {{ torrent.series.map(series => series.title).join(', ') }}.</p>
            </template>
          </template>
        </div>
        <footer class="move-actions">
          <button @click="close">{{ active ? 'Cerrar · continúa en segundo plano' : 'Cerrar' }}</button>
          <button v-if="job && moveCancelable(job)" data-action="cancel" :disabled="busy" @click="action(() => store.cancel(jobId))">Cancelar traslado</button>
          <button v-else-if="job && ['error', 'cleanup_pending', 'recovery_required'].includes(job.state)" data-action="retry" class="is-primary" :disabled="busy" @click="action(() => store.retry(jobId))">Reintentar</button>
          <button v-else-if="job && ['done', 'cancelled'].includes(job.state)" @click="reset">Otro traslado</button>
          <button v-else-if="!job && plan" data-action="start" class="is-primary" :disabled="busy" @click="start">Mover archivos</button>
          <button v-else-if="!job" data-action="prepare" class="is-primary" :disabled="busy || !selected.length || !destination" @click="prepare">Revisar traslado</button>
        </footer>
      </section>
    </div>
    <FolderPicker v-model:open="picker" title="Elegir destino del traslado" @pick="choose" />
  </Teleport>
</template>

<style scoped>
.move-overlay { position: fixed; inset: 0; z-index: var(--z-modal); display: grid; place-items: center; padding: var(--s-4); background: var(--glass-strong); }
.move-modal { width: min(100%, 42.5rem); max-height: 86vh; display: flex; flex-direction: column; background: var(--glass-strong); border: 1px solid var(--line); border-radius: var(--r-lg); box-shadow: var(--shadow-xl); }
.move-head, .move-actions { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); padding: var(--s-4) var(--s-5); }
.move-head { border-bottom: 1px solid var(--line); }.move-head h2 { font-size: var(--fs-lg); }.move-head p { margin-top: var(--s-1); color: var(--ink-soft); }
.move-body { overflow-y: auto; padding: var(--s-5); }.move-body h3 { font-size: var(--fs-sm); }.move-body p { margin-top: var(--s-2); font-size: var(--fs-sm); }
.move-summary { color: var(--ink-soft); }.move-sources { margin: var(--s-3) 0 var(--s-5); }
.move-source { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3) 0; border-bottom: 1px solid var(--line); cursor: pointer; }.move-source span { min-width: 0; }.move-source strong, .move-source small { display: block; overflow-wrap: anywhere; }.move-source strong { font-size: var(--fs-sm); font-weight: 500; }.move-source small { margin-top: var(--s-1); color: var(--ink-soft); }.move-source input { accent-color: var(--azure); flex-shrink: 0; }
.move-destination { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); margin: var(--s-5) 0; }.move-destination div { min-width: 0; }.move-destination p { overflow-wrap: anywhere; }.move-destination button { display: inline-flex; align-items: center; gap: var(--s-2); flex-shrink: 0; }
.move-locations { margin-top: var(--s-3); font-size: var(--fs-xs); overflow-wrap: anywhere; }.move-locations dt { color: var(--ink-soft); margin-top: var(--s-3); }.move-locations dd { display: flex; gap: var(--s-1); margin-top: var(--s-1); }.move-warning { color: var(--coral); overflow-wrap: anywhere; }
.move-progress, .move-loading { display: flex; align-items: center; gap: var(--s-3); }.move-body progress { width: 100%; accent-color: var(--azure); margin-top: var(--s-4); }.move-actions { border-top: 1px solid var(--line); flex-wrap: wrap; }
.move-actions button, .move-destination button { padding: var(--s-2) var(--s-3); border: 1px solid var(--line-2); border-radius: var(--r-sm); color: var(--ink-soft); font-size: var(--fs-xs); font-weight: 600; transition: background var(--t-fast), color var(--t-fast), border-color var(--t-fast); }
.move-actions button:hover:not(:disabled), .move-destination button:hover:not(:disabled) { color: var(--ink); border-color: var(--line-strong); }
.move-actions button.is-primary { background: var(--azure); color: var(--ink-on-accent); border-color: transparent; }.move-actions button.is-primary:hover:not(:disabled) { background: var(--azure-bright); color: var(--ink-on-accent); }
.move-actions button:disabled, .move-destination button:disabled { opacity: .45; cursor: not-allowed; }
@media (max-width: 640px) { .move-destination { align-items: stretch; flex-direction: column; }.move-head, .move-actions, .move-body { padding: var(--s-4); } }
</style>

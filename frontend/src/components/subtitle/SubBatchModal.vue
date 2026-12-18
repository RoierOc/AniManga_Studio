<script setup>
import TaskProgress from '@/components/ui/TaskProgress.vue'
import SubtitleReviewDialog from './SubtitleReviewDialog.vue'
import { useAnimeStore } from '@/stores/anime'
import { computed, ref } from 'vue'
import { useSubBatchStore } from '@/stores/subbatch'
import { useUiStore } from '@/stores/ui'
import { useModal } from '@/lib/useModal'
import { sseState, retrySse } from '@/lib/sse'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import Select from '@/components/ui/Select.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ContextMenu from '@/components/ui/ContextMenu.vue'
import { subtitleBatchKey as key, subtitleBatchLabel } from '@/lib/subtitleBatchKey'
const store = useSubBatchStore(), ui = useUiStore()
const reviewJob = ref('')
function onReviewActivated(active) {
  const item = store.batch?.items?.find(i => i.review_id === reviewJob.value)
  if (item) item.review_pending = active !== '0'
  const anime = useAnimeStore(), np = anime.nativePlayer
  if (np) anime.refreshNativeSubtitles(anime.subKey(np.anime, np.ep))
}
const boxEl = ref(null), stopMenu = ref({ open: false, x: 0, y: 0 })
useModal(() => store.open, () => store.close(), boxEl)
const policies = [
  { value: 'buscar_o_traducir', label: 'Buscar en español y traducir si falta' },
  { value: 'solo_buscar', label: 'Solo buscar subtítulos en español' },
  { value: 'solo_ia', label: 'Solo IA · Traducir pista incrustada' },
]
const followError = computed(() => store.followError || (store.batchId && sseState.value === 'down' ? 'Se perdió la conexión de Actividad. El trabajo no se considera detenido.' : ''))
function retryProgress() {
  if (sseState.value === 'down') retrySse()
  store.refreshBatch()
}
const executing = computed(() => !!store.batchId && !!store.batch)
const provider = computed(() => store.batch?.translation || store.translation)
const counts = computed(() => ({ done: store.batch?.items?.filter(i => i.status === 'done').length || 0, errors: store.batch?.items?.filter(i => i.status === 'error').length || 0 }))
const status = computed(() => store.running ? store.batch?.cancel_requested ? 'Deteniendo trabajo' : 'Preparando subtítulos'
  : store.batch?.status === 'cancelled' ? 'Trabajo detenido'
    : store.batch?.status === 'interrupted' ? 'Trabajo interrumpido'
      : store.batch?.status === 'error' || counts.value.errors ? 'Finalizado con errores' : 'Subtítulos preparados')
const allSelected = computed(() => store.episodes.some(e => e.file_present) && store.episodes.filter(e => e.file_present).every(e => store.selected.has(key(e))))
const LIVE = { processing: 'Preparando…', searching: 'Buscando…', translating: 'Traduciendo…', done: 'Listo', skipped: 'Ya disponible', error: 'Error', cancelled: 'Detenido', pending: 'En espera' }
const SOURCE = { jimaku: 'Jimaku', opensubtitles: 'OpenSubtitles', subdl: 'SubDL', subdivx: 'Subdivx', nyaa: 'Nyaa' }
function sourceLabel(c) { return c.kind === 'track' ? `Traducir · ${(c.language || 'und').toUpperCase()}` : `${c.kind === 'premade' ? 'Añadir' : 'Traducir'} · ${SOURCE[c.info?.source] || c.info?.source || 'Fuente externa'}` }
function chip(e) { return !e.file_present ? 'Sin archivo' : e.has_es || ['embedded', 'sidecar'].includes(e.es_status) ? 'Español disponible' : (e.source_langs || []).length ? `Fuente · ${e.source_langs.join(' / ').toUpperCase()}` : 'Sin pista de texto' }
function settings() { store.close(); ui.goto('settings'); ui.setTab('set', 'anime') }
function stop(event) { const r = event.currentTarget.getBoundingClientRect(); stopMenu.value = { open: true, x: r.left, y: r.bottom } }
const stopItems = [
  { label: 'Detener al terminar este episodio', icon: 'pause', action: () => store.cancel(false) },
  { label: 'Cancelar el trabajo ahora', icon: 'close', danger: true, action: async () => {
    if (await ui.confirm({ title: '¿Detener los subtítulos?', body: 'Los episodios ya preparados se conservan. Se cancelará el episodio actual.', confirmLabel: 'Detener trabajo', danger: true })) store.cancel(true)
  } },
]
</script>

<template>
  <Teleport to="body">
    <Transition name="modal" appear>
      <div v-if="store.open" class="sbb__ov" @click.self="store.close()">
        <section ref="boxEl" class="sbb" role="dialog" aria-modal="true" aria-labelledby="subtitle-manager-heading">
          <header class="sbb__head"><div><h2 id="subtitle-manager-heading">Subtítulos</h2><p>{{ store.title }}</p></div><button class="sbb__icon" aria-label="Cerrar sin detener el trabajo" @click="store.close()"><Icon name="close" :size="18" /></button></header>
          <div v-if="store.scanning" class="sbb__scan" role="status" aria-label="Comprobando subtítulos"><Skeleton v-for="n in 5" :key="n" height="2.8rem" radius="var(--r-sm)" /></div>
          <div v-else class="sbb__body">
            <ErrorState v-if="store.scanError" title="No se pudieron comprobar los episodios" :detail="store.scanError" @retry="store.runScan()" />
            <template v-else>
              <div v-if="executing" class="sbb__progress" role="status" aria-live="polite">
                <div class="sbb__status"><Spinner v-if="store.running" :size="17" /><Icon v-else :name="counts.errors || store.batch.status === 'error' ? 'alert' : 'check'" :size="17" /><strong>{{ status }}</strong><span>{{ Math.round(store.pctLote) }}%</span></div>
                <TaskProgress class="sbb__bar" :value="store.pctLote" label="Progreso de subtítulos" />
                <p>{{ store.batch.done || 0 }} de {{ store.batch.total || 0 }} episodios procesados · {{ counts.done }} listos<template v-if="counts.errors"> · {{ counts.errors }} con error</template></p>
                <p v-if="store.running && store.batch.current_message" class="sbb__message">{{ store.batch.current_message }}</p>
                <p v-if="store.running" class="sbb__muted">Puedes cerrar este panel. El trabajo continuará en Actividad.</p>
              </div>
              <div v-if="provider && (store.batch?.policy || store.policy) !== 'solo_buscar'" class="sbb__provider"><Icon name="spark" :size="15" /><span><strong>{{ provider.label }}</strong><small>{{ provider.model }}</small></span><button v-if="!executing" class="sbb__link" @click="settings">Cambiar en Ajustes <Icon name="external" :size="12" /></button></div>
              <p v-if="!executing && store.activeJob" class="sbb__inventory" role="status">Hay un trabajo en curso: {{ store.activeJob.title }}. <button class="sbb__link" @click="store.reopen(store.activeJob.batch_id, store.activeJob.title)">Ver progreso</button></p>
              <div v-if="!executing" class="sbb__config">
                <label class="sbb__field"><span>Qué quieres hacer</span><Select v-model="store.policy" :options="policies" block aria-label="Acción de subtítulos" /></label>
                <p class="sbb__muted">{{ store.policy === 'solo_ia' ? 'Traduce una pista incrustada sin búsquedas web. Puedes elegir la pista de cada episodio.' : store.policy === 'solo_buscar' ? 'Consulta las fuentes configuradas sin utilizar un modelo de traducción.' : 'Usa una versión en español si existe; si no, traduce con el proveedor seleccionado.' }}</p>
                <details v-if="store.redoable.length || store.summary?.with_es" class="sbb__replace"><summary>Reemplazar subtítulos añadidos por la app</summary><label><input type="checkbox" :checked="store.force" @change="store.setForce($event.target.checked)" /> Permitir reemplazar los subtítulos anteriores</label><button v-if="store.redoable.length" class="sbb__link" @click="store.selectRedo()">Seleccionar los {{ store.redoable.length }} añadidos</button><p class="sbb__muted">Solo se sustituye el archivo que gestiona la app; las pistas del vídeo no se modifican.</p></details>
              </div>
              <div v-if="store.summary && !executing" class="sbb__inventory">{{ store.summary.with_es }} ya en español · {{ store.summary.to_process }} pendientes<template v-if="store.summary.missing_file"> · {{ store.summary.missing_file }} sin archivo</template></div>
              <div v-if="!executing && store.filas.length" class="sbb__selection"><label><input type="checkbox" :checked="allSelected" :indeterminate="store.selected.size > 0 && !allSelected" @change="allSelected ? store.selectNone() : store.selectAll()" /> Episodios</label><button class="sbb__link" @click="store.selectProcess()">Seleccionar pendientes</button><span>{{ store.selected.size }} seleccionados</span></div>
              <EmptyState v-if="!store.filas.length" icon="film" title="No hay episodios descargados" hint="Descarga un episodio para añadirle o traducir sus subtítulos." />
              <div v-else class="sbb__list">
                <div v-for="e in store.filas" :key="key(e)" class="sbb__row" :class="{ 'is-current': store.isCurrent(e) && store.running }">
                  <label class="sbb__episode"><input v-if="!executing" type="checkbox" :disabled="!e.file_present || store.starting" :checked="store.selected.has(key(e))" @change="store.toggle(key(e))" /><span><strong>{{ subtitleBatchLabel(e) }}</strong><small v-if="e.title">{{ e.title }}</small></span></label>
                  <div class="sbb__row-actions"><button v-if="store.liveOf(key(e))?.review_id" class="sbb__source" @click="reviewJob = store.liveOf(key(e)).review_id">{{ store.liveOf(key(e)).review_pending ? 'Revisar nueva versión' : 'Ver traducción' }}</button><span class="sbb__chip" :class="{ 'is-ok': executing ? ['done','skipped'].includes(store.liveOf(key(e))?.status) : e.has_es, 'is-error': executing && store.liveOf(key(e))?.status === 'error' }">{{ executing ? LIVE[store.liveOf(key(e))?.status] || 'En espera' : chip(e) }}</span><template v-if="!executing && e.file_present"><button v-if="store.choices[key(e)]" class="sbb__choice" data-tip="Quitar la fuente elegida" @click="store.clearChoice(key(e))">{{ sourceLabel(store.choices[key(e)]) }} <Icon name="close" :size="11" /></button><button class="sbb__source" :disabled="store.picking === key(e) || store.starting" @click="store.pickSource(key(e))"><Spinner v-if="store.picking === key(e)" :size="12" /><template v-else>Elegir fuente <Icon name="chevron" :size="11" /></template></button></template></div>
                  <p v-if="executing && store.liveOf(key(e))?.message && store.liveOf(key(e)).status === 'error'" class="sbb__error-detail">{{ store.liveOf(key(e)).message }}</p>
                </div>
              </div>
              <ErrorState v-if="followError" title="No se pudo actualizar el progreso" :detail="followError" @retry="retryProgress" />
            </template>
          </div>
          <footer v-if="!store.scanning && !store.scanError" class="sbb__foot">
            <template v-if="store.running"><button class="sbb__button" :disabled="store.cancelling || !!store.batch?.cancel_requested" @click="stop">{{ store.batch?.cancel_requested ? 'Deteniendo…' : 'Detener' }} <Icon name="chevron" :size="12" /></button><button class="sbb__button sbb__button--primary" @click="store.close()">Continuar en segundo plano</button></template>
            <template v-else-if="executing"><button v-if="store.batch.can_retry" class="sbb__button" :disabled="store.starting || !!store.activeJob" @click="store.retryFailed()">Reintentar pendientes</button><button v-if="store.items.length" class="sbb__button" @click="store.prepareAgain()">Preparar otros episodios</button><button class="sbb__button sbb__button--primary" @click="store.close()">Listo</button></template>
            <template v-else><span>{{ store.selected.size }} episodios seleccionados</span><button class="sbb__button sbb__button--primary" :disabled="!store.selected.size || store.starting || !!store.scanError || !!store.activeJob" @click="store.start()"><Spinner v-if="store.starting" :size="14" />{{ store.starting ? 'Iniciando…' : store.policy === 'solo_ia' ? 'Traducir selección' : store.policy === 'solo_buscar' ? 'Buscar subtítulos' : 'Preparar subtítulos' }}</button></template>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
  <SubtitleReviewDialog :job="reviewJob" @close="reviewJob = ''" @activated="onReviewActivated" />
  <ContextMenu v-model:open="stopMenu.open" :x="stopMenu.x" :y="stopMenu.y" :items="stopItems" />
</template>

<style scoped>
.sbb__ov { position: fixed; inset: 0; z-index: var(--z-modal); background: rgba(4,6,12,.62); backdrop-filter: blur(6px); display: grid; place-items: center; padding: var(--s-5); }
.sbb { width: min(54rem, 100%); max-height: calc(100dvh - 6rem); display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--line-strong); border-radius: var(--r-lg); overflow: hidden; }
.sbb__head { display: flex; justify-content: space-between; align-items: start; gap: var(--s-3); padding: var(--s-5); border-bottom: 1px solid var(--line); }
.sbb__head h2 { font-size: var(--fs-lg); font-weight: 700; }
.sbb__head p { color: var(--ink-faint); font-size: var(--fs-sm); margin-top: var(--s-1); }
.sbb__icon { display: grid; place-items: center; width: 2rem; height: 2rem; border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--ink-soft); flex-shrink: 0; }
.sbb__body { overflow-y: auto; min-height: 0; }
.sbb__scan { display: grid; gap: var(--s-2); padding: var(--s-5); }
.sbb__progress, .sbb__config { padding: var(--s-4) var(--s-5); display: grid; gap: var(--s-3); }
.sbb__status { display: flex; align-items: center; gap: var(--s-2); color: var(--ink); }
.sbb__status > span { margin-left: auto; font-variant-numeric: tabular-nums; color: var(--azure-bright); }
.sbb__progress p { font-size: var(--fs-xs); color: var(--ink-soft); }
.sbb__provider { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3) var(--s-5); background: var(--surface-2); border-bottom: 1px solid var(--line); }
.sbb__provider > svg { color: var(--azure); flex-shrink: 0; }
.sbb__provider > span { display: grid; gap: var(--s-1); min-width: 0; }
.sbb__provider strong { font-size: var(--fs-sm); font-weight: 600; }
.sbb__provider small { color: var(--ink-faint); font-size: var(--fs-xs); overflow-wrap: anywhere; }
.sbb__provider > button { margin-left: auto; }
.sbb__field { display: grid; gap: var(--s-2); font-size: var(--fs-xs); color: var(--ink-soft); }
.sbb__muted, .sbb__inventory { font-size: var(--fs-xs); color: var(--ink-faint); line-height: 1.6; }
.sbb__inventory { padding: 0 var(--s-5) var(--s-3); }
.sbb__replace { font-size: var(--fs-xs); color: var(--ink-soft); border-top: 1px solid var(--line); padding-top: var(--s-3); }
.sbb__replace summary { cursor: pointer; }
.sbb__replace label { display: flex; gap: var(--s-2); align-items: center; margin-block: var(--s-3); }
.sbb__replace p { margin-top: var(--s-2); }
.sbb__selection { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3) var(--s-5); border-block: 1px solid var(--line); font-size: var(--fs-xs); color: var(--ink-soft); }
.sbb__selection label { display: flex; align-items: center; gap: var(--s-3); }
.sbb__selection > span { margin-left: auto; color: var(--ink-faint); }
.sbb__list { padding: var(--s-2) var(--s-3); }
.sbb__row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); padding: var(--s-3); border: 1px solid transparent; border-radius: var(--r-sm); }
.sbb__row + .sbb__row { border-top-color: var(--line); }
.sbb__row.is-current { background: var(--azure-haze); border-color: var(--azure); }
.sbb__episode { display: flex; align-items: center; gap: var(--s-3); flex: 1; min-width: 8rem; }
.sbb__episode > span { display: grid; gap: var(--s-1); }
.sbb__episode strong { color: var(--ink); font-size: var(--fs-sm); font-weight: 600; }
.sbb__episode small { color: var(--ink-faint); font-size: var(--fs-xs); overflow-wrap: anywhere; }
.sbb input[type=checkbox] { accent-color: var(--azure); width: 1rem; height: 1rem; flex-shrink: 0; }
.sbb__row-actions { display: flex; align-items: center; gap: var(--s-2); flex-wrap: wrap; }
.sbb__chip { color: var(--ink-faint); font-size: var(--fs-xs); }
.sbb__chip.is-ok { color: var(--jade); }
.sbb__chip.is-error, .sbb__error-detail { color: var(--warn); }
.sbb__error-detail { flex-basis: 100%; font-size: var(--fs-xs); line-height: 1.6; }
.sbb__link, .sbb__source, .sbb__choice { display: inline-flex; align-items: center; gap: var(--s-1); color: var(--azure-bright); font-size: var(--fs-xs); }
.sbb__source, .sbb__choice { padding: var(--s-1) var(--s-2); border: 1px solid var(--line-2); border-radius: var(--r-sm); }
.sbb__link:hover, .sbb__source:hover, .sbb__choice:hover { color: var(--ink); }
.sbb__foot { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: var(--s-3); padding: var(--s-4) var(--s-5); border-top: 1px solid var(--line); }
.sbb__foot > span { margin-right: auto; font-size: var(--fs-xs); color: var(--ink-faint); }
.sbb__button { display: inline-flex; align-items: center; justify-content: center; gap: var(--s-2); padding: var(--s-2) var(--s-4); border: 1px solid var(--line-2); border-radius: var(--r-sm); font-size: var(--fs-sm); font-weight: 600; color: var(--ink-soft); }
.sbb__button--primary { color: var(--base); background: var(--azure); border-color: transparent; }
.sbb__button:hover:not(:disabled) { filter: brightness(1.1); }
.sbb__button:disabled { opacity: .5; cursor: not-allowed; }
.sbb button:focus-visible, .sbb summary:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
@media (max-width: 45rem) { .sbb__ov { padding: var(--s-3); } .sbb__provider { flex-wrap: wrap; } .sbb__selection { flex-wrap: wrap; } .sbb__row-actions { margin-left: 2rem; } }
</style>

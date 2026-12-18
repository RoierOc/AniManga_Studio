<script setup>
import { computed, ref, watch } from 'vue'
import { api } from '@/lib/api'
import Select from '@/components/ui/Select.vue'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'

const props = defineProps({
  plan: { type: Array, required: true },
  titleId: { type: String, required: true },
  busy: Boolean,
  simulation: Boolean,
  format: { type: String, default: 'cbz' },
})
const emit = defineEmits(['export'])
const selected = ref([])
const from = ref('')
const to = ref('')
const cover = ref(true)
const colors = ref(null)
const excluded = ref([])
const scanning = ref(false)
const error = ref('')
let revision = 0
const chosen = computed(() => props.plan.filter(t => selected.value.includes(t.volume)))
const chapters = computed(() => [...new Set(chosen.value.flatMap(t => t.chapters))])
defineExpose({ chosen, chapters })
const incomplete = computed(() => chosen.value.filter(t => !t.complete && !t.coveragePartial && !t.conflict).length)
const partial = computed(() => chosen.value.filter(t => t.coveragePartial).length)
const conflicts = computed(() => chosen.value.filter(t => t.conflict).length)
const options = computed(() => props.plan.map(t => ({ value: t.volume, label: `Tomo ${t.volume}` })))
const exportable = t => t.known && t.chapters.length > 0

watch(() => [props.titleId, props.plan], () => {
  selected.value = props.plan.filter(t => t.complete).map(t => t.volume)
  from.value = props.plan[0]?.volume || ''
  to.value = props.plan.at(-1)?.volume || ''
}, { immediate: true })
watch([selected, () => props.titleId], () => {
  revision++
  colors.value = null; excluded.value = []; error.value = ''; scanning.value = false
}, { flush: 'sync' })

function toggle(volume) {
  selected.value = selected.value.includes(volume) ? selected.value.filter(v => v !== volume) : [...selected.value, volume]
}
function range() {
  const a = props.plan.findIndex(t => t.volume === from.value)
  const b = props.plan.findIndex(t => t.volume === to.value)
  if (a < 0 || b < a) return
  selected.value = props.plan.slice(a, b + 1).filter(exportable).map(t => t.volume)
}
function toggleColor(filename) {
  excluded.value = excluded.value.includes(filename) ? excluded.value.filter(f => f !== filename) : [...excluded.value, filename]
}
async function scan() {
  const current = ++revision
  scanning.value = true; error.value = ''
  try {
    const result = await api.post('/api/export/color_pages', { title: props.titleId, chapters: [...chapters.value] })
    if (!Array.isArray(result)) throw new Error('Respuesta no válida')
    if (current === revision) { colors.value = result; excluded.value = [] }
  } catch (_) {
    if (current === revision) error.value = 'No se pudieron detectar las páginas. Reintenta antes de excluirlas.'
  } finally { if (current === revision) scanning.value = false }
}
function submit() {
  if (!chosen.value.length || props.busy || scanning.value) return
  emit('export', { volumes: [...selected.value], excludePages: [...excluded.value], coverPerVolume: cover.value })
}
</script>

<template>
  <section class="vol-export" aria-label="Exportar varios tomos">
    <div class="vol-export__head">
      <div><h4>Exportar varios tomos</h4><p>Selecciona los tomos. Se aplican el formato, la calidad y la resolución del perfil.</p></div>
      <button class="btn-xs" :disabled="busy" @click="selected = plan.filter(exportable).map(t => t.volume)">Todos disponibles</button>
      <button class="btn-xs" :disabled="busy" @click="selected = plan.filter(t => t.complete).map(t => t.volume)">Solo completos</button>
      <button class="btn-xs" :disabled="busy" @click="selected = []">Ninguno</button>
    </div>
    <fieldset :disabled="busy" class="vol-export__fields">
      <div class="vol-export__range">
        <label>Desde<Select v-model="from" :options="options" aria-label="Desde el tomo" :disabled="busy" /></label>
        <label>Hasta<Select v-model="to" :options="options" aria-label="Hasta el tomo" :disabled="busy" /></label>
        <button class="btn-xs" :disabled="plan.findIndex(t => t.volume === from) > plan.findIndex(t => t.volume === to)" @click="range">Seleccionar rango</button>
      </div>
      <div class="vol-export__list">
        <label v-for="t in plan" :key="t.volume" class="vol-export__row" :class="{ 'is-selected': selected.includes(t.volume), 'is-disabled': !exportable(t) }">
          <input type="checkbox" :checked="selected.includes(t.volume)" :disabled="!exportable(t)" @change="toggle(t.volume)" />
          <span>{{ t.volume === 'none' ? 'Sin tomo' : `Tomo ${t.volume}` }}<small>{{ t.known ? `${t.coveragePartial ? 'Caps. observados' : 'Caps.'} ${t.range} · ${t.chapters.length} disponibles` : 'Sin rango conocido' }}</small><small v-if="t.sourceLabel">{{ t.sourceLabel }}</small></span>
          <span class="vol-export__status" :class="{ 'is-complete': t.complete }" :data-tip="t.conflict ? `No se combinan los datos. MangaUpdates declara: ${t.alternativeChapters?.join(', ') || 'asociaciones contradictorias'}` : undefined">{{ !t.known ? 'Sin datos de capítulos' : t.conflict ? 'Datos contradictorios' : t.coveragePartial ? 'Cobertura parcial' : t.complete ? 'Completo' : `Faltan ${t.missingCount ?? t.missing.length} capítulos` }}</span>
        </label>
      </div>
      <details v-if="chosen.length" class="vol-export__files"><summary>Ver los {{ chosen.length }} archivos que se crearán</summary><ul><li v-for="t in chosen" :key="t.volume">{{ (t.label || `Tomo ${t.volume}`).replace(/[^\p{L}\p{N}_\s-]/gu, '').trim() || 'tomo' }}.{{ format }}</li></ul></details>
      <label v-if="!simulation" class="vol-export__option"><input v-model="cover" type="checkbox" /> Portada propia para cada tomo, si está disponible</label>
      <div v-if="!simulation" class="vol-export__colors">
        <button class="btn-xs" :disabled="!chapters.length || scanning" @click="scan"><Spinner v-if="scanning" :size="12" />{{ scanning ? 'Detectando páginas…' : 'Revisar páginas a color' }}</button>
        <p v-if="error" role="alert">{{ error }}</p>
        <template v-if="colors !== null">
          <p v-if="!colors.length" role="status">No se detectaron páginas a color en los tomos seleccionados.</p>
          <template v-else>
            <label class="vol-export__option"><input type="checkbox" :checked="excluded.length === colors.length" @change="excluded = $event.target.checked ? colors.map(p => p.filename) : []" /> Excluir las {{ colors.length }} páginas detectadas</label>
            <p>Detección aproximada. Pulsa una página para incluirla o excluirla; la portada elegida se conserva por separado.</p>
            <div class="vol-export__pages">
              <button v-for="p in colors" :key="p.filename" :aria-label="p.label" :aria-pressed="excluded.includes(p.filename)" :data-tip="p.label + (excluded.includes(p.filename) ? ' · Excluida' : ' · Incluida')" @click="toggleColor(p.filename)">
                <img :src="p.url" loading="lazy" decoding="async" alt="" />
                <Icon v-if="excluded.includes(p.filename)" name="close" :size="16" />
              </button>
            </div>
          </template>
        </template>
      </div>
    </fieldset>
    <p v-if="incomplete" class="vol-export__warning" role="status">{{ incomplete }} tomo(s) incompletos seleccionados: se exportarán solo sus capítulos disponibles.</p>
    <p v-if="partial" class="vol-export__warning" role="status">{{ partial }} tomo(s) con cobertura parcial: se exportarán solo los capítulos asociados y disponibles. No se conoce el contenido completo del tomo.</p>
    <p v-if="conflicts" class="vol-export__warning" role="status">{{ conflicts }} tomo(s) con datos contradictorios: revisa la selección. Se conserva MangaDex cuando hay un rango suyo; no se mezclan asociaciones incompatibles.</p>
    <div class="vol-export__footer">
      <span>{{ chosen.length }} tomo(s) · {{ chapters.length }} capítulos · {{ excluded.length }} páginas excluidas</span>
      <button v-if="!simulation" class="exportbtn" :disabled="busy || scanning || !chosen.length" @click="submit"><Spinner v-if="busy" :size="12" /><Icon v-else name="library" :size="14" />Exportar {{ chosen.length }} tomo(s)</button>
    </div>
  </section>
</template>

<style scoped>
.vol-export { margin-top: var(--s-3); padding-top: var(--s-3); border-top: 1px solid var(--line); }
.vol-export__head, .vol-export__range, .vol-export__footer { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); }
.vol-export__head > div { flex: 1 1 100%; }
h4 { font-size: var(--fs-sm); color: var(--ink); margin: 0; }
p { font-size: var(--fs-xs); color: var(--ink-soft); margin: var(--s-1) 0; }
.vol-export__fields { border: 0; padding: 0; margin: var(--s-3) 0; min-width: 0; }
.vol-export__range { align-items: end; margin-bottom: var(--s-2); }
.vol-export__range label { display: grid; gap: var(--s-1); font-size: var(--fs-xs); color: var(--ink-soft); flex: 1 1 7rem; }
.vol-export__list { max-height: 16rem; overflow-y: auto; border: 1px solid var(--line); border-radius: var(--r-sm); }
.vol-export__row { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); cursor: pointer; font-size: var(--fs-xs); color: var(--ink); border-bottom: 1px solid var(--line); }
.vol-export__row:last-child { border-bottom: 0; }
.vol-export__row:hover, .vol-export__row.is-selected { background: var(--surface-2); }
.vol-export__row > span:first-of-type { flex: 1; }
small { display: block; font-size: var(--fs-2xs); color: var(--ink-soft); margin-top: var(--s-1); }
.vol-export__status { color: var(--ink-soft); text-align: right; font-size: var(--fs-2xs); }
.vol-export__status.is-complete { color: var(--jade); }
.is-disabled { cursor: default; }
input { accent-color: var(--azure); }
.vol-export__option { display: flex; align-items: center; gap: var(--s-2); margin-top: var(--s-3); font-size: var(--fs-xs); color: var(--ink-soft); }
.vol-export__colors { margin-top: var(--s-3); }
.vol-export__pages { display: grid; grid-template-columns: repeat(auto-fill, minmax(3.5rem, 1fr)); gap: var(--s-2); margin-top: var(--s-2); max-height: 12rem; overflow-y: auto; }
.vol-export__pages button { position: relative; border: 1px solid var(--line); border-radius: var(--r-sm); overflow: hidden; }
.vol-export__pages img { width: 100%; aspect-ratio: 0.7; object-fit: cover; display: block; }
.vol-export__files { font-size: var(--fs-xs); color: var(--ink-soft); overflow-wrap: anywhere; }
.vol-export__files summary { cursor: pointer; color: var(--azure-bright); }
.vol-export__files li { margin: var(--s-1) 0; }
.vol-export__pages [aria-pressed="true"] { border-color: var(--coral); }
.vol-export__pages [aria-pressed="true"] img { opacity: 0.4; }
.vol-export__pages .icon { position: absolute; top: var(--s-1); right: var(--s-1); }
.vol-export__warning { color: var(--gold); }
.vol-export__footer { justify-content: space-between; font-size: var(--fs-xs); color: var(--ink-soft); }
.btn-xs { display: inline-flex; align-items: center; gap: var(--s-1); padding: var(--s-1) var(--s-2); border-radius: var(--r-sm); font-size: var(--fs-2xs); font-weight: 600; color: var(--azure-bright); border: 1px solid var(--azure); }
.btn-xs:hover:not(:disabled) { background: var(--azure-haze); }
.exportbtn { display: inline-flex; align-items: center; justify-content: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); background: var(--azure); color: var(--ink); font-weight: 600; font-size: var(--fs-sm); }
.exportbtn:hover:not(:disabled) { background: var(--azure-bright); }
button:disabled { opacity: 0.5; cursor: not-allowed; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
</style>

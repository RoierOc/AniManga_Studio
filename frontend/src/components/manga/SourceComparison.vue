<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { pageUrl } from '@/lib/manga'
import { api } from '@/lib/api'
import ComparisonWorkspace from '@/components/ui/ComparisonWorkspace.vue'
import { syncComparisonScroll } from '@/lib/comparisonScroll'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
const props = defineProps({ title: String, sources: { type: Array, required: true } })
const chapter = ref('1')
const zoom = ref(1), linked = ref(true)
const viewports = []
let scrolling = false, scrollFrame
const pages = ref([[], []])
const selected = ref([0, 0])
const resolvedChapters = ref(['', ''])
const loading = ref(false)
const error = ref('')
const imageError = ref(false)
let revision = 0, requestController = null
const identity = computed(() => JSON.stringify([props.title, props.sources.map(s => [s.sourceId, s.mangaId])]))
watch(identity, () => { revision++; requestController?.abort(); requestController = null; pages.value = [[], []]; selected.value = [0, 0]; error.value = ''; loading.value = false; imageError.value = false })
onBeforeUnmount(() => { revision++; requestController?.abort(); requestController = null; cancelAnimationFrame(scrollFrame) })
function syncScroll(side) {
  if (!linked.value || scrolling) return
  scrolling = true
  syncComparisonScroll(viewports[side], viewports[1 - side])
  scrollFrame = requestAnimationFrame(() => { scrolling = false })
}
async function selectPage(side, value) {
  selected.value[side] = value
  await nextTick()
  if (viewports[side]) { viewports[side].scrollTop = 0; viewports[side].scrollLeft = 0; syncScroll(side) }
}
async function load() {
  if (props.sources.length !== 2 || !chapter.value.trim()) return
  const current = ++revision
  requestController?.abort()
  const controller = new AbortController()
  requestController = controller
  loading.value = true; error.value = ''; imageError.value = false
  try {
    const results = await Promise.all(props.sources.map(source => api.post('/api/transplant/chapter_urls', {
      title: props.title, chapter: chapter.value.trim(), source: { sourceId: source.sourceId, mangaId: source.mangaId, sourceLang: source.sourceLang },
    }, { signal: controller.signal })))
    if (current !== revision) return
    if (results.some(d => !Array.isArray(d.urls))) throw new Error('invalid pages')
    resolvedChapters.value = results.map(d => d.number == null ? 'No indicado' : String(d.number))
    pages.value = results.map(d => d.urls)
    selected.value = [0, 0]
  } catch (_) { controller.abort(); if (current === revision) error.value = 'No se pudieron cargar ambas fuentes. Comprueba el capítulo y reintenta.' }
  finally { if (current === revision) loading.value = false; if (requestController === controller) requestController = null }
}
function options(side) { return pages.value[side].map((_, i) => ({ value: i, label: `Página ${i + 1}` })) }
</script>
<template>
  <ComparisonWorkspace v-model="zoom" class="source-comparison" label="Comparar fuentes lado a lado" :disabled="!pages.some(p => p.length)">
    <template #tools><label class="source-comparison__link"><input v-model="linked" type="checkbox" :disabled="!pages.every(p => p.length)" /> Vincular desplazamiento</label></template>
    <form class="source-comparison__tools" @submit.prevent="load">
      <label>Capítulo<input v-model="chapter" aria-label="Capítulo a comparar" required /></label>
      <button class="btn-xs" :disabled="loading || sources.length !== 2">{{ loading ? 'Cargando…' : 'Cargar páginas' }}</button>
    </form>
    <p class="source-comparison__note">Elige la misma escena en ambos lados. La numeración puede variar entre ediciones; esta vista no confirma que las páginas coincidan.</p>
    <span v-if="loading" class="source-comparison__loading" role="status"><Spinner :size="20" /> Cargando páginas…</span>
    <ErrorState v-if="error" title="No se pudo preparar la comparación" :detail="error" @retry="load" />
    <ErrorState v-if="imageError" title="No se pudo cargar una página" @retry="imageError = false" />
    <div v-if="!imageError && pages.some(p => p.length)" class="source-comparison__columns">
      <section v-for="(source, side) in sources" :key="side" class="source-comparison__side">
        <h4>{{ source.sourceName || 'Tu versión local' }}<small>Capítulo devuelto: {{ resolvedChapters[side] }}</small></h4>
        <Select v-if="pages[side].length" :model-value="selected[side]" @update:model-value="selectPage(side, $event)" :options="options(side)" :aria-label="`Página de ${source.sourceName || 'versión local'}`" />
        <div v-if="pages[side].length" :ref="el => viewports[side] = el" class="source-comparison__viewport" @scroll="syncScroll(side)" tabindex="0" :aria-label="`Inspeccionar ${source.sourceName || 'versión local'}`">
          <img :src="pageUrl(pages[side][selected[side]])" :style="{ width: `${zoom * 100}%` }" alt="Página de la fuente seleccionada" referrerpolicy="no-referrer" @error="imageError = true" />
        </div>
        <EmptyState v-else title="Esta fuente no tiene ese capítulo" />
      </section>
    </div>
  </ComparisonWorkspace>
</template>
<style scoped>
.source-comparison { padding: var(--s-4) 0; min-width: 0; }
.source-comparison__tools { display: flex; flex-wrap: wrap; align-items: end; gap: var(--s-3); }
label { display: grid; gap: var(--s-1); color: var(--ink-soft); font-size: var(--fs-xs); }
input:not([type="range"]):not([type="checkbox"]) { width: 7rem; padding: var(--s-2); background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--ink); }
.source-comparison__note { font-size: var(--fs-xs); color: var(--ink-soft); line-height: 1.6; margin: var(--s-3) 0; }
.source-comparison__columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-3); }
.source-comparison__side { min-width: 0; }
h4 small { display: block; margin-top: var(--s-1); color: var(--ink-soft); font-size: var(--fs-xs); font-weight: 400; }
h4 { margin: 0 0 var(--s-2); font-size: var(--fs-sm); overflow-wrap: anywhere; }
.source-comparison__viewport { overflow: auto; height: 32rem; max-height: 65vh; margin-top: var(--s-2); background: var(--surface-2); border-radius: var(--r-sm); }
img { display: block; max-width: none; height: auto; }
.btn-xs { padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--azure-bright); font-size: var(--fs-xs); }
:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
@media (max-width: 600px) { .source-comparison__columns { grid-template-columns: minmax(0, 1fr); } }
.source-comparison__link { display: flex; align-items: center; gap: var(--s-2); }
.source-comparison__link input { accent-color: var(--azure); }
.source-comparison__loading { display: flex; align-items: center; gap: var(--s-2); color: var(--ink-soft); font-size: var(--fs-xs); margin-block: var(--s-3); }
</style>

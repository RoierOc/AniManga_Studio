<script setup>
import { computed, ref, watch } from 'vue'
import { api } from '@/lib/api'
import { useModal } from '@/lib/useModal'
import { matchFor, matchIssues, numberingOffset } from '@/lib/animeMatchReview'
import { useAnimeStore } from '@/stores/anime'
import { useUiStore } from '@/stores/ui'
import EpisodeMatchTable from './EpisodeMatchTable.vue'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
const props = defineProps({ open: Boolean, anime: { type: Object, required: true } })
const emit = defineEmits(['update:open'])
const modal = ref(null), report = ref(null), loading = ref(false), saving = ref(false), error = ref('')
const selected = ref([]), edits = ref({}), first = ref(1), last = ref(1), start = ref(1)
let generation = 0
function close() { if (!saving.value) { generation++; emit('update:open', false) } }
useModal(() => props.open, close, modal)
async function load() {
  const mine = ++generation
  loading.value = true; error.value = ''; report.value = null; edits.value = {}
  try {
    const result = await api.get(`/api/anime/library/${encodeURIComponent(props.anime.id)}/numbering`)
    if (mine !== generation) return
    report.value = result; selected.value = result.files.map(row => row.id)
    const numbers = result.files.filter(row => row.ep_type === 'episode').map(row => row.episode)
    first.value = numbers.length ? Math.min(...numbers) : 1; last.value = numbers.length ? Math.max(...numbers) : 1; start.value = 1
  } catch (e) { if (mine === generation) error.value = e.message }
  finally { if (mine === generation) loading.value = false }
}
watch(() => props.open, open => { if (open) load(); else generation++ }, { immediate: true })
const effectiveEdits = computed(() => Object.fromEntries(Object.entries(edits.value).filter(([id]) => selected.value.includes(id))))
const files = computed(() => report.value?.files || [])
const issues = computed(() => matchIssues(files.value, files.value.map(row => row.id), effectiveEdits.value))
const changes = computed(() => (report.value?.reconciliation_count || 0) + files.value.filter(file => {
  const next = matchFor(file, effectiveEdits.value)
  return next.episode !== file.episode || next.season !== file.season || next.ep_type !== file.ep_type
}).length)
function useSeasonSuggestion() {
  const suggestion = report.value?.suggestion
  if (!suggestion) return
  const next = numberingOffset(files.value, suggestion.file_ids, effectiveEdits.value, suggestion.first, suggestion.last, suggestion.start)
  for (const id of suggestion.file_ids) next[id].season = null
  selected.value = [...new Set([...selected.value, ...suggestion.file_ids])]; edits.value = next
  error.value = ''
}
function offset() {
  try { edits.value = numberingOffset(files.value, selected.value, effectiveEdits.value, first.value, last.value, start.value); error.value = '' }
  catch (e) { error.value = e.message }
}
async function save() {
  if (!changes.value || Object.keys(issues.value).length || saving.value) return
  saving.value = true; error.value = ''
  try {
    await api.post(`/api/anime/library/${encodeURIComponent(props.anime.id)}/numbering`, {
      fingerprint: report.value.fingerprint,
      matches: Object.fromEntries(files.value.map(file => [file.id, matchFor(file, effectiveEdits.value)])),
    })
    await useAnimeStore().loadLibrary(true)
    useUiStore().toast('Numeración corregida; archivos y progreso conservados', 'ok')
    emit('update:open', false)
  } catch (e) { error.value = e.message }
  finally { saving.value = false }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="numbering" @click.self="close">
      <section ref="modal" class="numbering__panel" role="dialog" aria-modal="true" aria-labelledby="numbering-title" tabindex="-1">
        <header class="numbering__head"><div><h2 id="numbering-title">Corregir numeración de episodios</h2><p>{{ anime.title }}</p></div><button aria-label="Cerrar corrección" :disabled="saving" @click="close"><Icon name="close" :size="18" /></button></header>
        <div class="numbering__body">
          <ErrorState v-if="error" :detail="error" @retry="load" />
          <div v-if="loading" class="numbering__loading"><Spinner /> Cargando asociaciones…</div>
          <template v-else-if="files.length">
            <p class="numbering__hint">Corrige los números, no los archivos. El progreso seguirá al episodio correspondiente y los torrents no se modificarán. Desmarca los archivos que no quieras corregir.</p>
            <div v-if="report.suggestion" class="numbering__suggestion"><p>Los archivos usan {{ report.suggestion.first }}–{{ report.suggestion.last }}, pero esta ficha corresponde a {{ report.suggestion.file_ids.length }} episodios. Puedes numerarlos desde 1 dentro de esta temporada.</p><button class="numbering__btn" :disabled="saving" @click="useSeasonSuggestion">Usar numeración de esta temporada</button></div>
            <p v-if="report.reconciliation_count" class="numbering__hint">Se unificarán {{ report.reconciliation_count }} asociaciones locales y de torrent que apuntan a los mismos archivos, conservando la numeración corregida.</p>
            <fieldset class="numbering__range" :disabled="saving">
              <legend>Ajustar un rango de episodios</legend>
              <label>Desde<input v-model.number="first" type="number" min="1" max="9999" aria-label="Rango desde" /></label>
              <label>Hasta<input v-model.number="last" type="number" min="1" max="9999" aria-label="Rango hasta" /></label>
              <label>Empezar en<input v-model.number="start" type="number" min="1" max="9999" aria-label="Nueva numeración empieza en" /></label>
              <button class="numbering__btn" :disabled="!selected.length" @click="offset">Aplicar al rango</button>
              <span>Solo los episodios normales seleccionados. Los especiales conservan su número.</span>
            </fieldset>
            <p v-if="Object.keys(issues).length" class="numbering__error" role="alert">La nueva numeración tiene asociaciones duplicadas o no válidas. Revisa también los episodios desmarcados: conservan su número actual.</p>
            <EpisodeMatchTable :files="files" :selected="saving ? [] : selected" :edits="effectiveEdits" :disabled="saving" preview @update:selected="selected = $event" @update:edits="edits = $event" />
          </template>
          <EmptyState v-else-if="report" title="No hay archivos asociados para corregir" hint="Añade una carpeta local o un batch a esta serie." />
        </div>
        <footer class="numbering__foot"><span>{{ changes }} cambio{{ changes === 1 ? '' : 's' }} pendiente{{ changes === 1 ? '' : 's' }}</span><button class="numbering__btn" :disabled="saving" @click="close">Cancelar</button><button class="numbering__btn is-primary" :disabled="saving || loading || !changes || !!Object.keys(issues).length" @click="save"><Spinner v-if="saving" :size="14" /> Guardar numeración</button></footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.numbering { position:fixed; inset:0; z-index:110; display:grid; place-items:center; padding:var(--s-5); background:rgba(3,6,13,.78); }
.numbering__panel { width:min(64rem,100%); max-height:88vh; display:flex; flex-direction:column; background:var(--base); border:1px solid var(--line-strong); border-radius:var(--r-lg); overflow:hidden; box-shadow:var(--shadow-xl); }
.numbering__head { display:flex; align-items:center; gap:var(--s-3); padding:var(--s-5); border-bottom:1px solid var(--line); }
.numbering__head h2 { font-size:var(--fs-xl); }
.numbering__head p,.numbering__hint { color:var(--ink-soft); font-size:var(--fs-sm); }
.numbering__head>button { margin-left:auto; padding:var(--s-2); }
.numbering__body { overflow:auto; padding:var(--s-4); }
.numbering__hint { margin-bottom:var(--s-4); max-width:75ch; }
.numbering__error { color:var(--rose); font-size:var(--fs-sm); margin-bottom:var(--s-3); }
.numbering__suggestion { display:flex; flex-wrap:wrap; align-items:center; gap:var(--s-3); margin-bottom:var(--s-4); }
.numbering__suggestion p { flex:1; min-width:min(20rem,100%); color:var(--ink-soft); font-size:var(--fs-sm); }
.numbering__loading { display:flex; justify-content:center; align-items:center; gap:var(--s-3); padding:var(--s-8); }
.numbering__range { display:flex; align-items:end; flex-wrap:wrap; gap:var(--s-3); padding:0 0 var(--s-4); margin-bottom:var(--s-3); border:0; }
.numbering__range legend { font-weight:600; padding-bottom:var(--s-3); }
.numbering__range label { display:grid; gap:var(--s-1); color:var(--ink-soft); font-size:var(--fs-xs); }
.numbering__range input { width:5.5rem; padding:var(--s-2); background:var(--surface-2); border:1px solid var(--line-2); border-radius:var(--r-sm); color:var(--ink); font-variant-numeric:tabular-nums; }
.numbering__range>span { width:100%; color:var(--ink-soft); font-size:var(--fs-xs); }
.numbering__btn { display:inline-flex; align-items:center; justify-content:center; gap:var(--s-2); padding:var(--s-2) var(--s-3); background:var(--surface-2); border:1px solid var(--line-2); border-radius:var(--r-sm); color:var(--ink); font-weight:600; }
.numbering__btn.is-primary { background:var(--azure); border-color:var(--azure); color:var(--ink-on-accent); }
.numbering__btn:disabled { opacity:.45; cursor:not-allowed; }
.numbering__btn:focus-visible,.numbering__range input:focus-visible { outline:2px solid var(--azure-bright); outline-offset:2px; }
.numbering__foot { display:flex; align-items:center; flex-wrap:wrap; gap:var(--s-3); padding:var(--s-4) var(--s-5); border-top:1px solid var(--line); }
.numbering__foot>span { margin-right:auto; color:var(--ink-soft); font-size:var(--fs-xs); }
@media(max-width:640px) { .numbering { padding:var(--s-2); } .numbering__panel { max-height:96vh; } .numbering__foot>span { flex-basis:100%; } }
</style>

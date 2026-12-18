<script setup>
import { computed, ref, watch } from 'vue'
import { useAnimeImportReviewStore } from '@/stores/animeImportReview'
import { useModal } from '@/lib/useModal'
import { matchFor, matchIssues } from '@/lib/animeMatchReview'
import EpisodeMatchTable from './EpisodeMatchTable.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Icon from '@/components/ui/Icon.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { imgProxy } from '@/lib/img'
import { api } from '@/lib/api'
const store = useAnimeImportReviewStore()
const modal = ref(null), selected = ref([]), edits = ref({})
const choosing = ref(false), query = ref(''), results = ref([]), searching = ref(false), searchError = ref('')
let searchGeneration = 0
watch(() => store.current, () => { searchGeneration++; choosing.value = false; results.value = []; query.value = ''; searchError.value = ''; searching.value = false })
async function search() {
  if (query.value.trim().length < 2) return
  const mine = ++searchGeneration
  searching.value = true; searchError.value = ''
  try { const rows = await api.get(`/api/anime/search?q=${encodeURIComponent(query.value.trim())}`); if (mine === searchGeneration) results.value = rows.slice(0, 12) }
  catch (e) { if (mine === searchGeneration) searchError.value = e.message }
  finally { if (mine === searchGeneration) searching.value = false }
}
function choose(anime) {
  if (store.loading) return
  choosing.value = false
  const al_id = anime.al_id || anime.id
  if (al_id === (store.current.anime.al_id || store.current.anime.id)) return
  store.current.anime = { ...anime, al_id }
  store.load()
}
useModal(() => !!store.current, () => { if (!store.loading) store.close() }, modal)
watch(() => store.report, report => { selected.value = (report?.files || []).filter(row => row.selected).map(row => row.id); edits.value = {} }, { immediate: true })
const issues = computed(() => matchIssues(store.report?.files || [], selected.value, edits.value))
const videos = computed(() => (store.report?.files || []).filter(row => row.is_video))
const valid = computed(() => videos.value.some(row => selected.value.includes(row.id)) && !Object.keys(issues.value).length)
function save() { store.save({ fingerprint: store.report.fingerprint, selected_file_ids: selected.value,
  matches: Object.fromEntries(videos.value.filter(file => selected.value.includes(file.id)).map(file => [String(file.id), matchFor(file, edits.value)])) }) }
</script>

<template>
  <Teleport to="body">
    <div v-if="store.current" class="import-review" @click.self="!store.loading && store.close()">
      <section ref="modal" class="import-review__panel" role="dialog" aria-modal="true" aria-labelledby="import-title" tabindex="-1">
        <header class="import-review__head">
          <img v-if="store.current.anime.cover" :src="imgProxy(store.current.anime.cover, 96)" alt="" />
          <div><h2 id="import-title">Revisar importación</h2><p>{{ store.current.anime.title }}</p></div>
          <button :disabled="store.loading" aria-label="Cerrar revisión" @click="store.close()"><Icon name="close" :size="18" /></button>
        </header>
        <div class="import-review__body">
          <p class="import-review__path">{{ store.current.folder }}</p>
          <button class="btn" :disabled="store.loading" @click="choosing = !choosing">Cambiar serie</button>
          <div v-if="choosing" class="import-review__search">
            <form @submit.prevent="search"><input v-model="query" aria-label="Buscar otra serie" placeholder="Buscar la serie o temporada…" /><button class="btn" :disabled="searching || query.trim().length < 2">Buscar</button></form>
            <p v-if="searchError" role="alert">{{ searchError }}</p>
            <Spinner v-if="searching" :size="18" />
            <button v-for="anime in results" :key="anime.al_id || anime.id" class="import-review__result" @click="choose(anime)"><span>{{ anime.title }}</span><small>{{ [anime.format, anime.season_label, anime.episodes ? `${anime.episodes} episodios` : ''].filter(Boolean).join(' · ') }}</small></button>
          </div>
          <ErrorState v-if="store.error" :detail="store.error" @retry="store.load()" />
          <div v-if="store.loading && !store.report" class="import-review__loading"><Spinner /> Leyendo archivos…</div>
          <template v-else-if="store.report?.files.length">
            <p class="import-review__hint">{{ videos.length }} vídeos · {{ selected.length }} archivos incluidos. Revisa la temporada y el episodio; desmarca los que no correspondan. No se moverá ni renombrará nada.</p>
            <EpisodeMatchTable :files="store.report.files" v-model:selected="selected" v-model:edits="edits" />
          </template>
          <EmptyState v-else-if="store.report" title="No hay archivos en esta carpeta" hint="Elige otra ubicación." />
        </div>
        <footer class="import-review__foot"><button class="btn" :disabled="store.loading" @click="store.close()">Cancelar</button><button class="btn is-primary" :disabled="store.loading || !valid" @click="save"><Spinner v-if="store.loading" :size="14" /> Añadir a biblioteca</button></footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.import-review { position:fixed; inset:0; z-index:110; display:grid; place-items:center; padding:var(--s-5); background:rgba(3,6,13,.78); }
.import-review__panel { width:min(64rem,100%); max-height:88vh; display:flex; flex-direction:column; background:var(--base); border:1px solid var(--line-strong); border-radius:var(--r-lg); overflow:hidden; box-shadow:var(--shadow-xl); }
.import-review__head { display:flex; align-items:center; gap:var(--s-3); padding:var(--s-5); border-bottom:1px solid var(--line); }
.import-review__head img { width:2.75rem; aspect-ratio:2/3; object-fit:cover; border-radius:var(--r-sm); }
.import-review__head h2 { font-size:var(--fs-xl); }
.import-review__head p { color:var(--ink-soft); font-size:var(--fs-sm); }
.import-review__head button { margin-left:auto; padding:var(--s-2); }
.import-review__body { overflow:auto; padding:var(--s-4); }
.import-review__path,.import-review__hint { color:var(--ink-soft); font-size:var(--fs-xs); margin-bottom:var(--s-3); overflow-wrap:anywhere; }
.import-review__loading { display:flex; align-items:center; justify-content:center; gap:var(--s-3); padding:var(--s-8); }
.import-review__search { margin:var(--s-3) 0; }
.import-review__search form { display:flex; gap:var(--s-2); }
.import-review__search input { flex:1; min-width:0; padding:var(--s-2); background:var(--surface-2); border:1px solid var(--line-2); border-radius:var(--r-sm); color:var(--ink); }
.import-review__result { display:flex; flex-direction:column; align-items:flex-start; padding:var(--s-2); width:100%; text-align:left; border-bottom:1px solid var(--line); }
.import-review__result small { color:var(--ink-soft); }
.import-review__foot { display:flex; justify-content:flex-end; gap:var(--s-3); padding:var(--s-4) var(--s-5); border-top:1px solid var(--line); }
.btn { padding:var(--s-2) var(--s-3); border:1px solid var(--line-2); border-radius:var(--r-sm); background:var(--surface-2); color:var(--ink); font-weight:600; }
.btn.is-primary { background:var(--azure); border-color:var(--azure); color:var(--ink-on-accent); }
.btn:disabled { opacity:.45; cursor:not-allowed; }
.btn:focus-visible { outline:2px solid var(--azure-bright); outline-offset:2px; }
@media(max-width:640px) { .import-review { padding:var(--s-2); } .import-review__panel { max-height:96vh; } }
</style>

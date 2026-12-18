<script setup>
import { computed, ref, watch } from 'vue'
import { useUiStore } from '@/stores/ui'
import { useMangaStore } from '@/stores/manga'
import { useSubBatchStore } from '@/stores/subbatch'
import { useAnimeStore } from '@/stores/anime'
import { useMediaStore } from '@/stores/media'
import { api } from '@/lib/api'
import { useModal } from '@/lib/useModal'
import Icon from './Icon.vue'
import SubtitleReviewDialog from '@/components/subtitle/SubtitleReviewDialog.vue'
const ui=useUiStore(),manga=useMangaStore(),subtitles=useSubBatchStore()
const box=ref(null),busy=ref(false),error=ref(''),reviewJob=ref('')
const task=computed(()=>manga.normalizedTasks.find(t=>t.id===ui.activityTask?.id)||ui.activityTask)
const outcome=computed(()=>task.value?.outcome)
let operation=0
watch(()=>ui.activityTask?.id,()=>{operation++;error.value='';busy.value=false;reviewJob.value=''})
const targets = computed(() => {
 const t = task.value
 if (t?.batchId) return outcome.value?.failedEpisodes || []
 return t?.status === 'error' && t.animeId ? [t] : []
})
const canOpenManga = computed(() => {
 const t = task.value
 return t?.status === 'error' && !t.isAnime && t.mangaId && t.title
})
async function openEpisode(target) {
 if (busy.value) return
 const current = operation
 const anime = useAnimeStore(), media = useMediaStore()
 const find = () => target.animeId
  ? anime.library.find(item => String(item.id) === String(target.animeId))
  : media.series.find(item => String(item.id) === String(target.seriesId))
 const view = target.animeId ? 'anime' : 'media'
 busy.value = true; error.value = ''
 try {
  if (!find() || (target.animeId && !find()?.episodes?.length)) {
   if (target.animeId) await anime.loadLibrary(true)
   else await media.init()
  }
  if (current !== operation) return
  const item = find()
  if (!item) { error.value = 'La obra ya no está en la biblioteca.'; return }
  ui.activityOpen = false
  ui.activityTask = null
  await ui.goto(view, { push: false, matchMode: true })
  await (target.animeId ? anime : media).openDetail(item)
  ui.taskTarget = { ...target, id: item.id, view }
 } catch (e) {
  if (current === operation) error.value = e.message || 'No se pudo abrir la ficha.'
 } finally { if (current === operation) busy.value = false }
}
async function openManga() {
 const { mangaId, title, chapter, kind } = task.value
 ui.activityOpen = false
 ui.activityTask = null
 await manga.open({ id: mangaId, name: title, cover: manga.coverCache[mangaId] })
 if (manga.current?.id === mangaId) ui.taskTarget = { view: 'manga', id: mangaId, chapter, kind }
}
const remaining=computed(()=>Math.max(0,(outcome.value?.total||0)-(outcome.value?.completed||0)))
useModal(()=>!!ui.activityTask,()=>{ui.activityTask=null},box)
async function retry(){
 if(busy.value || !outcome.value?.retry)return
 const t=task.value,current=operation;busy.value=true;error.value=''
 try{
  if(outcome.value.retry==='pending'){
   const d=await api.post(`/api/subtitle/batch/${encodeURIComponent(t.batchId||t.id)}/retry`,{})
   if(current===operation){ui.activityTask=null;subtitles.reopen(d.batch_id,t.title)}
  }else{const id=await manga.retryExport(t.id);if(!id)throw new Error('No se pudo volver a crear el archivo');if(current===operation)ui.activityTask=null}
 }catch(e){if(current===operation)error.value=e.message}finally{if(current===operation)busy.value=false}
}
function showWorkflow(){const t=task.value;ui.activityTask=null;subtitles.reopen(t.batchId,t.title)}
function refreshed(){const a=useAnimeStore(),p=a.nativePlayer;if(p)a.refreshNativeSubtitles(a.subKey(p.anime,p.ep))}
</script>
<template>
 <Teleport to="body"><div v-if="task" class="task-detail-overlay" @click.self="ui.activityTask=null"><section ref="box" class="task-detail" role="dialog" aria-modal="true" aria-label="Detalle del trabajo">
 <header><div><h2>{{ task.title }}</h2><p>{{ task.label }}</p></div><button aria-label="Cerrar detalle" @click="ui.activityTask=null"><Icon name="close" :size="18" /></button></header>
 <p v-if="outcome?.total" class="task-detail__summary">{{ outcome.completed }} de {{ outcome.total }} {{ outcome.unit }} completados<template v-if="remaining"> · {{ remaining }} pendientes</template></p>
 <p v-else>{{ task.status==='done' ? 'Trabajo completado' : task.status==='error' ? 'El trabajo necesita revisión' : task.status==='cancelled' ? 'Trabajo detenido' : task.status==='queued' ? 'En cola' : 'Trabajo en curso' }}</p>
 <p v-if="task.msg">{{ task.msg }}</p>
 <ul v-if="outcome?.failed?.length"><li v-for="(failure,i) in outcome.failed" :key="i">{{ failure }}</li></ul>
 <p v-if="task.reviewId">La traducción tiene versiones guardadas para revisar.</p>
 <details v-if="task.error"><summary>Detalles técnicos</summary><pre>{{ task.error }}</pre></details>
 <p v-if="error" role="alert">{{ error }}</p>
 <footer>
 <button v-for="(target, index) in targets" :key="index" :disabled="busy" @click="openEpisode(target)">
  Ir al {{ target.seriesId ? `episodio T${target.season} · E${target.episode}` : `episodio ${target.episode}` }}
 </button>
 <button v-if="canOpenManga" @click="openManga">{{ task.chapter == null ? 'Ir a la ficha' : `Ir al capítulo ${task.chapter}` }}</button>
 <button v-if="task.reviewId" @click="reviewJob=task.reviewId">Revisar subtítulos</button><button v-if="task.batchId" @click="showWorkflow">Ver episodios</button><button v-if="outcome?.retry" :disabled="busy" @click="retry">{{ busy ? 'Preparando…' : outcome.retry==='pending' ? 'Reintentar solo pendientes' : 'Volver a crear el archivo' }}</button><p v-else-if="task.status==='error' && !targets.length && !canOpenManga && !task.batchId">Abre la ficha de la obra para revisar el origen antes de iniciar otro intento.</p></footer>
 </section></div></Teleport>
 <SubtitleReviewDialog :job="reviewJob" @close="reviewJob=''" @activated="refreshed" />
</template>
<style scoped>
.task-detail-overlay { position:fixed; inset:0; z-index:calc(var(--z-modal) + 2); display:grid; place-items:center; background:rgba(7,10,18,.8); padding:var(--s-4); }
.task-detail { width:min(38rem,100%); max-height:85vh; overflow:auto; padding:var(--s-5); border-radius:var(--r-md); background:var(--surface); color:var(--ink); }
header,footer { display:flex; align-items:start; justify-content:space-between; gap:var(--s-3); } footer { margin-top:var(--s-4); flex-wrap:wrap; } h2 { font-size:var(--fs-lg); overflow-wrap:anywhere; } p,li { font-size:var(--fs-sm); line-height:1.6; margin-top:var(--s-2); overflow-wrap:anywhere; } header p,footer p,details { font-size:var(--fs-xs); color:var(--ink-soft); } .task-detail__summary { color:var(--azure-bright); } button { padding:var(--s-2) var(--s-3); border:1px solid var(--line); border-radius:var(--r-sm); color:var(--azure-bright); font-size:var(--fs-xs); } button:disabled { opacity:.5; } pre { white-space:pre-wrap; overflow-wrap:anywhere; } :focus-visible { outline:2px solid var(--azure); outline-offset:2px; }
</style>

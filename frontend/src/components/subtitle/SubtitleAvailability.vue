<script setup>
import { computed, ref, watch } from 'vue'
import { api } from '@/lib/api'
import { useModal } from '@/lib/useModal'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'

const props = defineProps({ anime: { type: Object, required: true }, downloaded: Boolean })
const emit = defineEmits(['close', 'manage'])
const panel = ref(null), episode = ref(1), loading = ref(false), error = ref(''), result = ref(null)
const movie = computed(() => props.anime.format === 'MOVIE')
const valid = computed(() => Number.isInteger(Number(episode.value)) && Number(episode.value) >= 1 && Number(episode.value) <= (props.anime.total_episodes || 9999))
const sources = { opensubtitles: 'OpenSubtitles', subdl: 'SubDL', subdivx: 'Subdivx' }
let revision = 0
useModal(() => true, () => emit('close'), panel)
async function search() {
  if (!props.anime.al_id || !valid.value || loading.value) return
  const current = ++revision
  loading.value = true; error.value = ''; result.value = null
  try {
    const params = new URLSearchParams({ al_id: props.anime.al_id, episode: movie.value ? 1 : Number(episode.value) })
    const data = await api.get(`/api/subtitle/availability?${params}`)
    if (current !== revision) return
    result.value = data
    if (!data.results.length && !data.sources.some(s => s.status === 'ok') && data.sources.some(s => s.status === 'error'))
      error.value = 'Ninguna fuente pudo completar la consulta.'
  } catch (e) { if (current === revision) error.value = e.message || 'No se pudo consultar la disponibilidad.' }
  finally { if (current === revision) loading.value = false }
}
function changed() { ++revision; result.value = null; loading.value = false; error.value = '' }
watch(() => props.anime.al_id, () => { episode.value = 1; changed() })
</script>

<template>
  <Teleport to="body">
    <div class="savail" @click.self="emit('close')">
      <section ref="panel" class="savail__panel" role="dialog" aria-modal="true" aria-labelledby="savail-title">
        <header><div><h2 id="savail-title">Subtítulos ES</h2><p>{{ anime.title }}</p></div><button aria-label="Cerrar subtítulos" @click="emit('close')"><Icon name="close" :size="18" /></button></header>
        <div class="savail__body">
          <p>Consulta versiones en español antes de descargar. La disponibilidad no garantiza sincronización con cualquier edición.</p>
          <form class="savail__search" @submit.prevent="search">
            <label v-if="!movie">Episodio<input v-model.number="episode" type="number" min="1" :max="anime.total_episodes || 9999" step="1" @input="changed" /></label>
            <button class="savail__primary" :disabled="loading || !valid || !anime.al_id"><Spinner v-if="loading" :size="15" />{{ loading ? 'Consultando…' : movie ? 'Consultar película' : 'Consultar episodio' }}</button>
          </form>
          <p v-if="!anime.al_id">Esta obra necesita una identidad de AniList verificada para consultar subtítulos.</p>
          <ErrorState v-if="error" title="No se pudo consultar" :detail="error" @retry="search" />
          <template v-if="result">
            <p v-for="source in result.sources" :key="source.source" class="savail__source" :class="{ 'is-error': source.status === 'error' }">
              <Icon :name="source.status === 'ok' ? 'check' : 'alert'" :size="13" />{{ sources[source.source] || source.source }} · {{ source.status === 'error' ? 'No se pudo consultar' : source.status === 'unconfigured' ? 'Sin configurar' : `${source.found} ${source.found === 1 ? 'versión' : 'versiones'}` }}
            </p>
            <EmptyState v-if="!result.results.length && result.sources.some(s => s.status === 'ok')" icon="search" title="Sin coincidencias verificadas" hint="Las fuentes no consultadas pueden tener otras versiones." />
            <ul v-else-if="result.results.length" class="savail__results"><li v-for="(item, index) in result.results" :key="index"><strong>{{ item.title }}</strong><span>Español · {{ sources[item.source] || item.source }}</span></li></ul>
          </template>
        </div>
        <footer v-if="downloaded"><span>¿Ya tienes los vídeos?</span><button @click="emit('manage')">Gestionar descargados<Icon name="chevron" :size="14" /></button></footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.savail { position: fixed; inset: 0; z-index: var(--z-modal); display: grid; place-items: center; padding: var(--s-4); background: rgba(7,10,18,.72); }
.savail__panel { width: min(40rem, 100%); max-height: 86vh; display: flex; flex-direction: column; background: var(--base); border: 1px solid var(--line); border-radius: var(--r-lg); box-shadow: var(--shadow-xl); }
.savail header, .savail footer { display: flex; justify-content: space-between; align-items: center; gap: var(--s-3); padding: var(--s-4) var(--s-5); }
.savail header { border-bottom: 1px solid var(--line); }
.savail h2 { font-size: var(--fs-lg); }
.savail p, .savail footer { color: var(--ink-soft); font-size: var(--fs-sm); line-height: var(--lh-body); }
.savail header p { margin-top: var(--s-1); }
.savail header button { padding: var(--s-2); flex-shrink: 0; }
.savail__body { padding: var(--s-5); overflow-y: auto; }
.savail__search { display: flex; flex-wrap: wrap; align-items: end; gap: var(--s-3); margin: var(--s-4) 0; }
.savail label { display: grid; gap: var(--s-2); font-size: var(--fs-sm); }
.savail input { width: 7rem; padding: var(--s-2); color: var(--ink); background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-sm); }
.savail__primary { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-4); min-height: 2.5rem; background: var(--azure); color: var(--ink); border-radius: var(--r-sm); }
.savail__primary:disabled { opacity: .5; cursor: not-allowed; }
.savail__source { display: flex; align-items: center; gap: var(--s-2); margin-bottom: var(--s-2); }
.savail__source.is-error { color: var(--ink); }
.savail__results { list-style: none; padding: 0; }
.savail__results li { display: grid; gap: var(--s-1); padding: var(--s-3) 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; font-size: var(--fs-sm); }
.savail__results span { color: var(--ink-soft); font-size: var(--fs-xs); }
.savail footer { border-top: 1px solid var(--line); flex-wrap: wrap; }
.savail footer button { display: flex; align-items: center; gap: var(--s-2); color: var(--azure-bright); }
</style>

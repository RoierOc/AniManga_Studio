<script setup>
import { computed, ref, watch } from 'vue'
import { loadCreatorData } from '@/lib/animeCreatorCache'
import { imgProxy } from '@/lib/img'
import { genero } from '@/lib/etiquetas'
import DiscoverCard from '@/components/anime/DiscoverCard.vue'
import Select from '@/components/ui/Select.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Icon from '@/components/ui/Icon.vue'

const props = defineProps({ alId: { type: [Number, String], required: true } })
const characters = ref([])
const creators = ref([]), sourceLoading = ref(false), sourceError = ref('')
const imageError = ref(''), brokenImages = ref(new Set())
const selected = ref(null), works = ref([]), loading = ref(false), error = ref(''), hasNext = ref(false)
const sort = ref('score'), genre = ref(''), page = ref(1)
let sourceRevision = 0, catalogueRevision = 0
const genres = computed(() => [...new Set(works.value.flatMap(work => work.genres || []))].sort((a, b) => genero(a).localeCompare(genero(b), 'es')))
const filtered = computed(() => genre.value ? works.value.filter(work => work.genres?.includes(genre.value)) : works.value)

async function loadPeople() {
  const revision = ++sourceRevision
  ++catalogueRevision; selected.value = null; works.value = []; loading.value = false
  characters.value = []
  creators.value = []; sourceLoading.value = true; sourceError.value = ''; imageError.value = ''; brokenImages.value = new Set()
  try {
    const data = await loadCreatorData(`/api/anime/creators/${props.alId}`)
    if (revision === sourceRevision) {
      characters.value = data.characters || []
      creators.value = data.creators || []
      if (data.mal_id && creators.value.some(person => person.kind === 'studio')) loadStudioImages(revision)
    }
  } catch (e) { if (revision === sourceRevision) sourceError.value = e.message }
  finally { if (revision === sourceRevision) sourceLoading.value = false }
}
async function loadStudioImages(revision = sourceRevision) {
  imageError.value = ''
  try {
    const data = await loadCreatorData(`/api/anime/creators/${props.alId}/studio-images`)
    if (revision !== sourceRevision) return
    creators.value = creators.value.map(person => person.kind === 'studio' ? { ...person, image: data.images?.[person.id] || person.image } : person)
  } catch {
    if (revision === sourceRevision) imageError.value = 'No se pudieron cargar los logotipos.'
  }
}
async function loadWorks(append = false) {
  if (!selected.value || (append && loading.value)) return
  const revision = ++catalogueRevision
  const targetPage = append ? page.value + 1 : 1
  const person = selected.value
  if (!append) { works.value = []; page.value = 1; hasNext.value = false }
  loading.value = true; error.value = ''
  try {
    const data = await loadCreatorData(`/api/anime/creator/${person.kind}/${person.id}?sort=${sort.value}&page=${targetPage}${person.role === 'Música' ? '&role=music' : ''}`)
    if (revision !== catalogueRevision) return
    const combined = append ? [...works.value, ...data.results] : data.results
    works.value = [...new Map(combined.map(work => [work.al_id, work])).values()]
    page.value = targetPage; hasNext.value = !!data.hasNextPage
  } catch (e) { if (revision === catalogueRevision) error.value = e.message }
  finally { if (revision === catalogueRevision) loading.value = false }
}
function choose(person) { selected.value = person; genre.value = ''; sort.value = 'score'; loadWorks() }
watch(() => props.alId, loadPeople, { immediate: true })
</script>

<template>
  <section class="creators" aria-label="Estudio, dirección y música">
    <template v-if="characters.length">
      <h3>Personajes principales</h3>
      <ul class="creators__cast">
        <li v-for="c in characters" :key="c.id">
          <img v-if="c.image && !brokenImages.has(c.image)" :src="imgProxy(c.image, 96)" loading="lazy" alt="" @error="brokenImages.add(c.image)" />
          {{ c.name }}
        </li>
      </ul>
    </template>
    <h3>Estudio, dirección y música</h3>
    <Skeleton v-if="sourceLoading" variant="line" />
    <ErrorState v-else-if="sourceError" title="No se pudieron cargar los créditos" :detail="sourceError" @retry="loadPeople" />
    <p v-else-if="!creators.length" class="creators__hint">No hay créditos de estudio, dirección o música disponibles para esta obra.</p>
    <template v-else>
      <p class="creators__hint">Explora otras obras de su estudio, dirección o composición musical.</p>
      <div class="creators__people">
        <button v-for="person in creators" :key="`${person.kind}:${person.id}:${person.role}`" type="button"
                :aria-label="`${person.role} · ${person.name}`"
                :aria-pressed="selected?.kind === person.kind && selected?.id === person.id && selected?.role === person.role" @click="choose(person)">
          <span class="creators__portrait" :class="{ 'is-studio': person.kind === 'studio' }">
            <img v-if="person.image && !brokenImages.has(person.image)" :src="imgProxy(person.image, 96)" alt="" loading="lazy" @error="brokenImages.add(person.image)" />
            <Icon v-else name="film" :size="20" />
          </span>
          <span class="creators__person"><small>{{ person.role }}</small><strong class="creators__name" :data-tip="person.name">{{ person.name }}</strong></span>
        </button>
      </div>
      <p v-if="imageError" class="creators__hint" role="status">{{ imageError }} <button class="creators__retry" @click="loadStudioImages()">Reintentar</button></p>
      <section v-if="selected" class="creators__catalogue" :aria-label="`Obras de ${selected.name}`">
        <header><h4>{{ selected.name }}</h4><a :href="`https://anilist.co/${selected.kind}/${selected.id}`" target="_blank" rel="noopener">Ver en AniList</a></header>
        <div class="creators__filters">
          <label>Ordenar catálogo <Select v-model="sort" aria-label="Orden de obras del creador" :options="[{value:'score',label:'Mejor puntuadas'},{value:'popularity',label:'Más populares'},{value:'newest',label:'Más recientes'}]" @change="loadWorks(false)" /></label>
          <label>Género entre las obras cargadas <Select v-model="genre" aria-label="Género de obras cargadas" :options="[{value:'',label:'Todos los géneros'},...genres.map(value=>({value,label:genero(value)}))]" /></label>
        </div>
        <p v-if="selected.role === 'Música'" class="creators__hint">Obras con crédito de composición musical. No incluye créditos exclusivos de opening o ending.</p>
        <p v-else-if="selected.kind === 'staff'" class="creators__hint">Incluye sus distintos trabajos de producción; no todos están dirigidos por esta persona.</p>
        <div v-if="loading && !works.length" class="grid"><Skeleton v-for="n in 4" :key="n" variant="poster" /></div>
        <ErrorState v-else-if="error && !works.length" title="No se pudo cargar el catálogo" :detail="error" @retry="loadWorks(false)" />
        <template v-else>
          <EmptyState v-if="!filtered.length" icon="film" title="Sin obras con este filtro" hint="Cambia el género o carga más obras si están disponibles." />
          <div v-else class="grid"><DiscoverCard v-for="work in filtered" :key="work.al_id" :anime="work" detail-on-open /></div>
          <ErrorState v-if="error && works.length" title="No se pudieron cargar más obras" :detail="error" @retry="loadWorks(true)" />
          <button v-if="hasNext" class="creators__more" type="button" :disabled="loading" @click="loadWorks(true)">{{ loading ? 'Cargando…' : 'Cargar más obras' }}</button>
        </template>
      </section>
    </template>
  </section>
</template>

<style scoped>
.creators__cast { display: flex; gap: var(--s-4); overflow-x: auto; padding-bottom: var(--s-3); margin-bottom: var(--s-4); }
.creators__cast li { display: flex; align-items: center; gap: var(--s-2); white-space: nowrap; color: var(--ink-soft); font-size: var(--fs-sm); }
.creators__cast img { width: 2.7rem; aspect-ratio: 1; object-fit: cover; object-position: center 22%; border-radius: 50%; }
.creators { margin-top: var(--s-6); }
.creators h3 { font-size: var(--fs-lg); color: var(--ink); margin-bottom: var(--s-3); }
.creators__hint { font-size: var(--fs-xs); color: var(--ink-soft); line-height: var(--lh-body); margin-bottom: var(--s-3); max-width: 75ch; }
.creators__people { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr)); gap: var(--s-3); }
.creators__people button { display: flex; align-items: center; gap: var(--s-3); min-width: 0; padding: var(--s-3); border: 1px solid var(--line); border-radius: var(--r-sm); text-align: left; font-size: var(--fs-sm); color: var(--ink); background: var(--surface); }
.creators__people button:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.creators__people button[aria-pressed="true"] .creators__name { color: var(--azure-bright); }
.creators__person { display: grid; gap: var(--s-1); min-width: 0; flex: 1; }
.creators__name { font-weight: 500; line-height: 1.4; min-height: 2.8em; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.creators__people button[aria-pressed="true"] { border-color: var(--azure); background: var(--azure-haze); }
.creators__people img { width: 2.5rem; height: 3rem; object-fit: cover; border-radius: var(--r-sm); }
.creators__portrait { width: 2.5rem; height: 3rem; flex-shrink: 0; display: grid; place-items: center; color: var(--ink-soft); background: var(--surface-2); border-radius: var(--r-sm); overflow: hidden; }
.creators__portrait.is-studio img { object-fit: contain; }
.creators__retry { color: var(--azure-bright); text-decoration: underline; }
.creators__people small { display: block; font-size: var(--fs-2xs); line-height: 1.4; color: var(--ink-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.creators__catalogue { margin-top: var(--s-5); }
.creators__catalogue header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); }
.creators__catalogue h4 { font-size: var(--fs-lg); color: var(--ink); }
.creators__catalogue a { font-size: var(--fs-sm); color: var(--azure-bright); }
.creators__filters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-4); margin: var(--s-4) 0; }
.creators__filters label { display: flex; flex-direction: column; gap: var(--s-2); min-width: 0; font-size: var(--fs-xs); color: var(--ink-soft); }
.creators__filters :deep(.usel), .creators__filters :deep(.usel__btn) { width: 100%; min-width: 0; }
.creators__filters :deep(.usel__lbl) { min-width: 0; flex: 1; text-align: left; }
.grid { --card-min: 11.875rem; gap: var(--s-5); }
.creators__more { display: block; padding: var(--s-2) var(--s-4); margin: var(--s-5) auto 0; border: 1px solid var(--line); border-radius: var(--r-sm); font-size: var(--fs-sm); color: var(--ink); background: var(--surface); }
@media (max-width: 32rem) { .creators__filters { grid-template-columns: minmax(0, 1fr); } .grid { --card-min: 8.75rem; } }
</style>

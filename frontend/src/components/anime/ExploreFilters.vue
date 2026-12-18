<script setup>
import { computed, reactive, ref } from 'vue'
import { useAnimeStore } from '@/stores/anime'
import Select from '@/components/ui/Select.vue'
import Icon from '@/components/ui/Icon.vue'
import { genero } from '@/lib/etiquetas'

const store = useAnimeStore()
const defaults = () => ({ exploreGenres: [], exploreTags: [], exploreExcludedTags: [], exploreTagRank: 60,
  exploreExcludedGenres: [], exploreShorter: false,
  exploreMinScore: 0, exploreYearFrom: 0, exploreYearTo: 0, exploreEpisodeLimit: '', exploreFormat: '', exploreStatus: '' })
const draft = reactive(Object.fromEntries(Object.entries(defaults()).map(([key, value]) =>
  [key, Array.isArray(value) ? [...(store[key] || [])] : (store[key] ?? value)])))
const query = ref('')
const normalize = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const options = type => store.exploreGenreList.filter(item => item.type === type &&
  normalize(`${genero(item.name)} ${item.name}`).includes(normalize(query.value.trim())))
  .sort((a, b) => genero(a.name).localeCompare(genero(b.name), 'es'))
  .map(item => ({ value: item.name, label: genero(item.name) }))
const genres = computed(() => options('genre').filter(o => !draft.exploreGenres.includes(o.value)))
const themes = computed(() => options('tag').filter(o => !draft.exploreTags.includes(o.value) && !draft.exploreExcludedTags.includes(o.value)))
const exclusions = computed(() => [
  ...options('genre').filter(o => !draft.exploreExcludedGenres.includes(o.value)).map(o => ({ value: `genre:${o.value}`, label: `${o.label} · género` })),
  ...themes.value,
])
const pending = computed(() => Object.keys(defaults()).some(key => JSON.stringify(draft[key]) !== JSON.stringify(store[key])))
const invalid = computed(() => draft.exploreYearFrom && draft.exploreYearTo && draft.exploreYearFrom > draft.exploreYearTo)
const years = Array.from({ length: new Date().getFullYear() + 2 - 1900 }, (_, i) => new Date().getFullYear() + 1 - i)
const formats = ['', 'TV', 'TV_SHORT', 'MOVIE', 'OVA', 'ONA', 'SPECIAL']
const formatLabels = ['Cualquier formato', 'TV', 'TV corta', 'Película', 'OVA', 'ONA', 'Especial']
const states = ['', 'FINISHED', 'RELEASING', 'NOT_YET_RELEASED', 'HIATUS', 'CANCELLED']
const stateLabels = ['Cualquier estado', 'Finalizado', 'En emisión', 'Próximo estreno', 'En pausa', 'Cancelado']
function add(key, value) {
  if (!value || draft[key].includes(value) || draft[key].length >= (key === 'exploreGenres' ? 20 : 50)) return
  if (key !== 'exploreGenres' && (draft.exploreTags.includes(value) || draft.exploreExcludedTags.includes(value))) return
  draft[key].push(value)
}
function remove(key, value) { draft[key] = draft[key].filter(item => item !== value) }
function preserve(key, value) {
  if (draft[key].includes(value)) return remove(key, value)
  remove(key === 'exploreGenres' ? 'exploreExcludedGenres' : 'exploreExcludedTags', value)
  add(key, value)
}
function exclude(value) {
  const genre = value.startsWith('genre:')
  const name = genre ? value.slice(6) : value
  remove(genre ? 'exploreGenres' : 'exploreTags', name)
  const key = genre ? 'exploreExcludedGenres' : 'exploreExcludedTags'
  if (!draft[key].includes(name) && draft[key].length < (genre ? 20 : 50)) draft[key].push(name)
}
function apply() {
  if (invalid.value || store.exploreLoading) return
  Object.assign(store, JSON.parse(JSON.stringify(draft)))
  store.loadExplore(false)
}
function reset() { Object.assign(draft, defaults()); query.value = ''; apply() }
</script>

<template>
  <details class="filters-panel">
    <summary>Personalizar búsqueda <Icon name="chevron" :size="15" /></summary>
  <form class="filters" @submit.prevent="apply">
    <fieldset v-if="store.exploreReference" class="filters__reference">
      <legend>Qué quieres conservar de esta serie</legend>
      <div class="filters__traits">
        <button v-for="genre in store.exploreReference.genres" :key="genre" type="button" :aria-pressed="draft.exploreGenres.includes(genre)" @click="preserve('exploreGenres', genre)">{{ genero(genre) }}</button>
        <button v-for="tag in store.exploreReference.tags" :key="tag.name" type="button" :aria-pressed="draft.exploreTags.includes(tag.name)" @click="preserve('exploreTags', tag.name)">{{ genero(tag.name) }}</button>
      </div>
      <p class="filters__hint">Las opciones activas deben aparecer en los resultados. Añade pocas para mantener la búsqueda abierta.</p>
      <label v-if="store.exploreReference.episodes > 1" class="filters__shorter"><input v-model="draft.exploreShorter" type="checkbox" /> Más corto que la referencia · menos de {{ store.exploreReference.episodes }} episodios</label>
    </fieldset>
    <div class="filters__top">
    <label class="filters__search">Encontrar categorías
      <input v-model="query" type="search" aria-describedby="explore-category-help" placeholder="Romance, josei, viajes en el tiempo…" />
    </label>
    <div class="filters__sort"><slot name="sort" /></div>
    </div>
    <p id="explore-category-help" class="filters__hint">Busca una categoría y añádela en los desplegables de abajo. Puedes combinar varias; luego pulsa Aplicar filtros.</p>
    <div class="filters__groups">
      <fieldset>
        <legend>Géneros</legend>
        <Select model-value="" aria-label="Añadir género" :disabled="draft.exploreGenres.length >= 20" :options="[{ value: '', label: 'Añadir género…' }, ...genres]" @change="add('exploreGenres', $event)" />
        <ul class="filters__chips" aria-label="Géneros seleccionados">
          <li v-for="item in draft.exploreGenres" :key="item"><button type="button" :aria-label="`Quitar ${genero(item)}`" @click="remove('exploreGenres', item)">{{ genero(item) }} <Icon name="close" :size="12" /></button></li>
        </ul>
      </fieldset>
      <fieldset>
        <legend>Temáticas que buscas</legend>
        <Select model-value="" aria-label="Añadir temática" :disabled="draft.exploreTags.length >= 50" :options="[{ value: '', label: 'Añadir temática…' }, ...themes]" @change="add('exploreTags', $event)" />
        <ul class="filters__chips" aria-label="Temáticas seleccionadas">
          <li v-for="item in draft.exploreTags" :key="item"><button type="button" :aria-label="`Quitar ${genero(item)}`" @click="remove('exploreTags', item)">{{ genero(item) }} <Icon name="close" :size="12" /></button></li>
        </ul>
      </fieldset>
      <fieldset>
        <legend>Categorías que evitas</legend>
        <Select model-value="" aria-label="Excluir temática" :options="[{ value: '', label: 'Excluir categoría…' }, ...exclusions]" @change="exclude" />
        <ul class="filters__chips filters__chips--excluded" aria-label="Temáticas excluidas">
          <li v-for="item in draft.exploreExcludedGenres" :key="`genre:${item}`"><button type="button" :aria-label="`Quitar exclusión de ${genero(item)}`" @click="remove('exploreExcludedGenres', item)">Sin {{ genero(item) }} <Icon name="close" :size="12" /></button></li>
          <li v-for="item in draft.exploreExcludedTags" :key="item"><button type="button" :aria-label="`Quitar exclusión de ${genero(item)}`" @click="remove('exploreExcludedTags', item)">Sin {{ genero(item) }} <Icon name="close" :size="12" /></button></li>
        </ul>
      </fieldset>
    </div>
    <p v-if="query && !genres.length && !themes.length" class="filters__hint">No hay más categorías disponibles con ese nombre.</p>
    <label class="filters__rank">Relevancia mínima de las temáticas: <output>{{ draft.exploreTagRank }}%</output>
      <input v-model.number="draft.exploreTagRank" type="range" min="0" max="100" step="10" />
    </label>
    <p class="filters__hint">La relevancia indica el peso de una etiqueta según AniList, no la nota del anime. Se aplica a las temáticas buscadas y excluidas; los géneros no tienen porcentaje. Todas las categorías elegidas deben coincidir.</p>
    <section class="filters__extra" aria-label="Nota, estreno y otros filtros">
      <div class="filters__groups">
        <label>Nota mínima <Select v-model="draft.exploreMinScore" aria-label="Nota mínima" :options="[{ value: 0, label: 'Cualquier nota' }, ...[60,70,80,90].map(n => ({ value: n, label: `Nota ≥${n / 10}` }))]" /></label>
        <label>Estreno desde <Select v-model="draft.exploreYearFrom" aria-label="Año desde" :options="[{ value: 0, label: 'Cualquier año' }, ...years.map(y => ({ value: y, label: String(y) }))]" /></label>
        <label>Estreno hasta <Select v-model="draft.exploreYearTo" aria-label="Año hasta" :options="[{ value: 0, label: 'Cualquier año' }, ...years.map(y => ({ value: y, label: String(y) }))]" /></label>
        <label>Episodios <Select v-model="draft.exploreEpisodeLimit" aria-label="Cantidad de episodios" :options="[{ value: '', label: 'Cualquier cantidad' }, { value: '13', label: 'Hasta 13' }, { value: '26', label: 'Hasta 26' }, { value: 'long', label: 'Más de 26' }]" /></label>
        <label>Formato <Select v-model="draft.exploreFormat" aria-label="Formato" :options="formats.map((value, i) => ({ value, label: formatLabels[i] }))" /></label>
        <label>Estado <Select v-model="draft.exploreStatus" aria-label="Estado de emisión" :options="states.map((value, i) => ({ value, label: stateLabels[i] }))" /></label>
      </div>
      <p v-if="invalid" class="filters__error" role="alert">El año desde no puede ser posterior al año hasta.</p>
      <p v-if="draft.exploreEpisodeLimit" class="filters__hint">Solo series con cantidad de episodios conocida.</p>
    </section>
    <div class="filters__actions">
      <button class="filters__apply" type="submit" :disabled="!!invalid || store.exploreLoading">{{ store.exploreLoading ? 'Cargando…' : 'Aplicar filtros' }}</button>
      <button type="button" :disabled="store.exploreLoading" @click="reset">Restablecer</button>
      <span v-if="pending" role="status">Cambios sin aplicar</span>
    </div>
  </form>
  </details>
</template>

<style scoped>
.filters-panel { margin-bottom: var(--s-5); }
.filters-panel > summary { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); width: fit-content; padding: var(--s-2) var(--s-4); border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface); color: var(--ink); cursor: pointer; font-size: var(--fs-sm); list-style: none; }
.filters-panel > summary::-webkit-details-marker { display: none; }
.filters-panel[open] > summary :deep(svg) { transform: rotate(90deg); }
.filters { display: block; margin-top: var(--s-4); padding: var(--s-4); border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface); }
.filters__top { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s-4); align-items: start; }
.filters__reference { margin-bottom: var(--s-5); }
.filters__traits { display: flex; flex-wrap: wrap; gap: var(--s-2); }
.filters__traits button { padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-pill); color: var(--ink-soft); font-size: var(--fs-sm); background: var(--surface); }
.filters__traits button[aria-pressed="true"] { border-color: var(--azure); color: var(--azure-bright); background: var(--azure-haze); }
.filters__traits button:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.filters__shorter { display: flex; align-items: center; gap: var(--s-2); margin-top: var(--s-3); font-size: var(--fs-sm); color: var(--ink); }
.filters__shorter input { accent-color: var(--azure); }
.filters__search { grid-column: span 2; }
.filters__sort :deep(label) { display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-xs); line-height: var(--lh-body); color: var(--ink-soft); }
.filters__search, .filters__groups > label { display: flex; flex-direction: column; align-items: flex-start; gap: var(--s-2); font-size: var(--fs-xs); color: var(--ink-soft); }
.filters__search input { width: 100%; min-width: 0; padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface); color: var(--ink); }
.filters__search input, .filters :deep(.usel__btn) { box-sizing: border-box; min-height: 2.5rem; font-size: var(--fs-sm); line-height: var(--lh-body); }
.filters__search input:focus-visible, .filters-panel > summary:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.filters__groups { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: start; gap: var(--s-4); margin: var(--s-4) 0; }
fieldset, .filters__groups > label, .filters__top > * { min-width: 0; }
fieldset { border: 0; padding: 0; margin: 0; }
.filters :deep(.usel) { width: 100%; max-width: 100%; }
.filters :deep(.usel__btn) { width: 100%; min-width: 0; max-width: 100%; }
.filters :deep(.usel__lbl) { min-width: 0; flex: 1; text-align: left; }
legend { margin-bottom: var(--s-2); font-size: var(--fs-xs); line-height: var(--lh-body); color: var(--ink-soft); }
.filters__search, .filters__groups > label { line-height: var(--lh-body); }
.filters__chips { display: flex; flex-wrap: wrap; gap: var(--s-2); list-style: none; padding: 0; margin-top: var(--s-2); }
.filters__chips button { display: inline-flex; align-items: center; gap: var(--s-2); padding: var(--s-1) var(--s-2); border: 1px solid var(--azure); border-radius: var(--r-pill); background: var(--azure-haze); color: var(--azure-bright); font-size: var(--fs-xs); }
.filters__chips--excluded button { border-color: var(--line-strong); color: var(--ink-soft); background: var(--surface); }
.filters__rank { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); }
.filters__rank input { width: 10rem; accent-color: var(--azure); }
output { color: var(--azure-bright); font-variant-numeric: tabular-nums; }
.filters__hint { max-width: 75ch; margin: var(--s-2) 0; font-size: var(--fs-xs); color: var(--ink-soft); line-height: var(--lh-body); }
.filters__extra { margin-top: var(--s-4); }
.filters__actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); margin-top: var(--s-4); font-size: var(--fs-sm); color: var(--ink-soft); }
.filters__apply { padding: var(--s-2) var(--s-4); border: 1px solid var(--azure); border-radius: var(--r-sm); color: var(--azure-bright); background: var(--azure-haze); }
.filters__apply:disabled { opacity: .5; }
.filters__error { color: var(--coral); font-size: var(--fs-sm); }
@media (max-width: 48rem) { .filters__groups, .filters__top { grid-template-columns: repeat(2, minmax(0, 1fr)); } .filters__search { grid-column: auto; } }
@media (max-width: 32rem) { .filters__groups, .filters__top { grid-template-columns: minmax(0, 1fr); } }
</style>

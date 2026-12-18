<script setup>
import DiscoveryBanner from '@/components/anime/DiscoveryBanner.vue'
import { usePrisma } from '@/lib/usePrisma'
import { computed, onMounted } from 'vue'
import { useAnimeStore } from '@/stores/anime'
import DiscoverCard from '@/components/anime/DiscoverCard.vue'
import ExploreFilters from '@/components/anime/ExploreFilters.vue'
import Icon from '@/components/ui/Icon.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import Select from '@/components/ui/Select.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { genero } from '@/lib/etiquetas'
import { imgProxy } from '@/lib/img'
import { similarityReasons } from '@/lib/animeSimilarity'

const store = useAnimeStore()
const prisma = usePrisma()
const lead = computed(() => store.explore[0])
const SORTS = [
  { value: 'score', label: 'Mejor puntuados' }, { value: 'popularity', label: 'Más populares' },
  { value: 'trending', label: 'Tendencia' }, { value: 'favourites', label: 'Más favoritos' },
  { value: 'newest', label: 'Más recientes' },
]
const summary = computed(() => [
  ...store.exploreGenres.map(genero), ...store.exploreTags.map(genero),
  ...store.exploreExcludedTags.map(t => `Sin ${genero(t)}`),
  ...(store.exploreExcludedGenres || []).map(t => `Sin ${genero(t)}`),
  store.exploreShorter && store.exploreReference?.episodes && `Menos de ${store.exploreReference.episodes} episodios`,
  (store.exploreTags.length || store.exploreExcludedTags.length) && `Relevancia mínima ${store.exploreTagRank}%`,
  store.exploreYearFrom && `Desde ${store.exploreYearFrom}`, store.exploreYearTo && `Hasta ${store.exploreYearTo}`,
  store.exploreMinScore && `Nota ≥${store.exploreMinScore / 10}`,
  store.exploreEpisodeLimit && (store.exploreEpisodeLimit === 'long' ? 'Más de 26 episodios' : `Hasta ${store.exploreEpisodeLimit} episodios`),
  store.exploreFormat && ({ MOVIE: 'Película', TV_SHORT: 'TV corta', SPECIAL: 'Especial' }[store.exploreFormat] || store.exploreFormat),
  store.exploreStatus && ({ FINISHED: 'Finalizados', RELEASING: 'En emisión', NOT_YET_RELEASED: 'Próximos estrenos', HIATUS: 'En pausa', CANCELLED: 'Cancelados' }[store.exploreStatus]),
].filter(Boolean).join(' · ') || 'Todo el catálogo')
function setSort(value) { store.exploreSort = value; store.loadExplore(false) }
function reason(anime) {
  const common = similarityReasons(store.exploreReference, anime, store.exploreTagRank)
  const labels = [...new Set([...common.genres, ...common.tags])].slice(0, 3).map(genero)
  return [labels.length && `En común: ${labels.join(' · ')}`, common.shorter && 'Menos episodios'].filter(Boolean).join(' · ') || 'Sin rasgos compartidos disponibles'
}
onMounted(() => { store.loadExploreGenres(); if (!store.explore.length) store.loadExplore(false) })
</script>

<template>
  <div class="expl">
    <header class="expl__head">
      <h1>{{ store.exploreReference ? 'Encuentra algo parecido' : 'Descubre anime' }}</h1>
    </header>
    <DiscoveryBanner v-if="prisma && lead && !store.exploreReference" :key="lead.al_id"
                     :anime="lead" :label="SORTS.find(s => s.value === store.exploreSort)?.label"
                     @open="store.openDiscoveryDetail(lead)">
      <template v-if="lead.cover && lead.banner" #poster>
        <img class="expl__poster" :src="imgProxy(lead.cover, 180)" alt="" @error="$event.target.hidden = true" />
      </template>
      {{ [lead.year, ...(lead.genres || []).slice(0, 3).map(genero)].filter(Boolean).join(' · ') }}
    </DiscoveryBanner>
    <div v-if="store.exploreReference" class="expl__reference">
      <img v-if="store.exploreReference.cover" :src="imgProxy(store.exploreReference.cover, 96)" alt="" />
      <div><span>Tu referencia</span><strong>{{ store.exploreReference.title }}</strong></div>
      <button type="button" @click="store.openDiscoveryDetail(store.exploreReference)">Ver ficha</button>
      <button type="button" @click="store.clearSimilarity()">Salir de similares</button>
    </div>
    <ExploreFilters :key="store.exploreReference?.al_id || 'catalogue'">
      <template #sort>
        <label>Ordenar por <Select :model-value="store.exploreSort" aria-label="Orden del catálogo" :options="SORTS" @change="setSort" /></label>
      </template>
    </ExploreFilters>
    <ErrorState v-if="store.exploreGenreError" title="No se pudieron cargar los filtros" :detail="store.exploreGenreError" @retry="store.loadExploreGenres()" />
    <p class="expl__summary" role="status">{{ store.exploreSort === 'score' ? 'Ranking por puntuación' : SORTS.find(s => s.value === store.exploreSort)?.label }} · {{ summary }}</p>
    <div v-if="store.exploreLoading && !store.explore.length" class="grid"><Skeleton v-for="n in 12" :key="n" variant="poster" /></div>
    <ErrorState v-else-if="store.exploreError && !store.explore.length" title="No se pudo cargar el catálogo." :detail="store.exploreError" @retry="store.loadExplore()" />
    <EmptyState v-else-if="!store.explore.length" icon="spark" title="Sin resultados con estos filtros." hint="Prueba a quitar una categoría, reducir la relevancia o ampliar los otros filtros." />
    <template v-else>
      <div class="grid"><div v-for="(a, index) in store.explore" :key="a.al_id" class="expl__result"><DiscoverCard :anime="a" detail-on-open :rank="!store.exploreReference && store.exploreSort === 'score' ? index + 1 : 0" /><p v-if="store.exploreReference" class="expl__reason">{{ reason(a) }}</p></div></div>
      <ErrorState v-if="store.exploreError" title="No se pudo cargar más anime" :detail="store.exploreError" @retry="store.loadExploreMore()" />
      <div v-if="store.exploreHasNext" class="more"><button class="morebtn" :disabled="store.exploreLoading" @click="store.loadExploreMore()"><Icon name="chevron" :size="15" :style="{ transform: 'rotate(90deg)' }" /> {{ store.exploreLoading ? 'Cargando…' : 'Cargar más' }}</button></div>
    </template>
  </div>
</template>

<style scoped>
.expl { max-width: var(--content-max); margin: 0 auto; padding: 0 var(--s-6) var(--s-8); }
.expl__head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--s-4); padding: var(--s-5) 0; }
.expl__summary { margin-bottom: var(--s-4); font-size: var(--fs-sm); color: var(--ink-soft); line-height: var(--lh-body); }
.expl__reference { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s-3); margin-bottom: var(--s-5); padding-bottom: var(--s-4); border-bottom: 1px solid var(--line); }
.expl__reference img { width: 3rem; aspect-ratio: 2/3; object-fit: cover; border-radius: var(--r-sm); }
.expl__reference > div { flex: 1; min-width: 10rem; }
.expl__reference span, .expl__reference strong { display: block; }
.expl__reference span { font-size: var(--fs-xs); color: var(--ink-soft); }
.expl__reference strong { font-size: var(--fs-md); color: var(--ink); }
.expl__reference button { padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--ink-soft); font-size: var(--fs-sm); background: var(--surface); }
.expl__result { min-width: 0; }
.expl__reason { margin-top: var(--s-2); padding: 0 var(--s-1); font-size: var(--fs-xs); line-height: var(--lh-body); color: var(--ink-soft); }
.grid { --card-min: 11.875rem; gap: var(--s-5); }
.more { display: flex; justify-content: center; padding-top: var(--s-6); }
.morebtn { display: inline-flex; align-items: center; gap: var(--s-2); padding: var(--s-3) var(--s-5); border-radius: var(--r-pill); border: 1px solid var(--line-2); background: var(--surface); color: var(--ink-soft); font-size: var(--fs-sm); font-weight: 600; }
.morebtn:hover:not(:disabled) { color: var(--ink); border-color: var(--azure); background: var(--azure-haze); }
.morebtn:disabled { opacity: .6; }
@media (max-width: 640px) { .expl { padding: 0 var(--s-4) var(--s-8); } .grid { --card-min: 8.75rem; } }
</style>

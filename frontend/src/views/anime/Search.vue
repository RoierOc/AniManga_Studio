<script setup>
import { usePrisma } from '@/lib/usePrisma'
import { tintArtwork } from '@/lib/prismaPalette'
import { heroImage, imgProxy } from '@/lib/img'
import { computed, onMounted } from 'vue'
import { useAnimeStore } from '@/stores/anime'
import TorrentPanel from '@/components/anime/TorrentPanel.vue'
import DiscoverCard from '@/components/anime/DiscoverCard.vue'
import Icon from '@/components/ui/Icon.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'

const store = useAnimeStore()
const prisma = usePrisma()
const lead = computed(() => store.searchCompleted && !store.searchLoading && !store.searchError && store.searchResults[0])
onMounted(() => { store.checkQbt(); store.loadAnimeSearchHistory() })
function repeatSearch(query) { store.searchQuery = query; store.submitSearch() }
</script>

<template>
  <TorrentPanel v-if="store.torrentAnime" />

  <div v-else class="search">
    <header class="search__head" data-artwork>
      <img v-if="prisma && (lead?.banner || lead?.cover)" :key="lead.banner || lead.cover"
           class="search__art" :class="{ portrait: !lead.banner }" alt=""
           :src="lead.banner ? heroImage(lead.banner) : imgProxy(lead.cover, 320)"
           @load="tintArtwork" @error="$event.target.hidden = true" />
      <p class="eyebrow"><span class="tick" /> {{ prisma ? "CATÁLOGO" : "ENCUENTRA Y DESCARGA" }}</p>
      <h1>Buscar anime</h1>
      <label class="bigbox">
        <Icon name="search" :size="18" />
        <input v-model="store.searchQuery" type="search" enterkeyhint="search"
               @input="store.onSearchInput()" @keyup.enter="store.submitSearch()"
               aria-label="Título del anime" placeholder="Título del anime…" autofocus />
        <button class="bigbox__go" @click="store.submitSearch()">Buscar</button>
      </label>
    </header>

    <section v-if="store.recentAnimeSearches.length" class="recent" aria-label="Historial de búsquedas de anime">
      <div class="recent__head"><h2>Búsquedas recientes</h2><button @click="store.saveAnimeSearchHistory([])">Limpiar historial</button></div>
      <ul>
        <li v-for="query in store.recentAnimeSearches" :key="query">
          <button class="recent__query" @click="repeatSearch(query)"><Icon name="clock" :size="13" /> {{ query }}</button>
          <button class="recent__remove" :aria-label="`Quitar ${query} del historial`" data-tip="Quitar del historial" @click="store.removeAnimeSearch(query)"><Icon name="close" :size="12" /></button>
        </li>
      </ul>
    </section>
    <p v-if="store.searchHistoryError" class="recent__error" role="status">{{ store.searchHistoryError }}</p>

    <div v-if="store.searchLoading" class="grid">
      <Skeleton v-for="n in 10" :key="n" variant="poster" />
    </div>
    <!-- Si la búsqueda REVENTÓ no podemos caer al estado inicial como si no hubiera resultados. -->
    <ErrorState v-else-if="store.searchError" title="No se pudo buscar."
                :detail="store.searchError" @retry="store.searchAnime()" />
    <!-- Estado inicial: NADA. Aquí hubo rieles de «populares» y «mejor valorados», pero salían
         del mismo `seasonalPopular` reordenado — o sea, las mismas 20 series dos veces — y el
         usuario no los usaba. Una vista de búsqueda que no ha buscado nada no tiene por qué
         inventarse contenido: la caja es la interfaz. Temporada y Explorar ya son las vistas de
         descubrimiento, y están en la misma barra. -->
    <div v-else-if="!store.searchCompleted" class="hint">
      <Icon v-if="!prisma" name="film" :size="34" />
      <p v-if="prisma">Busca por título y abre la ficha para ver episodios y opciones de descarga.</p>
      <p v-else>Busca un anime para ver torrents disponibles y enviarlos a qBittorrent.</p>
    </div>
    <EmptyState v-else-if="!store.searchResults.length" icon="search"
                :title="`No encontramos «${store.searchQuery.trim()}»`"
                hint="Prueba con otro título o limpia la búsqueda para empezar de nuevo.">
      <template #action>
        <button class="search__clear" @click="store.searchQuery = ''; store.submitSearch()">Limpiar búsqueda</button>
      </template>
    </EmptyState>
    <!-- Consultar la ficha no añade la serie; Mi Anime y torrents son acciones explícitas. -->
    <template v-else>
      <p v-if="prisma" class="search__count" role="status">{{ store.searchResults.length }} {{ store.searchResults.length === 1 ? 'resultado' : 'resultados' }}</p>
      <div class="grid">
        <DiscoverCard v-for="a in store.searchResults" :key="a.al_id || a.title" :anime="a" detail-on-open @open="store.rememberAnimeSearch()" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.search { max-width: var(--content-max); margin: 0 auto; padding: 0 var(--s-6) var(--s-8); }
.recent { margin-bottom: var(--s-5); }
.recent__head { display: flex; align-items: center; gap: var(--s-3); margin-bottom: var(--s-2); }
.recent h2 { font-size: var(--fs-sm); color: var(--ink-soft); }
.recent__head button, .recent__error { font-size: var(--fs-xs); color: var(--ink-soft); }
.recent ul { list-style: none; padding: 0; display: flex; flex-wrap: wrap; gap: var(--s-2); }
.recent li { display: flex; align-items: center; min-width: 0; max-width: 100%; background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-sm); }
.recent__query { display: inline-flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); font-size: var(--fs-xs); color: var(--ink); overflow-wrap: anywhere; text-align: left; }
.recent__remove { padding: var(--s-2); color: var(--ink-soft); }
.recent button:hover { color: var(--azure-bright); }
.recent__error { margin-bottom: var(--s-3); }
.search__head { padding: var(--s-5) 0 var(--s-6); }
.eyebrow { display: flex; align-items: center; gap: var(--s-2); font-family: var(--font-mono); font-size: var(--fs-2xs); letter-spacing: var(--tracking-caps); color: var(--azure); margin-bottom: var(--s-2); }
.tick { width: 0.875rem; height: 1px; background: var(--azure); box-shadow: 0 0 8px var(--azure-glow); }
.bigbox { display: flex; align-items: center; gap: var(--s-3); margin-top: var(--s-4); padding: var(--s-3) var(--s-4); max-width: 40rem; background: var(--surface); border: 1px solid var(--line-2); border-radius: var(--r-lg); color: var(--ink-faint); transition: border-color var(--t-fast), box-shadow var(--t-fast); }
.bigbox:focus-within { border-color: var(--azure); box-shadow: 0 0 0 4px var(--azure-haze); }
.bigbox input { flex: 1; border: none; outline: none; background: none; color: var(--ink); font-size: var(--fs-lg); }
.bigbox__go { padding: var(--s-2) var(--s-5); border-radius: var(--r-sm); background: var(--azure); color: #fff; font-weight: 600; font-size: var(--fs-sm); transition: background var(--t-fast); }
.bigbox__go:hover { background: var(--azure-bright); }

.hint { display: flex; flex-direction: column; align-items: center; gap: var(--s-3); padding: var(--s-9) 0; color: var(--ink-faint); text-align: center; }
.search__clear { padding: var(--s-3) var(--s-5); border-radius: var(--r-pill); color: var(--ink);
  background: var(--surface); border: 1px solid var(--line); cursor: pointer; }
.search__clear:hover { border-color: var(--azure); background: var(--azure-haze); }

/* Ancho base propio; el resto de la rejilla (densidad, hueco, móvil) vive en base.css */
.grid { --card-min: 11.875rem; gap: var(--s-5); }


@media (max-width: 640px) { .search { padding: 0 var(--s-4) var(--s-8); } .grid { --card-min: 8.75rem; } }
</style>

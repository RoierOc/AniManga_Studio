<script setup>
import { tintArtwork } from '@/lib/prismaPalette'

import { computed, onMounted, ref } from 'vue'
import { useAnimeStore } from '@/stores/anime'
import { useUiStore } from '@/stores/ui'
import { imgProxy } from '@/lib/img'
import Icon from '@/components/ui/Icon.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import ContextMenu from '@/components/ui/ContextMenu.vue'
import { isEpisodePlayable, batchInfo } from '@/lib/anime'

const store = useAnimeStore()
const ui = useUiStore()
onMounted(() => { if (!store.historyLoaded) store.loadHistory() })

const expanded = ref(new Set())
const cm = ref({ open: false, x: 0, y: 0, items: [] })
const keyOf = h => `${h.anime_id}:${h.watched_at}`
function target(item) {
  const anime = store.library.find(x => String(x.id) === String(item.anime_id))
  const matches = anime?.episodes?.filter(e => String(e.num) === String(item.episode) && e.ep_type !== 'special') || []
  const episode = matches.length === 1 ? matches[0] : null
  return { anime, episode }
}
function play(item) {
  const { anime, episode } = target(item)
  if (anime && episode && isEpisodePlayable(episode, batchInfo(anime.episodes))) store.play(anime, episode)
  else if (anime) store.openDetail(anime)
}
function open(item) {
  if (item.entries?.length > 1) {
    const next = new Set(expanded.value)
    const key = keyOf(item)
    if (next.has(key)) next.delete(key); else next.add(key)
    expanded.value = next
  } else play(item)
}
function menu(event, item) {
  const { anime, episode } = target(item)
  const bounds = event.currentTarget?.getBoundingClientRect()
  cm.value = { open: true, x: event.clientX ?? bounds?.left ?? 0, y: event.clientY ?? bounds?.bottom ?? 0, items: [
    { label: `Reproducir episodio ${item.episode}`, icon: 'play', disabled: !episode || !isEpisodePlayable(episode, batchInfo(anime?.episodes)), action: () => play(item) },
    { label: 'Abrir serie', icon: 'film', disabled: !anime, action: () => store.openDetail(anime) },
    ...(item.entries?.length > 1 ? [
      { label: 'Ver registros de esta sesión', icon: 'menu', action: () => open(item) },
    ] : [
      { sep: true },
      { label: 'Quitar este registro del historial', icon: 'close', action: () => store.removeHistoryEntry(item) },
    ]),
  ] }
}

/* El historial eran 500 filas planas: el título de la serie repetido una y otra vez (tres
   «Monster» seguidos), y dos formatos de fecha MEZCLADOS en la misma lista («hace 1 d» junto a
   «21/7/2026»), porque `relativeTime` cambia de forma a los 7 días. Se arregla en dos pasos:
     · la FECHA sube a un encabezado de día, así la fila sólo lleva la hora;
     · los episodios seguidos de la misma serie se funden en UNA fila («Episodios 3-5»).
   Nada se pierde: la sesión de anoche se lee de un vistazo en vez de ocupar seis filas. */
const _dia = (ts) => { const d = new Date(ts * 1000); d.setHours(0, 0, 0, 0); return d.getTime() }

function etiquetaDia(ts) {
  const hoy = _dia(Date.now() / 1000)
  const dias = Math.round((hoy - _dia(ts)) / 86400000)
  if (dias <= 0) return 'Hoy'
  if (dias === 1) return 'Ayer'
  if (dias < 7) return new Date(ts * 1000).toLocaleDateString('es', { weekday: 'long' })
  const d = new Date(ts * 1000)
  const mismoAnio = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString('es', { day: 'numeric', month: 'long', ...(mismoAnio ? {} : { year: 'numeric' }) })
}
const hora = (ts) => new Date(ts * 1000).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })

const dias = computed(() => {
  const out = []
  let dia = null, grupo = null
  for (const h of store.history) {
    const d = _dia(h.watched_at)
    if (!dia || dia.clave !== d) { dia = { clave: d, etiqueta: etiquetaDia(h.watched_at), filas: [] }; out.push(dia); grupo = null }
    // Episodios CONSECUTIVOS de la misma serie = una sola fila. El historial llega ordenado de
    // más reciente a más antiguo, así que los `eps` se guardan al revés y se leen invertidos.
    if (grupo && grupo.anime_id === h.anime_id) { grupo.eps.push(h.episode); grupo.entries.push(h); grupo.desde = h.watched_at; continue }
    grupo = { ...h, eps: [h.episode], entries: [h], desde: h.watched_at }
    dia.filas.push(grupo)
  }
  return out
})
function rows(day) {
  return day.filas.flatMap(g => expanded.value.has(keyOf(g)) && g.entries.length > 1
    ? [g, ...g.entries.map(h => ({ ...h, eps: [h.episode], desde: h.watched_at, individual: true }))]
    : [g])
}

function episodios(g) {
  if (g.eps.length === 1) return `Episodio ${g.eps[0]}`
  const a = g.eps[g.eps.length - 1], b = g.eps[0]
  // Sólo se dice «3-5» si de verdad es un tramo seguido; si hay saltos, se enumeran.
  const seguido = g.eps.length === Math.abs(b - a) + 1
  return seguido ? `Episodios ${Math.min(a, b)}-${Math.max(a, b)}` : `Episodios ${[...g.eps].reverse().join(', ')}`
}
function rango(g) {
  return g.desde === g.watched_at ? hora(g.watched_at) : `${hora(g.desde)} – ${hora(g.watched_at)}`
}
</script>


<template>
  <div class="hist">
    <header class="hist__head">
      <div>
        <p class="eyebrow"><span class="tick" /> CONTINÚA DONDE LO DEJASTE</p>
        <h1>Historial</h1>
      </div>
      <button class="clear" @click="ui.goto('historyCalendar')"><Icon name="clock" :size="13" /> Calendario</button>
      <button v-if="store.history.length" class="clear" @click="store.clearHistory()">
        <Icon name="close" :size="13" /> Limpiar
      </button>
    </header>

    <div v-if="!store.historyLoaded" class="hist__list">
      <div v-for="n in 8" :key="n" class="hrow hrow--skel">
        <div class="hrow__cover skel" />
        <div class="hrow__meta"><div class="skel skel--t" /><div class="skel skel--s" /></div>
      </div>
    </div>
    <ErrorState v-else-if="store.historyError && !store.history.length"
                title="No se pudo cargar el historial." :detail="store.historyError"
                @retry="store.loadHistory()" />
    <EmptyState v-else-if="!store.history.length" icon="heart" title="Aún no has visto nada." />

    <div v-else class="hist__days">
      <section v-for="d in dias" :key="d.clave" class="hday">
        <h2 class="hday__lbl">{{ d.etiqueta }}</h2>
        <div class="hist__list">
          <button v-for="(g, i) in rows(d)" :key="`${keyOf(g)}:${i}`" class="hrow" data-artwork
                  :class="{ 'hrow--individual': g.individual }" @click="open(g)" @contextmenu.prevent="menu($event, g)"
                  @keydown.shift.f10.prevent="menu($event, g)">
            <div class="hrow__cover">
              <img v-if="g.cover" @load="tintArtwork" :src="imgProxy(g.cover, 96)" :alt="g.title" loading="lazy" decoding="async" />
              <Icon v-else name="film" :size="14" />
            </div>
            <div class="hrow__meta">
              <div class="hrow__title">{{ g.title }}</div>
              <div class="hrow__sub">{{ episodios(g) }}</div>
            </div>
            <span class="hrow__time">{{ rango(g) }}</span>
            <Icon :name="g.entries?.length > 1 ? 'menu' : 'play'" :size="16" class="hrow__play" />
          </button>
        </div>
      </section>
    </div>
    <ContextMenu v-model:open="cm.open" :x="cm.x" :y="cm.y" :items="cm.items" />
  </div>
</template>

<style scoped>
.hist { max-width: 57.5rem; margin: 0 auto; padding: 0 var(--s-6) var(--s-8); }
.hist__head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--s-4); padding: var(--s-5) 0; }
.eyebrow { display: flex; align-items: center; gap: var(--s-2); font-family: var(--font-mono); font-size: var(--fs-2xs); letter-spacing: var(--tracking-caps); color: var(--azure); margin-bottom: var(--s-2); }
.tick { width: 0.875rem; height: 1px; background: var(--azure); box-shadow: 0 0 8px var(--azure-glow); }
.clear { display: inline-flex; align-items: center; gap: 0.375rem; padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); border: 1px solid var(--line); color: var(--ink-faint); font-size: var(--fs-xs); transition: all var(--t-fast); }
.clear:hover { color: var(--coral); border-color: color-mix(in srgb, var(--coral) 40%, transparent); }

.empty { display: flex; flex-direction: column; align-items: center; gap: var(--s-3); padding: var(--s-8) 0; color: var(--ink-faint); }

.hrow--skel { pointer-events: none; }
.skel { background: linear-gradient(100deg, var(--surface-2) 30%, var(--surface-3) 50%, var(--surface-2) 70%);
  background-size: 200% 100%; animation: shimmer 1.4s linear infinite; border-radius: var(--r-sm); }
.skel--t { height: 0.9rem; width: 45%; margin-bottom: 0.375rem; }
.skel--s { height: 0.7rem; width: 28%; }

.hist__days { display: flex; flex-direction: column; gap: var(--s-5); }
/* La fecha sube al encabezado del día: la fila ya sólo lleva la hora, y así no conviven
   «hace 1 d» y «21/7/2026» en la misma lista. */
.hday__lbl {
  font-family: var(--font-mono); font-size: var(--fs-2xs); letter-spacing: var(--tracking-caps);
  text-transform: uppercase; color: var(--ink-faint); margin-bottom: var(--s-2);
}
.hist__list { display: flex; flex-direction: column; gap: var(--s-2); }
.hrow--individual { margin-left: var(--s-5); background: var(--surface-2); }
.hrow__time { font-family: var(--font-mono); font-size: var(--fs-2xs); color: var(--ink-faint); flex-shrink: 0; }
.hrow { display: flex; align-items: center; gap: var(--s-4); padding: var(--s-2) var(--s-3); border-radius: var(--r-md); border: 1px solid var(--line); background: var(--surface); text-align: left; transition: all var(--t-fast); }
.hrow:hover { border-color: var(--line-strong); background: var(--surface-2); }
.hrow:hover .hrow__play { color: var(--azure-bright); transform: scale(1.15); }
/* La caja era apaisada (64x40) y dentro va un PÓSTER 2:3: `object-fit: cover` recortaba una
   tira de la cara. Ahora la caja tiene la forma del contenido. */
.hrow__cover { position: relative; width: 2.25rem; aspect-ratio: 2 / 3; flex-shrink: 0;
  border-radius: var(--r-sm); overflow: hidden; background: var(--surface-3);
  display: grid; place-items: center; color: var(--ink-ghost); }
.hrow__cover img { width: 100%; height: 100%; object-fit: cover; }
.hrow__meta { flex: 1; min-width: 0; }
.hrow__title { font-size: var(--fs-sm); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hrow__sub { font-size: var(--fs-xs); color: var(--ink-faint); margin-top: 2px; }
.hrow__play { color: var(--ink-faint); transition: all var(--t-fast) var(--ease-snap); }

@media (max-width: 640px) { .hist { padding: 0 var(--s-4) var(--s-8); } }
</style>

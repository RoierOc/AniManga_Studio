<script setup>
import { tintArtwork } from '@/lib/prismaPalette'

import { computed, ref, watch } from 'vue'
import { api } from '@/lib/api'
import { imgProxy } from '@/lib/img'
import { useUiStore } from '@/stores/ui'
import { useAnimeStore } from '@/stores/anime'
import { useMangaStore } from '@/stores/manga'
import { useNovelsStore } from '@/stores/novels'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorState from '@/components/ui/ErrorState.vue'

const ui = useUiStore()
const today = new Date()
const month = ref(new Date(today.getFullYear(), today.getMonth(), 1))
const selected = ref(today.getDate())
const filter = ref('all')
const entries = ref([])
const loading = ref(false)
const error = ref('')
const filters = [['all', 'Todo'], ['anime', 'Anime'], ['manga', 'Manga'], ['novel', 'Novelas']]
const labels = { anime: 'Anime', manga: 'Manga', novel: 'Novela' }
const monthLabel = computed(() => month.value.toLocaleDateString('es', { month: 'long', year: 'numeric' }))
const selectedDate = computed(() => new Date(month.value.getFullYear(), month.value.getMonth(), selected.value))
const dayLabel = computed(() => selectedDate.value.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' }))
const days = computed(() => {
  const n = new Date(month.value.getFullYear(), month.value.getMonth() + 1, 0).getDate()
  const pad = (month.value.getDay() + 6) % 7
  return [...Array(pad).fill(null), ...Array.from({ length: n }, (_, i) => i + 1)]
})
const byDay = computed(() => {
  const map = new Map()
  for (const e of entries.value) {
    if (filter.value !== 'all' && e.type !== filter.value) continue
    const date = new Date(e.at * 1000)
    if (date.getFullYear() !== month.value.getFullYear() || date.getMonth() !== month.value.getMonth()) continue
    const day = date.getDate()
    if (!map.has(day)) map.set(day, [])
    map.get(day).push(e)
  }
  return map
})
function workKey(e) { return `${e.type}:${e.record.anime_id || e.record.id || e.record.title}` }
function works(day) {
  const map = new Map()
  for (const e of byDay.value.get(day) || []) {
    const key = workKey(e)
    if (!map.has(key)) map.set(key, { key, type: e.type, record: e.record, entries: [] })
    map.get(key).entries.push(e)
  }
  return [...map.values()]
}
const dailyWorks = computed(() => works(selected.value))
const total = computed(() => [...byDay.value.values()].reduce((sum, list) => sum + list.length, 0))
let requestId = 0
async function load() {
  const id = ++requestId
  loading.value = true; error.value = ''; entries.value = []
  const start = Math.floor(month.value.getTime() / 1000)
  const end = Math.floor(new Date(month.value.getFullYear(), month.value.getMonth() + 1, 1).getTime() / 1000)
  try {
    const data = await api.get(`/api/history/calendar?start=${start}&end=${end}`)
    if (id !== requestId) return
    if (!Array.isArray(data)) throw new Error('Respuesta de historial inválida')
    entries.value = data
  } catch (e) { if (id === requestId) error.value = e?.message || 'Inténtalo de nuevo' }
  finally { if (id === requestId) loading.value = false }
}
function move(delta) {
  month.value = new Date(month.value.getFullYear(), month.value.getMonth() + delta, 1)
  selected.value = 1
}
function goToday() {
  selected.value = today.getDate()
  month.value = new Date(today.getFullYear(), today.getMonth(), 1)
}
function openAnimeList() {
  const anime = useAnimeStore()
  anime._resetDetail()
  anime.closeTorrents()
  anime.sub = 'historyList'
  anime.persist()
  ui.goto('anime')
}
function isToday(day) { return day === today.getDate() && month.value.getTime() === new Date(today.getFullYear(), today.getMonth(), 1).getTime() }
async function open(work) {
  const r = work.record
  if (work.type === 'anime') {
    const anime = useAnimeStore()
    if (!anime.library.length) await anime.loadLibrary()
    const entry = anime.library.find(a => String(a.id) === String(r.anime_id))
    if (entry) { ui.goto('anime'); anime.openDetail(entry) }
    else ui.toast('Esta serie ya no está en tu biblioteca', 'info')
  } else if (work.type === 'novel') {
    await useNovelsStore().openDetail(r)
  } else {
    try {
      const library = await api.get('/api/library/overview')
      const entry = library.find(m => m.kind !== 'novel' && (m.id === r.title || m.name === r.title))
      if (entry) await useMangaStore().open(entry)
      else await useMangaStore().continueHistory(r)
    } catch (e) { ui.toast(e?.message || 'No se pudo abrir la obra', 'error') }
  }
}
function chapter(e) {
  const r = e.record
  return e.type === 'anime' ? `Episodio ${r.episode}` : e.type === 'novel' ? r.chapterName || `Capítulo ${r.chapterIndex + 1}` : `Capítulo ${r.chapter}`
}
watch(month, load, { immediate: true })
</script>

<template>
  <section class="calendar">
    <header class="calendar__head">
      <div><h1>Historial</h1><p>Lo que viste y leíste, día a día.</p></div>
      <div class="calendar__filters" aria-label="Tipo de historial">
        <button v-for="[key, label] in filters" :key="key" :data-filter="key" :aria-pressed="filter === key"
                :class="{ 'is-on': filter === key }" @click="filter = key">{{ label }}</button>
      </div>
    </header>
    <div class="calendar__toolbar">
      <div class="calendar__month">
        <button aria-label="Mes anterior" @click="move(-1)"><Icon name="chevron" :size="18" class="calendar__prev" /></button>
        <h2>{{ monthLabel }}</h2>
        <button aria-label="Mes siguiente" @click="move(1)"><Icon name="chevron" :size="18" /></button>
      </div>
      <button class="calendar__today" @click="goToday">Hoy</button>
      <button class="calendar__today" @click="openAnimeList">Lista de anime</button>
      <span v-if="!loading && !error" class="calendar__count">{{ total }} {{ total === 1 ? 'registro' : 'registros' }} · {{ byDay.size }} {{ byDay.size === 1 ? 'día' : 'días' }} con actividad</span>
    </div>
    <div v-if="loading" class="calendar__loading" role="status"><Spinner /> Cargando historial…</div>
    <ErrorState v-else-if="error" title="No se pudo cargar el calendario" :detail="error" @retry="load" />
    <div v-else class="calendar__body">
      <div class="calendar__sheet">
        <div class="calendar__week" aria-hidden="true"><span v-for="day in ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']" :key="day">{{ day }}</span></div>
        <div class="calendar__grid" aria-label="Días del mes">
          <template v-for="(day, i) in days" :key="i">
            <span v-if="day === null" class="calendar__blank" />
            <button v-else class="calendar__day" :data-day="day" :class="{ 'has-activity': byDay.has(day), 'is-selected': selected === day, 'is-today': isToday(day) }"
                    :aria-pressed="selected === day" :aria-label="`${day} ${monthLabel}, ${byDay.get(day)?.length || 0} registros`" @click="selected = day">
              <span class="calendar__number">{{ day }}</span>
              <span class="calendar__covers" aria-hidden="true">
                <span v-for="work in works(day).slice(0, 3)" :key="work.key" class="calendar__cover">
                  <img v-if="work.record.cover" :src="imgProxy(work.record.cover, 48)" alt="" loading="lazy" decoding="async" />
                  <Icon v-else :name="work.type === 'anime' ? 'film' : 'book'" :size="14" />
                </span>
              </span>
              <span v-if="byDay.has(day)" class="calendar__amount">{{ byDay.get(day).length }}<span class="calendar__amount-label"> registros</span></span>
            </button>
          </template>
        </div>
        <p v-if="!total" class="calendar__empty">Sin registros este mes{{ filter !== 'all' ? ' para este filtro' : '' }}.</p>
        <p class="calendar__note">Fechas locales. Los registros antiguos pueden incluir episodios marcados como vistos; no todos distinguen reproducción y marcado manual.</p>
      </div>
      <aside class="calendar__detail" aria-live="polite">
        <h2>{{ dayLabel }}</h2>
        <p class="calendar__detail-count">{{ byDay.get(selected)?.length || 0 }} registros</p>
        <EmptyState v-if="!dailyWorks.length" icon="clock" title="Sin actividad registrada" hint="Elige otro día para consultar tu historial." />
        <article v-for="work in dailyWorks" :key="work.key" class="calendar__work" data-artwork>
          <button class="calendar__work-head" @click="open(work)">
            <span class="calendar__poster"><img v-if="work.record.cover" :src="imgProxy(work.record.cover, 96)" @load="tintArtwork" alt="" loading="lazy" decoding="async" /><Icon v-else :name="work.type === 'anime' ? 'film' : 'book'" :size="20" /></span>
            <span><strong>{{ work.record.title || 'Sin título' }}</strong><small>{{ labels[work.type] }} · {{ work.entries.length }} {{ work.entries.length === 1 ? 'registro' : 'registros' }}</small></span>
            <Icon name="chevron" :size="16" />
          </button>
          <ul><li v-for="(e, i) in work.entries" :key="i"><span>{{ chapter(e) }}</span><time :datetime="new Date(e.at * 1000).toISOString()">{{ new Date(e.at * 1000).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) }}</time></li></ul>
        </article>
        <p v-if="filter === 'novel'" class="calendar__note">Las novelas aparecen al marcar capítulos como leídos. No reconstruimos lecturas anteriores.</p>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.calendar { max-width: 82rem; margin: auto; padding: var(--s-6); }
.calendar__head, .calendar__toolbar, .calendar__month { display: flex; align-items: center; gap: var(--s-3); }
.calendar__head { justify-content: space-between; flex-wrap: wrap; margin-bottom: var(--s-6); }
h1 { font-family: var(--font-display); font-size: var(--fs-3xl); }
.calendar__head p, .calendar__count, .calendar__detail-count { color: var(--ink-soft); font-size: var(--fs-sm); }
.calendar__head p { margin-top: var(--s-2); }
.calendar__filters { display: flex; gap: var(--s-1); padding: var(--s-1); border: 1px solid var(--line); border-radius: var(--r-md); }
.calendar__filters button, .calendar__today { padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); color: var(--ink-soft); font-size: var(--fs-sm); }
.calendar__filters .is-on { color: var(--azure-bright); background: var(--azure-haze); }
.calendar__toolbar { flex-wrap: wrap; margin-bottom: var(--s-4); }
.calendar__month h2 { font-size: var(--fs-lg); text-transform: capitalize; min-width: 11rem; text-align: center; }
.calendar__month button { display: grid; place-items: center; width: 2.5rem; height: 2.5rem; border-radius: var(--r-sm); color: var(--ink-soft); }
.calendar__prev { transform: rotate(180deg); }
.calendar__today { border: 1px solid var(--line); }
.calendar__count { margin-left: auto; }
.calendar__body { display: grid; grid-template-columns: minmax(0, 1fr) minmax(17rem, 23rem); gap: var(--s-6); align-items: start; }
.calendar__sheet, .calendar__detail { min-width: 0; }
.calendar__week, .calendar__grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); }
.calendar__week { color: var(--ink-soft); font-size: var(--fs-xs); text-align: center; padding: var(--s-3) 0; }
.calendar__grid { gap: var(--s-1); }
.calendar__day { min-height: 7.5rem; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; padding: var(--s-2); border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface); text-align: left; transition: background var(--t-fast), border-color var(--t-fast); }
.calendar__day:hover, .calendar__today:hover, .calendar__month button:hover { background: var(--surface-2); color: var(--ink); }
.calendar__day.is-selected { border-color: var(--azure); background: var(--azure-haze); }
.calendar__number { font-size: var(--fs-sm); font-variant-numeric: tabular-nums; }
.calendar__day.is-today .calendar__number { color: var(--azure-bright); font-weight: 700; text-decoration: underline; text-underline-offset: .25rem; }
.calendar__covers { display: flex; gap: .1875rem; margin: var(--s-2) 0; max-width: 100%; overflow: hidden; }
.calendar__cover { width: 1.75rem; height: 2.5rem; flex-shrink: 0; background: var(--surface-3); border-radius: .1875rem; display: grid; place-items: center; color: var(--ink-soft); overflow: hidden; }
.calendar__cover img, .calendar__poster img { width: 100%; height: 100%; object-fit: cover; }
.calendar__amount { color: var(--ink-soft); font-size: var(--fs-2xs); margin-top: auto; }
.calendar__detail { border-top: 1px solid var(--line); padding-top: var(--s-3); }
.calendar__detail h2 { font-size: var(--fs-lg); text-transform: capitalize; }
.calendar__detail-count { margin: var(--s-2) 0 var(--s-4); }
.calendar__work { padding: var(--s-3) 0; border-bottom: 1px solid var(--line); }
.calendar__work-head { width: 100%; display: flex; align-items: center; gap: var(--s-3); text-align: left; }
.calendar__poster { width: 2.75rem; height: 3.875rem; flex-shrink: 0; background: var(--surface-3); display: grid; place-items: center; border-radius: var(--r-sm); overflow: hidden; }
.calendar__work-head > span:nth-child(2) { min-width: 0; flex: 1; }
.calendar__work strong { font-size: var(--fs-sm); display: block; overflow-wrap: anywhere; }
.calendar__work small { display: block; color: var(--ink-soft); font-size: var(--fs-xs); margin-top: var(--s-1); }
.calendar__work ul { list-style: none; padding: var(--s-3) 0 0; }
.calendar__work li { display: flex; justify-content: space-between; gap: var(--s-3); padding: var(--s-1) 0; font-size: var(--fs-xs); }
.calendar__work time { color: var(--ink-soft); flex-shrink: 0; font-variant-numeric: tabular-nums; }
.calendar__note { color: var(--ink-soft); font-size: var(--fs-xs); line-height: 1.6; margin-top: var(--s-4); }
.calendar__empty { color: var(--ink-soft); margin-top: var(--s-4); font-size: var(--fs-sm); }
.calendar__loading { display: flex; align-items: center; justify-content: center; gap: var(--s-3); padding: var(--s-8); color: var(--ink-soft); }
button:focus-visible { outline: 2px solid var(--azure-bright); outline-offset: 2px; }
@media (max-width: 1050px) { .calendar__body { grid-template-columns: minmax(0, 1fr); } .calendar__detail { margin-top: var(--s-3); } }
@media (max-width: 600px) { .calendar { padding: var(--s-3); } .calendar__count { margin-left: 0; width: 100%; } .calendar__day { min-height: 5.5rem; padding: var(--s-1); } .calendar__cover { width: 1.125rem; height: 1.75rem; } .calendar__amount-label { display: none; } }
</style>

<script setup>
import { computed, ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { imgProxy } from '@/lib/img'
import { animeFormatLabel } from '@/lib/anime'
import { franchiseLane, franchiseConnections } from '@/lib/franchiseMap'
import Icon from '@/components/ui/Icon.vue'

const props = defineProps({ items: { type: Array, required: true }, links: { type: Array, default: () => [] } })
const emit = defineEmits(['open'])
const selectedId = ref(null)
watch(() => props.items, items => { selectedId.value = items.find(item => item.is_current)?.al_id || items[0]?.al_id }, { immediate: true })
const lanes = computed(() => [{ id: 'series', label: 'Series' }, { id: 'films', label: 'Películas' }, { id: 'extras', label: 'Especiales y derivados' }]
  .map(lane => ({ ...lane, items: props.items.filter(item => franchiseLane(item, props.links) === lane.id) })).filter(lane => lane.items.length))
const positions = computed(() => new Map(props.items.map((item, index) => [item.al_id, index + 1])))
const selected = computed(() => props.items.find(item => item.al_id === selectedId.value))
const connections = computed(() => franchiseConnections(selectedId.value, props.links, props.items))
const root = ref(null), paths = ref([])
let observer
function drawConnections() {
  const container = root.value
  const source = container?.querySelector(`[data-id="${selectedId.value}"] .fmap__art`)
  if (!source) { paths.value = []; return }
  const bounds = container.getBoundingClientRect(), from = source.getBoundingClientRect()
  paths.value = connections.value.flatMap(link => {
    const target = container.querySelector(`[data-id="${link.id}"] .fmap__art`)?.getBoundingClientRect()
    if (!target || from.right > bounds.right || from.left < bounds.left || target.right > bounds.right || target.left < bounds.left) return []
    const startX = from.right - bounds.left, startY = (from.top + from.bottom) / 2 - bounds.top
    const endX = (Math.abs(target.top - from.top) < 1 ? target.left : target.right) - bounds.left, endY = (target.top + target.bottom) / 2 - bounds.top
    const bend = Math.max(startX, endX) + 24
    return [`M ${startX} ${startY} C ${bend} ${startY}, ${bend} ${endY}, ${endX} ${endY}`]
  })
}
function select(id) {
  selectedId.value = id
  root.value?.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
}
watch([selectedId, () => props.items, () => props.links], () => nextTick(drawConnections), { flush: 'post' })
onMounted(() => { if (typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(drawConnections); observer.observe(root.value) } drawConnections() })
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div ref="root" class="fmap">
    <svg class="fmap__wires" aria-hidden="true"><path v-for="path in paths" :key="path" :d="path" /></svg>
    <p class="fmap__hint">Sigue los números para recorrer el mismo orden de estreno que en la lista. Las líneas discontinuas indican relaciones, no el orden de visionado.</p>
    <nav class="fmap__route" aria-label="Orden de estreno">
      <ol>
        <li v-for="(item, index) in items" :key="item.al_id">
          <Icon v-if="index" class="fmap__arrow" name="chevron" :size="16" />
          <button type="button" :class="{ 'is-current': item.is_current }" :aria-label="`${index + 1}. ${item.title}. Abrir ficha`" :data-tip="item.title" @mouseenter="selectedId = item.al_id" @focus="selectedId = item.al_id" @click="emit('open', item)">
            <span class="fmap__number">{{ index + 1 }}</span><span class="fmap__route-title">{{ item.title }}</span>
          </button>
        </li>
      </ol>
    </nav>
    <section v-for="lane in lanes" :key="lane.id" class="fmap__lane" :aria-label="lane.label">
      <h4>{{ lane.label }}</h4>
      <div class="fmap__rail" @scroll.passive="drawConnections">
        <button v-for="item in lane.items" :key="item.al_id" :data-id="item.al_id" type="button" class="fmap__node" :class="{ 'is-current': item.is_current }" :aria-label="`${positions.get(item.al_id)}. Abrir ${item.title}`" :aria-pressed="selectedId === item.al_id" @click="select(item.al_id); emit('open', item)">
          <div class="fmap__art"><b class="fmap__number fmap__badge">{{ positions.get(item.al_id) }}</b><img v-if="item.cover" :src="imgProxy(item.cover, 320)" alt="" loading="lazy" decoding="async" /><Icon v-else name="film" :size="24" /><span v-if="item.is_current">Estás aquí</span><span v-else-if="item.in_library">En tu biblioteca</span></div>
          <strong>{{ item.title }}</strong>
          <small>{{ item.year || 'Sin fecha' }} · {{ animeFormatLabel(item.format) }}<template v-if="item.episodes"> · {{ item.episodes }} ep</template></small>
          <small v-if="typeof item.seen === 'number'" class="fmap__seen">{{ item.seen }} / {{ item.episodes || '?' }} vistos</small>
        </button>
      </div>
    </section>
    <section v-if="selected" class="fmap__connections" aria-label="Conexiones de la entrega seleccionada" aria-live="polite">
      <div class="fmap__selection"><strong>{{ selected.title }}</strong><button v-if="!selected.is_current" type="button" @click="emit('open', selected)">Ver ficha <Icon name="chevron" :size="14" /></button></div>
      <div v-if="connections.length" class="fmap__links"><button v-for="link in connections" :key="link.id" type="button" @click="select(link.id)"><span>{{ link.label }}</span>{{ link.title }}</button></div>
      <p v-else class="fmap__hint">No hay conexiones detalladas disponibles para esta entrega.</p>
    </section>
  </div>
</template>

<style scoped>
.fmap { position: relative; isolation: isolate; }
.fmap__wires { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: -1; overflow: visible; }
.fmap__wires path { fill: none; stroke: var(--azure); stroke-width: 1; stroke-dasharray: 4 5; opacity: .3; }
.fmap__route { margin-top: var(--s-3); overflow-x: auto; padding-bottom: var(--s-2); }
.fmap__route ol { display: flex; align-items: center; list-style: none; padding: 0; margin: 0; gap: var(--s-2); }
.fmap__route li { display: flex; align-items: center; gap: var(--s-2); flex: 0 0 auto; }
.fmap__route button { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2); color: var(--ink); border-radius: var(--r-sm); text-align: left; }
.fmap__route button:hover, .fmap__route button:focus-visible { background: var(--surface-2); outline: 2px solid var(--azure); outline-offset: -2px; }
.fmap__route .is-current { color: var(--azure-bright); }
.fmap__route-title { max-width: 12rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-sm); }
.fmap__number { display: inline-grid; place-items: center; min-width: 1.5rem; height: 1.5rem; padding-inline: var(--s-1); border-radius: 50%; border: 1px solid var(--azure); background: var(--surface); color: var(--azure-bright); font-size: var(--fs-xs); font-weight: 600; font-variant-numeric: tabular-nums; flex-shrink: 0; }
.is-current .fmap__number { background: var(--azure); color: var(--surface); }
.fmap__badge { position: absolute; top: var(--s-2); left: var(--s-2); z-index: 1; }
.fmap__arrow { color: var(--azure-bright); flex-shrink: 0; }
.fmap__hint { color: var(--ink-soft); font-size: var(--fs-xs); line-height: var(--lh-body); max-width: 75ch; }
.fmap__lane { margin-top: var(--s-5); }
.fmap__lane h4 { color: var(--ink); font-size: var(--fs-sm); margin-bottom: var(--s-3); }
.fmap__rail { display: flex; gap: var(--s-4); overflow-x: auto; padding: var(--s-1) var(--s-1) var(--s-3); }
.fmap__node { flex: 0 0 9.5rem; min-width: 0; text-align: left; color: var(--ink); background: transparent; border-radius: var(--r-md); }
.fmap__node:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.fmap__art { aspect-ratio: 2/3; position: relative; display: grid; place-items: center; border-radius: var(--r-md); overflow: hidden; background: var(--surface-2); border: 1px solid var(--line); }
.fmap__art img { width: 100%; height: 100%; object-fit: cover; }
.fmap__node[aria-pressed="true"] .fmap__art, .fmap__node:hover .fmap__art { border-color: var(--azure); }
.fmap__art span { position: absolute; bottom: 0; inset-inline: 0; padding: var(--s-2); background: var(--surface); color: var(--jade); font-size: var(--fs-xs); }
.is-current .fmap__art span { color: var(--azure-bright); }
.fmap__node strong { display: block; margin-top: var(--s-2); font-size: var(--fs-sm); line-height: var(--lh-body); }
.fmap__node small { display: block; color: var(--ink-soft); font-size: var(--fs-xs); margin-top: var(--s-1); }
.fmap__node .fmap__seen { color: var(--azure-bright); }
.fmap__connections { margin-top: var(--s-4); padding-top: var(--s-4); border-top: 1px solid var(--line); }
.fmap__selection { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s-3); margin-bottom: var(--s-3); font-size: var(--fs-sm); }
.fmap__selection > button { display: inline-flex; align-items: center; gap: var(--s-2); color: var(--azure-bright); padding: var(--s-2); }
.fmap__links { display: flex; flex-wrap: wrap; gap: var(--s-3); }
.fmap__links button { text-align: left; padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--ink); font-size: var(--fs-sm); background: var(--surface); }
.fmap__links span { display: block; color: var(--ink-soft); font-size: var(--fs-xs); }
</style>

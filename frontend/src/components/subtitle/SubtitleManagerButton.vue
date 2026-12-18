<script setup>
import { computed, ref } from 'vue'
import { useSubBatchStore } from '@/stores/subbatch'
import { useMangaStore } from '@/stores/manga'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ContextMenu from '@/components/ui/ContextMenu.vue'
const props = defineProps({ title: String, availability: Boolean })
const emit = defineEmits(['open', 'availability'])
const subtitles = useSubBatchStore(), manga = useMangaStore()
const job = computed(() => subtitles.jobFor(props.title))
const task = computed(() => job.value && manga.normalizedTasks.find(t => t.batchId === job.value.batch_id))
const active = computed(() => job.value?.status === 'running')
const failed = computed(() => job.value && (['error', 'interrupted'].includes(job.value.status) || job.value.items?.some(i => i.status === 'error')))
const state = computed(() => active.value ? `${task.value?.pct || 0}%` : failed.value ? 'Revisar' : job.value?.status === 'done' ? 'Listos' : '')
const menu = ref({ open: false, x: 0, y: 0 })
function open() {
  if (active.value) subtitles.reopen(job.value.batch_id, props.title)
  else emit('open')
}
function more(event) { const r = event.currentTarget.getBoundingClientRect(); menu.value = { open: true, x: r.left, y: r.bottom } }
</script>
<template>
  <div class="sub-trigger" :class="{ 'is-active': active, 'is-error': failed && !active }">
    <button class="sub-trigger__main" @click="open" :aria-label="`Subtítulos${state ? ' · ' + state : ''}`">
      <Spinner v-if="active" :size="14" /><Icon v-else :name="failed ? 'alert' : 'globe'" :size="15" />
      <span>Subtítulos</span><span v-if="state" class="sub-trigger__state">{{ state }}</span>
    </button>
    <button v-if="availability" class="sub-trigger__more" aria-label="Más opciones de subtítulos" @click="more"><Icon name="chevron" :size="12" /></button>
    <ContextMenu v-model:open="menu.open" :x="menu.x" :y="menu.y" :items="[{ label: 'Consultar disponibilidad en español', icon: 'globe', action: () => emit('availability') }]" />
  </div>
</template>
<style scoped>
.sub-trigger { display: inline-flex; flex-shrink: 0; align-items: stretch; border: 1px solid var(--line-2); border-radius: var(--r-sm); background: var(--surface); color: var(--ink-soft); overflow: hidden; }
.sub-trigger__main, .sub-trigger__more { display: inline-flex; align-items: center; justify-content: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); font-size: var(--fs-xs); transition: color var(--t-fast), background var(--t-fast); }
.sub-trigger__main:hover, .sub-trigger__more:hover { color: var(--ink); background: var(--surface-2); }
.sub-trigger__main:focus-visible, .sub-trigger__more:focus-visible { outline: 2px solid var(--azure); outline-offset: -2px; }
.sub-trigger__more { border-left: 1px solid var(--line); padding-inline: var(--s-2); }
.sub-trigger__state { color: var(--jade); font-variant-numeric: tabular-nums; }
.is-active { border-color: var(--azure); color: var(--azure-bright); }
.is-active .sub-trigger__state { color: inherit; }
.is-error .sub-trigger__state { color: var(--warn); }
</style>

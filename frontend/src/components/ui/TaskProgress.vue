<script setup>
import { computed } from 'vue'
const props = defineProps({ value: { type: Number, default: 0 }, state: { type: String, default: 'active' }, indeterminate: Boolean, label: { type: String, default: 'Progreso de la tarea' } })
const percent = computed(() => Number.isFinite(props.value) ? Math.max(0, Math.min(100, props.value)) : 0)
</script>
<template>
  <div class="task-progress" :class="[`task-progress--${state}`, { 'is-indeterminate': indeterminate }]" role="progressbar" :aria-label="label" :aria-valuenow="indeterminate ? undefined : percent" :aria-valuemin="0" :aria-valuemax="100" :aria-valuetext="state === 'paused' ? 'En pausa' : state === 'error' ? 'Error' : undefined">
    <span class="task-progress__fill" :style="{ '--progress': percent / 100 }" />
  </div>
</template>
<style scoped>
.task-progress { height: .25rem; border-radius: var(--r-pill); background: var(--surface-3); overflow: hidden; min-width: 0; }
.task-progress__fill { display: block; width: 100%; height: 100%; background: var(--azure-bright); transform: scaleX(var(--progress)); transform-origin: left; transition: transform var(--t-base) var(--ease-silk); }
.task-progress--paused .task-progress__fill { background: var(--ink-soft); }
.task-progress--error .task-progress__fill { background: var(--coral); }
.task-progress--done .task-progress__fill { background: var(--jade); }
.is-indeterminate .task-progress__fill { width: 35%; transform: none; animation: task-progress-travel 1.6s ease-in-out infinite alternate; }
.task-progress--paused .task-progress__fill, .task-progress--error .task-progress__fill { animation: none; }
@keyframes task-progress-travel { from { transform: translateX(0); } to { transform: translateX(186%); } }
@media (prefers-reduced-motion: reduce) { .task-progress__fill { transition: none; animation: none; } }
</style>

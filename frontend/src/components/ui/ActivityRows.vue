<script setup>
import { ref, computed } from 'vue'
import Icon from './Icon.vue'

const props = defineProps({ tasks: { type: Array, required: true } })
const expanded = ref(false)
const waiting = computed(() => props.tasks.filter(t => t.status === 'queued'))
const compact = computed(() => waiting.value.length && props.tasks.length > 1)
const visible = computed(() => !compact.value || expanded.value
  ? props.tasks : props.tasks.filter(t => t.status !== 'queued'))
</script>

<template>
  <template v-for="task in visible" :key="task.id"><slot :task="task" /></template>
  <button v-if="compact" class="queue-toggle" :aria-expanded="expanded" @click="expanded = !expanded">
    <Icon name="chevron" :size="13" />
    {{ waiting.length }} en cola · {{ expanded ? 'Ocultar' : 'Ver detalles' }}
  </button>
</template>

<style scoped>
.queue-toggle { display: flex; gap: var(--s-2); align-items: center; padding: var(--s-3) var(--s-4); color: var(--ink-soft); font-size: var(--fs-sm); }
.queue-toggle:hover, .queue-toggle:focus-visible { color: var(--azure-bright); }
.queue-toggle[aria-expanded="true"] :deep(svg) { transform: rotate(90deg); }
</style>

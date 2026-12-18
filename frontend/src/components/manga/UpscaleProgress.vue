<script setup>
import { computed } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import TaskProgress from '@/components/ui/TaskProgress.vue'
import { etaTarea } from '@/lib/eta'

const props = defineProps({ task: { type: Object, required: true } })
const queued = computed(() => props.task.status === 'queued')
const eta = computed(() => queued.value ? '' : etaTarea(props.task))
</script>

<template>
  <div class="scale" :class="{ waiting: queued }">
    <div class="line">
      <Icon :name="queued ? 'clock' : 'spark'" :size="14" />
      <strong>{{ task.label }}</strong>
      <span>{{ task.color ? 'Color' : '4K' }}</span>
      <span class="state">{{ queued ? 'En cola' : task.pct + '%' }}</span>
    </div>
    <template v-if="!queued">
      <TaskProgress :value="task.pct" :indeterminate="!task.total" :label="'Escalando ' + task.label" />
      <div class="line meta">
        <span>{{ task.total ? task.pages + ' de ' + task.total + ' páginas' : 'Preparando…' }}</span>
        <span v-if="eta">{{ eta }}</span>
      </div>
      <div v-if="task.msg && task.msg !== task.label" class="meta">{{ task.msg }}</div>
    </template>
  </div>
</template>

<style scoped>
.scale { flex: 1; min-width: 0; display: grid; gap: var(--s-2); color: var(--prisma-accent, var(--azure)); font-size: var(--fs-xs); }
.line { display: flex; align-items: center; gap: var(--s-2); }
strong { color: var(--ink); font-weight: 600; }
.state { margin-left: auto; font-variant-numeric: tabular-nums; }
.meta, .waiting, .waiting strong { color: var(--ink-soft); }
.meta, .waiting .state { font-size: var(--fs-2xs); }
.meta { justify-content: space-between; font-variant-numeric: tabular-nums; }
</style>

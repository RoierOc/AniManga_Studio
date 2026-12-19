<script setup>
import { computed } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import TaskProgress from '@/components/ui/TaskProgress.vue'
import { formatChapter } from '@/lib/manga'

const props = defineProps({ task: { type: Object, required: true }, chapter: [String, Number] })
const download = computed(() => props.task.kind === 'download')
const queued = computed(() => props.task.status === 'queued')
const action = computed(() => download.value ? 'Descargando' : props.task.color ? 'Escalando color' : 'Escalando')
</script>

<template>
  <div class="job" :class="{ 'job--queued': queued }" :data-tip="queued ? (download ? 'Descarga en cola' : 'Escalado en cola') : task.total ? task.pages + ' de ' + task.total + ' páginas' : action">
    <div class="job__line">
      <Icon :name="download ? 'download' : task.color ? 'palette' : 'spark'" :size="13" />
      <span v-if="queued">{{ download ? 'Descarga' : task.color ? 'Color' : 'Escalado' }} en cola</span>
      <span v-else-if="task.status === 'starting'">Preparando…</span>
      <template v-else>
        {{ action }}
        <b v-if="task.total">{{ task.pct }}%</b>
      </template>
    </div>
    <TaskProgress v-if="!queued" :value="task.pct" :indeterminate="!task.total"
                  :label="action + ' · ' + formatChapter(chapter)" />
  </div>
</template>

<style scoped>
.job { width: 10rem; max-width: 32vw; display: grid; gap: var(--s-1); color: var(--tone, var(--azure-bright)); --azure-bright: var(--tone, var(--cyan)); }
.job__line { display: flex; align-items: center; gap: var(--s-1); font-size: var(--fs-xs); font-weight: 600; }
.job__line b { margin-left: auto; font: inherit; font-variant-numeric: tabular-nums; color: var(--ink); }
.job--queued { color: var(--ink-dim); }
</style>

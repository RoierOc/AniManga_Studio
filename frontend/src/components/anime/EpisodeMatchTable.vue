<script setup>
import { computed } from 'vue'
import Select from '@/components/ui/Select.vue'
import Icon from '@/components/ui/Icon.vue'
import { formatBytes } from '@/lib/format'
import { matchFor, matchIssues } from '@/lib/animeMatchReview'
const props = defineProps({ files: { type: Array, default: () => [] }, selected: { type: Array, default: () => [] }, edits: { type: Object, default: () => ({}) }, preview: Boolean, disabled: Boolean })
const emit = defineEmits(['update:selected', 'update:edits'])
const issues = computed(() => matchIssues(props.files, props.selected, props.edits))
const types = [{ value: 'episode', label: 'Episodio' }, { value: 'special', label: 'Especial / OVA' }]
function label(row) { return `${row.season ? `T${row.season} · ` : ''}${row.ep_type === 'special' ? 'Especial' : 'Ep'} ${row.episode}` }
function update(file, key, value) {
  emit('update:edits', { ...props.edits, [file.id]: { ...matchFor(file, props.edits), [key]: value } })
}
function toggle(file, checked) {
  emit('update:selected', checked ? [...new Set([...props.selected, file.id])] : props.selected.filter(id => id !== file.id))
}
</script>

<template>
  <div class="matches">
    <div class="matches__head"><span>Archivo</span><span>Asociación en la biblioteca</span></div>
    <div v-for="file in files" :key="file.id" class="matches__row" :class="{ 'is-excluded': !selected.includes(file.id), 'has-issue': issues[file.id] }">
      <label class="matches__file">
        <input type="checkbox" :disabled="disabled" :checked="selected.includes(file.id)" :aria-label="`${preview ? 'Corregir' : 'Incluir'} ${file.name}`" @change="toggle(file, $event.target.checked)" />
        <span><strong :data-tip="file.name">{{ file.name }}</strong><small>{{ formatBytes(file.size) }}<template v-if="file.already_local"> · Ya local</template><template v-if="!file.is_video"> · Archivo auxiliar</template></small></span>
      </label>
      <div v-if="file.is_video" class="matches__assignment">
        <Select :model-value="matchFor(file, edits).ep_type" :options="types" :disabled="!selected.includes(file.id)" :aria-label="`Tipo de ${file.name}`" @update:model-value="update(file, 'ep_type', $event)" />
        <label><span>Temporada</span><input type="number" min="1" max="99" placeholder="—" :disabled="!selected.includes(file.id)" :value="matchFor(file, edits).season" :aria-label="`Temporada de ${file.name}`" @input="update(file, 'season', $event.target.value === '' ? null : Number($event.target.value))" /></label>
        <label><span>Episodio</span><input type="number" min="1" max="9999" placeholder="?" :disabled="!selected.includes(file.id)" :value="matchFor(file, edits).episode" :aria-invalid="!!issues[file.id]" :aria-label="`Episodio de ${file.name}`" @input="update(file, 'episode', $event.target.value === '' ? null : Number($event.target.value))" /></label>
      </div>
      <span v-else class="matches__aux">Sin asociación de episodio</span>
      <p v-if="preview && label(file.preview_from || file) !== label(matchFor(file, edits))" class="matches__change">{{ label(file.preview_from || file) }} → {{ label(matchFor(file, edits)) }}</p>
      <p v-if="issues[file.id]" class="matches__issue" role="status"><Icon name="alert" :size="13" /> {{ issues[file.id] }}</p>
    </div>
  </div>
</template>

<style scoped>
.matches__head,.matches__row { display:grid; grid-template-columns:minmax(0,1fr) minmax(21rem,auto); gap:var(--s-3); }
.matches__head { padding:var(--s-2) var(--s-3); color:var(--ink-soft); font-size:var(--fs-xs); }
.matches__row { padding:var(--s-3); border-top:1px solid var(--line); align-items:center; }
.matches__row:hover { background:var(--surface); }
.matches__file { display:flex; align-items:center; gap:var(--s-3); min-width:0; cursor:pointer; }
.matches__file>span { min-width:0; }
.matches__file strong { display:block; font-size:var(--fs-sm); font-weight:500; overflow-wrap:anywhere; }
.matches__file small,.matches__aux { color:var(--ink-soft); font-size:var(--fs-xs); }
.matches__file input { accent-color:var(--azure); flex-shrink:0; }
.matches__assignment { display:flex; align-items:end; gap:var(--s-2); }
.matches__assignment label { display:grid; gap:var(--s-1); }
.matches__assignment label span { font-size:var(--fs-2xs); color:var(--ink-soft); }
.matches__assignment input { width:4.5rem; padding:var(--s-2); border:1px solid var(--line-2); border-radius:var(--r-sm); background:var(--surface-2); color:var(--ink); font-variant-numeric:tabular-nums; }
.matches__assignment input:focus-visible { outline:2px solid var(--azure-bright); outline-offset:2px; }
.matches__assignment input[aria-invalid=true] { border-color:var(--rose); }
.matches__issue { grid-column:1/-1; display:flex; align-items:center; gap:var(--s-2); color:var(--rose); font-size:var(--fs-xs); }
.matches__change { grid-column:1/-1; color:var(--azure-bright); font-size:var(--fs-xs); font-variant-numeric:tabular-nums; }
.is-excluded .matches__file strong { color:var(--ink-soft); }
@media(max-width:760px) { .matches__head { display:none; } .matches__row { grid-template-columns:1fr; } .matches__assignment { flex-wrap:wrap; padding-left:var(--s-5); } }
</style>

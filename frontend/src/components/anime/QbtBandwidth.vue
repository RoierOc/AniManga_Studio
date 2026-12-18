<script setup>
import { computed, onMounted, ref } from 'vue'
import { api } from '@/lib/api'
import { rememberedRef } from '@/lib/viewMemory'
import { useUiStore } from '@/stores/ui'
import Icon from '@/components/ui/Icon.vue'
import ErrorState from '@/components/ui/ErrorState.vue'

const MIB = 1024 * 1024
const limit = ref(null)
const input = ref('')
const busy = ref(false)
const error = ref('')
const previous = rememberedRef('anime:qbt:previous-bandwidth', null)
const label = computed(() => limit.value === null ? 'Consultar velocidad' : limit.value === 0
  ? 'Sin límite de descarga' : `Descarga: ${(limit.value / MIB).toLocaleString('es', { maximumFractionDigits: 3 })} MiB/s`)
const requested = computed(() => input.value === '' ? NaN : Math.round(Number(input.value) * MIB))
const valid = computed(() => Number.isFinite(requested.value) && requested.value >= 0 && requested.value <= 4 * 1024**3)
function apply(data) { limit.value = data.limit_bytes; input.value = String(data.limit_bytes / MIB) }
async function load() {
  busy.value = true; error.value = ''
  try { apply(await api.get('/api/anime/qbt/bandwidth')) }
  catch (e) { error.value = e.message || 'No se pudo consultar el límite' }
  finally { busy.value = false }
}
async function save(value, restore = false) {
  if (busy.value || limit.value === null) return
  busy.value = true; error.value = ''
  try {
    const data = await api.post('/api/anime/qbt/bandwidth', { limit_bytes: value })
    if (restore) previous.value = null
    else if (previous.value === null) previous.value = data.previous_limit_bytes
    apply(data)
    useUiStore().toast(restore ? 'Límite anterior restaurado' : 'Límite de descarga actualizado', 'ok')
  } catch (e) { error.value = e.message || 'No se pudo actualizar el límite' }
  finally { busy.value = false }
}
onMounted(load)
</script>

<template>
  <details class="bandwidth">
    <summary><Icon name="download" :size="14" /> {{ label }} <Icon name="chevron" :size="12" /></summary>
    <div class="bandwidth__body">
      <p>Afecta a todas las descargas de qBittorrent. La subida y la cola no cambian.</p>
      <form @submit.prevent="valid && save(requested)">
        <label>Límite en MiB/s <input v-model="input" type="number" min="0" max="4096" step="any" :disabled="busy || limit === null" /></label>
        <button type="submit" :disabled="busy || limit === null || !valid">{{ busy ? 'Consultando…' : 'Aplicar' }}</button>
        <button type="button" :disabled="busy || limit === null || limit === 0" @click="save(0)">Sin límite</button>
        <button v-if="previous !== null" type="button" :disabled="busy || limit === null" @click="save(previous, true)">Restaurar anterior</button>
      </form>
      <p>El límite se mantiene hasta que lo cambies o restaures el anterior.</p>
      <ErrorState v-if="error" title="No se pudo actualizar la velocidad" :detail="error" @retry="load" />
    </div>
  </details>
</template>

<style scoped>
.bandwidth { margin-bottom: var(--s-4); color: var(--ink-soft); }
.bandwidth summary { display: inline-flex; align-items: center; gap: var(--s-2); cursor: pointer; padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-sm); font-size: var(--fs-xs); }
.bandwidth summary::-webkit-details-marker { display: none; }
.bandwidth summary:hover { color: var(--azure-bright); border-color: var(--azure); }
.bandwidth__body { padding: var(--s-3) 0; }
.bandwidth p { font-size: var(--fs-xs); margin-bottom: var(--s-2); }
.bandwidth form { display: flex; flex-wrap: wrap; align-items: end; gap: var(--s-2); margin-bottom: var(--s-2); }
.bandwidth label { display: grid; gap: var(--s-1); font-size: var(--fs-xs); }
.bandwidth input { width: 8rem; padding: var(--s-2); color: var(--ink); background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-sm); }
.bandwidth button { padding: var(--s-2) var(--s-3); font-size: var(--fs-xs); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--ink); background: var(--surface); }
.bandwidth button[type='submit'] { color: var(--azure-bright); border-color: var(--azure); }
</style>

<script setup>
import { computed, ref, watch } from 'vue'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import ImageComparison from '@/components/ui/ImageComparison.vue'

const props = defineProps({
  models: { type: Object, default: () => ({}) },
  colors: { type: Object, default: () => ({}) },
  available: { type: Object, default: () => ({}) },
  previews: { type: Object, default: () => ({}) },
  modelValue: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['apply', 'retry'])
const selected = ref(props.modelValue)
const view = ref('detail')
const preview = computed(() => props.previews[selected.value]?.[view.value])
watch(() => props.modelValue, key => { selected.value = key })
const groups = computed(() => [
  { color: false, label: 'Blanco y negro', symbol: '⚫⚪', hint: 'Para páginas monocromas.' },
  { color: true, label: 'Color', symbol: '🎨', hint: 'Para páginas e ilustraciones a color.' },
].map(group => ({ ...group, entries: Object.entries(props.models).filter(([key]) => !!props.colors[key] === group.color) })))
const valid = computed(() => !!selected.value && selected.value in props.models && props.available[selected.value] !== false && !props.busy)
const canApply = computed(() => valid.value && selected.value !== props.modelValue)
</script>

<template>
  <div class="ump">
    <ErrorState v-if="error" title="No se pudo cargar el catálogo de modelos" :detail="error" @retry="emit('retry')" />
    <template v-else>
    <div class="ump__workspace">
    <div class="ump__groups">
      <section v-for="group in groups" :key="group.label" class="ump__group">
        <h4 class="ump__heading"><span aria-hidden="true">{{ group.symbol }}</span> {{ group.label }}</h4>
        <p class="ump__hint">{{ group.hint }}</p>
        <div class="ump__models">
          <button v-for="[key, label] in group.entries" :key="key" :data-model="key"
                  class="ump__model" :class="{ 'is-selected': selected === key }"
                  :aria-pressed="selected === key" :disabled="busy || available[key] === false" @click="selected = key">
            <span class="ump__name">{{ label }}</span>
            <span class="ump__state">
              <template v-if="available[key] === false">No instalado</template>
              <template v-else-if="modelValue === key"><Icon name="check" :size="12" /> En uso</template>
              <template v-else-if="selected === key">Seleccionado</template>
              <template v-else>Disponible</template>
            </span>
          </button>
          <p v-if="!group.entries.length" class="ump__hint">Sin modelos registrados.</p>
        </div>
      </section>
    </div>
    <section class="ump__preview" aria-label="Muestra del modelo seleccionado">
      <div class="ump__preview-head">
        <h4 class="ump__heading">{{ models[selected] || 'Comparar modelos' }}</h4>
        <div class="ump__views" role="group" aria-label="Vista de la muestra">
          <button v-for="[key, label] in [['detail', 'Detalle'], ['page', 'Página completa']]" :key="key" :data-view="key" :aria-pressed="view === key" @click="view = key">{{ label }}</button>
        </div>
      </div>
      <ImageComparison v-if="preview" :key="`${selected}-${view}`" :before="preview.before" :after="preview.after" />
      <p v-else class="ump__hint">Este modelo todavía no tiene una muestra local. Puedes seleccionarlo y usarlo igualmente.</p>
      <p v-if="preview" class="ump__hint ump__reference">Misma página de referencia para todos los modelos de {{ colors[selected] ? 'color' : 'blanco y negro' }}. La muestra no modifica tu manga.</p>
    </section>
    </div>
    <slot name="actions" :selected="selected" :valid="valid">
    <div class="ump__footer">
      <p class="ump__hint">Elegir una opción no cambia el modelo hasta que confirmes. Se aplica al escalado de manga de toda la app.</p>
      <button class="ump__apply" :disabled="!canApply" @click="emit('apply', selected)">
        <Spinner v-if="busy" :size="14" tone="light" /> {{ busy ? 'Cargando modelo…' : 'Usar este modelo' }}
      </button>
    </div>
    </slot>
    </template>
  </div>
</template>

<style scoped>
.ump { width: 100%; min-width: 0; container-type: inline-size; }
.ump__workspace { display: grid; gap: var(--s-5); align-items: start; }
.ump__preview { min-width: 0; }
.ump__preview-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); margin-bottom: var(--s-3); }
.ump__views { display: inline-flex; padding: var(--s-1); gap: var(--s-1); border: 1px solid var(--line); border-radius: var(--r-md); }
.ump__views button { padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); color: var(--ink-soft); font-size: var(--fs-xs); }
.ump__views button[aria-pressed="true"] { background: var(--azure-haze); color: var(--azure-bright); }
.ump__reference { margin-top: var(--s-3); }
@container (min-width: 55rem) {
  .ump__workspace { grid-template-columns: minmax(0, .85fr) minmax(0, 1.15fr); }
  .ump__workspace .ump__groups { grid-template-columns: 1fr; }
  .ump__preview { position: sticky; top: 0; }
}
.ump__groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: var(--s-5); }
.ump__heading { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-md); color: var(--ink); }
.ump__hint { font-size: var(--fs-xs); color: var(--ink-soft); line-height: 1.5; }
.ump__group > .ump__hint { margin: var(--s-1) 0 var(--s-3); }
.ump__models { display: grid; gap: var(--s-2); }
.ump__model { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); min-height: 3.25rem; padding: var(--s-3) var(--s-4); border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-2); text-align: left; }
.ump__model:hover:not(:disabled), .ump__model.is-selected { border-color: var(--azure); background: var(--azure-haze); }
.ump__model:disabled { opacity: .55; cursor: not-allowed; }
.ump__name { font-size: var(--fs-sm); font-weight: 500; color: var(--ink); overflow-wrap: anywhere; }
.ump__state { display: inline-flex; align-items: center; gap: var(--s-1); flex-shrink: 0; font-size: var(--fs-xs); color: var(--ink-soft); }
.ump__model.is-selected .ump__state { color: var(--azure-bright); }
.ump__footer { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--s-3); margin-top: var(--s-4); }
.ump__footer .ump__hint { flex: 1; min-width: min(100%, 12rem); max-width: 60ch; }
.ump__apply { display: inline-flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-4); border-radius: var(--r-md); background: var(--azure); color: var(--ink); font-size: var(--fs-sm); }
.ump__apply:disabled { opacity: .5; cursor: not-allowed; }
</style>

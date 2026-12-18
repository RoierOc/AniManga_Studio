<script setup>
import { ref, watch, nextTick } from 'vue'
import { useModal } from '@/lib/useModal'
import Icon from './Icon.vue'
defineOptions({ inheritAttrs: false })
defineProps({ modelValue: { type: Number, default: 1 }, label: { type: String, default: 'Comparar imágenes' }, disabled: Boolean })
const emit = defineEmits(['update:modelValue'])
const expanded = ref(false), root = ref(null), expandButton = ref(null)
useModal(() => expanded.value, () => { expanded.value = false }, root)
watch(expanded, async value => { if (!value) { await nextTick(); expandButton.value?.focus({ preventScroll: true }) } })
function fit() { emit('update:modelValue', 1) }
</script>
<template>
  <Teleport to="body" :disabled="!expanded">
    <section v-bind="$attrs" ref="root" class="comparison-workspace" :class="{ 'comparison-workspace--expanded': expanded }" :role="expanded ? 'dialog' : undefined" :aria-modal="expanded ? true : undefined" :aria-label="label">
      <header class="comparison-workspace__tools">
        <span class="comparison-workspace__name">{{ label }}</span>
        <slot name="tools" />
        <label class="comparison-workspace__zoom">Zoom {{ Math.round(modelValue * 100) }}%<input :value="modelValue" type="range" min="1" max="4" step=".25" aria-label="Zoom de la comparación" :disabled="disabled" @input="emit('update:modelValue', Number($event.target.value))" /></label>
        <button :disabled="disabled" @click="fit">Ajustar</button>
        <button ref="expandButton" :aria-label="expanded ? 'Cerrar vista ampliada' : 'Ampliar comparación'" @click="expanded = !expanded"><Icon :name="expanded ? 'collapse' : 'expand'" :size="15" /> {{ expanded ? 'Cerrar' : 'Ampliar' }}</button>
      </header>
      <div class="comparison-workspace__content"><slot /></div>
    </section>
  </Teleport>
</template>
<style scoped>
.comparison-workspace { min-width: 0; }
.comparison-workspace__tools { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); padding: var(--s-2) 0 var(--s-3); }
.comparison-workspace__name { flex: 1; font-size: var(--fs-xs); color: var(--ink-soft); min-width: 7rem; }
.comparison-workspace__zoom { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-xs); color: var(--ink-soft); font-variant-numeric: tabular-nums; }
input { width: 6rem; accent-color: var(--azure); }
button { display: inline-flex; gap: var(--s-2); align-items: center; padding: var(--s-2); border-radius: var(--r-sm); background: var(--surface-2); font-size: var(--fs-xs); color: var(--ink); }
button:hover:not(:disabled) { background: var(--azure-haze); color: var(--azure-bright); }
button:disabled { opacity: .45; cursor: not-allowed; }
:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.comparison-workspace--expanded { position: fixed; inset: var(--titlebar-h, 0rem) 0 0; z-index: 500; display: flex; flex-direction: column; background: var(--base); padding: var(--s-4); }
.comparison-workspace--expanded .comparison-workspace__content { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
.comparison-workspace--expanded .comparison-workspace__tools { flex-shrink: 0; }
.comparison-workspace--expanded :deep(.comparison__viewport) { flex: 1; min-height: 0; height: auto; --comparison-height: calc(100dvh - var(--titlebar-h, 0rem) - 11rem); }
.comparison-workspace--expanded :deep(.source-comparison__viewport) { height: calc(100dvh - var(--titlebar-h, 0rem) - 15rem); max-height: none; }
</style>

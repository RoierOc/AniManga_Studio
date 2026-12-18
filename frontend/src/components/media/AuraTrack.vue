<script setup>
import { computed } from 'vue'
const props = defineProps({ items: { type: Array, required: true }, active: [String, Number] })
const position = computed(() => props.items.findIndex(item => item.id === props.active) + 1)
const pad = n => String(n).padStart(2, '0')
</script>
<template>
  <span class="aura-track" aria-hidden="true"><i :style="{ transform: 'scaleX(' + position / items.length + ')' }" /></span>
  <span v-if="position" class="aura-index">{{ pad(position) }} <span>/ {{ pad(items.length) }}</span></span>
</template>
<style scoped>
.aura-track { flex: 1; height: .13rem; background: #ffffff45; }
.aura-track i { display: block; height: 100%; transform-origin: left; background: linear-gradient(90deg,var(--prisma-accent),var(--hero-other,var(--prisma-accent))); }
.aura-index { font: 600 .9rem var(--font-mono); }
.aura-index span { opacity: .75; }
@media (prefers-reduced-motion: no-preference) { .aura-track i { transition: transform .45s var(--ease-silk); } }
</style>

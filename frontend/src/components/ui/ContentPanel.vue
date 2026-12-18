<script setup>
defineProps({ viewKey: { type: [String, Number], required: true } })
</script>
<template><div :key="viewKey" class="content-panel"><slot /></div></template>
<style scoped>
.content-panel { min-width: 0; animation: content-arrive var(--t-fast) var(--ease-silk); }
@keyframes content-arrive { from { opacity: .6; transform: translateY(.25rem); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .content-panel { animation: none; } }
</style>

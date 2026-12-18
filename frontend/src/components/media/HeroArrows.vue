<script setup>
import Icon from '@/components/ui/Icon.vue'

defineEmits(['step'])
</script>

<template>
  <button class="hero__arr hero__arr--l" aria-label="Anterior" @click="$emit('step', -1)">
    <Icon name="chevron" :size="32" />
  </button>
  <button class="hero__arr hero__arr--r" aria-label="Siguiente" @click="$emit('step', 1)">
    <Icon name="chevron" :size="32" />
  </button>
</template>

<style scoped>
.hero__arr {
  position: absolute; z-index: 2;
  top: calc(var(--overlay, 0rem) + var(--pr-tabs, 0rem));
  bottom: var(--rail-room, 0rem);
  width: min(5vw, 5rem); padding: 0; border: 0; background: transparent;
  display: grid; place-items: center; cursor: pointer;
  color: color-mix(in srgb, var(--prisma-accent, var(--azure-bright)), white 28%);
  opacity: 0;
}
.hero__arr--l { left: 0; --origin: left; --shift: -.25rem; }
.hero__arr--r { right: 0; --origin: right; --shift: .25rem; }
.hero__arr--l svg { rotate: 180deg; }
.hero__arr::before {
  content: ''; position: absolute; inset: 0; pointer-events: none;
  background: radial-gradient(ellipse 105% 46% at var(--origin) center,
    color-mix(in srgb, currentColor 32%, transparent), transparent);
}
.hero__arr svg {
  position: relative; filter: drop-shadow(0 .08rem .12rem #000) drop-shadow(0 0 .4rem #000b);
}
.hero__arr:is(:hover,:focus-visible) { opacity: 1; }
.hero__arr:focus-visible { outline-offset: -.25rem; }
@media (prefers-reduced-motion: no-preference) {
  .hero__arr { transition: opacity var(--t-base), color var(--t-cine); }
  .hero__arr svg { transition: translate var(--t-base) var(--ease-silk); }
  .hero__arr:is(:hover,:focus-visible) svg { translate: var(--shift) 0; }
}
@media (hover: none) { .hero__arr { opacity: 1; } }
@media (max-width: 860px) {
  .hero__arr { width: 2.5rem; top: 1rem; bottom: auto; height: 3rem; }
  .hero__arr svg { width: 1.4rem; }
}
</style>

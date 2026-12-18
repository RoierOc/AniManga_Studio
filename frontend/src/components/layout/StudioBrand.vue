<script setup>
import { useUiStore } from '@/stores/ui'
const ui = useUiStore()
</script>

<template>
  <button class="brand__home" data-tip="Ir al inicio" aria-label="Ir al inicio" @click="ui.goto('home')">
    <span class="brand__mark">
      <span class="brand__kanji jp">青</span>
      <span class="brand__pulse" />
    </span>
    <span class="brand__text">
      <span class="brand__name">AniManga</span>
      <span class="brand__sub">STUDIO</span>
    </span>
  </button>
</template>

<style scoped>
.brand__home {
  display: flex; align-items: center; gap: var(--s-3); min-width: 0;
  text-align: left; border-radius: var(--r-sm);
  transition: transform var(--t-fast) var(--ease-snap);
}
.brand__home:hover .brand__mark { box-shadow: 0 0 0 1px var(--azure-glow), var(--glow-azure); }
.brand__home:active { transform: scale(.97); }
.is-collapsed .brand__home { gap: 0; }
.brand__mark {
  position: relative;
  width: 2.375rem; height: 2.375rem; flex-shrink: 0;
  display: grid; place-items: center;
  border-radius: var(--r-sm);
  background: radial-gradient(circle at 30% 25%, var(--azure) 0%, var(--azure-ink) 90%);
  box-shadow: var(--glow-azure);
}
.brand__kanji { font-size: 1.25rem; color: #fff; font-weight: 700; }
.brand__pulse {
  position: absolute; inset: -3px;
  border-radius: inherit;
  border: 1px solid var(--azure-glow);
  animation: pulse-live 3s var(--ease-drift) infinite;
}
.brand__text { display: flex; flex-direction: column; line-height: 1; overflow: hidden; }
.brand__name { font-family: var(--font-display); font-weight: 600; font-size: 1.05rem; letter-spacing: -0.01em; white-space: nowrap; }
.brand__sub  { font-family: var(--font-mono); font-size: var(--fs-2xs); color: var(--azure); letter-spacing: var(--tracking-caps); }
.is-collapsed .brand__text { display: none; }
.pr-brand {
  --azure: var(--prisma-accent);
  --azure-ink: color-mix(in srgb, var(--azure) 32%, #030819);
  --azure-glow: var(--prisma-halo);
  --glow-azure: 0 0 1.25rem var(--azure-glow);
}
.pr-brand .brand__mark { background: radial-gradient(circle at 30% 25%, color-mix(in srgb,var(--azure) 78%,#000), var(--azure-ink) 90%); }
@media (prefers-reduced-motion: no-preference) {
  .pr-brand .brand__sub { transition: color .45s; }
  .pr-brand .brand__mark { transition: box-shadow .45s; }
}
@media (prefers-reduced-motion: reduce) { .brand__pulse { animation: none; } }
</style>

<script setup>
import { vHeroFrame } from '@/lib/heroFrame'
import { heroImage, imgProxy } from '@/lib/img'
import { tintArtwork } from '@/lib/prismaPalette'
import { vtTag } from '@/lib/vt'
defineProps({ anime: { type: Object, required: true }, label: String })
const emit = defineEmits(['open'])
function open(event) {
  vtTag(event.currentTarget, 'img')
  emit('open')
}
</script>

<template>
  <button class="discovery-banner" data-artwork @click="open">
    <img v-hero-frame v-if="anime.banner || anime.cover" :src="anime.banner ? heroImage(anime.banner) : imgProxy(anime.cover, 320)"
         :class="{ portrait: !anime.banner }" alt="" @load="tintArtwork" @error="$event.target.hidden = true" />
    <span class="eyebrow"><i class="tick" />{{ label }}</span>
    <strong>{{ anime.title }}</strong>
    <span class="caption"><slot /></span>
    <slot name="poster" />
  </button>
</template>

<style scoped>
.discovery-banner { position: relative; isolation: isolate; display: flex; flex-direction: column; align-items: flex-start;
  justify-content: center; gap: .65rem; text-align: left; width: 100%; min-height: clamp(12rem,26vh,19rem);
  background: var(--art-base,var(--surface)); padding: 1.75rem 3vw; overflow: hidden;
  margin-bottom: var(--s-5); border-radius: var(--r-lg); }
img, .discovery-banner::before { position: absolute; inset: 0; width: 100%; height: 100%; z-index: -2; object-fit: cover; object-position: 60% 36%; }
img.portrait { width: 33%; left: auto; object-fit: contain; object-position: center; }
.discovery-banner::before { content: ''; z-index: -1;
  background: linear-gradient(100deg,var(--art-base,#091020) 4%,color-mix(in srgb,var(--art-base,#091020) 79%,transparent) 35%,transparent 70%),
    linear-gradient(0deg,#03061159,transparent 48%); }
.eyebrow { --azure: var(--art-accent,var(--prisma-accent)); font-size: var(--fs-xs); font-weight: 700; }
strong { font: 650 clamp(1.65rem,2.6vw,3.2rem)/1.06 var(--font-display); letter-spacing: -.035em; text-wrap: balance;
  width: 58%; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.caption { max-width: 60%; font-size: var(--fs-sm); color: #edf2ff; }
strong,.caption { text-shadow: 0 .1rem .3rem #050711; }
@media (prefers-reduced-motion: no-preference) {
  img { transition: transform .6s var(--ease-silk); }
  .discovery-banner:is(:hover,:focus-visible) img:not(.portrait) { transform: scale(1.035); }
}
</style>

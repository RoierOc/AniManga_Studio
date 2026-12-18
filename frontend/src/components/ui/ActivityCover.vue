<script setup>
import { computed } from 'vue'
import { useAnimeStore } from '@/stores/anime'
import { imgProxy } from '@/lib/img'
import { tintArtwork } from '@/lib/prismaPalette'

const props = defineProps({ group: { type: Object, required: true } })
const anime = useAnimeStore()
const cover = computed(() => {
  const g = props.group
  if (g.cover || !g.isAnime) return g.cover
  const id = g.tasks.find(t => t.animeId)?.animeId
  const matches = anime.library.filter(a => id ? String(a.id) === String(id) : a.title === g.title)
  return matches.length === 1 ? matches[0].cover : ''
})
</script>

<template>
  <span class="activity-cover" aria-hidden="true">
    <span>{{ (group.title || '?').trim().charAt(0).toUpperCase() }}</span>
    <img v-if="cover" :key="cover" :src="imgProxy(cover, 96)" alt="" loading="lazy" decoding="async"
         @error="$event.target.hidden = true" @load="tintArtwork" />
  </span>
</template>

<style scoped>
.activity-cover > * { grid-area: 1 / 1; }
.activity-cover span { color: var(--ink-faint); font-size: var(--fs-xs); font-weight: 700; }
.activity-cover img { width: 100%; height: 100%; object-fit: cover; min-height: 0; }
</style>

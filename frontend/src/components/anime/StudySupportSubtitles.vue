<script setup>
import { useAnimeStore } from '@/stores/anime'
import { useLanguageStudyStore } from '@/stores/languageStudy'
import { studySubtitleStyle } from '@/lib/studySubtitleStyle'
defineProps({ segments: { type: Array, required: true } })
const anime = useAnimeStore()
const study = useLanguageStudyStore()
</script>

<template>
  <div v-if="segments.length" class="study-support" lang="es" tabindex="0" role="group"
       aria-label="Subtítulo de ayuda en español" @click.stop @dblclick.stop @wheel.stop @keydown.stop>
    <p v-for="segment in segments" :key="segment.id" :style="studySubtitleStyle(segment, anime.nativeSubStyle, study.secondaryScale)">{{ segment.text }}</p>
  </div>
</template>

<style scoped>
.study-support {
  position: absolute;
  left: var(--s-4);
  right: calc(min(27rem, 90vw) + var(--s-4));
  bottom: calc(var(--study-bottom, 8rem) + var(--s-3));
  z-index: 5;
  text-align: center;
  color: #fff;
  font-family: var(--font-body);
  font-size: var(--fs-md);
  line-height: 1.4;
  text-shadow: -.0625rem -.0625rem .0625rem #000, .0625rem .0625rem .0625rem #000, 0 .125rem .1875rem #000;
}
.study-support:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.study-support p {
  margin: 0;
  padding: var(--s-1) var(--s-2);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.study-support p + p { margin-top: var(--s-1); }
</style>

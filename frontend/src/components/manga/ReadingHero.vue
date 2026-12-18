<script setup>
import { computed, ref } from 'vue'
import { genero } from '@/lib/etiquetas'
import { imgProxy } from '@/lib/img'
import { useHeroAccent } from '@/lib/useHeroAccent'
import { vtTag } from '@/lib/vt'
import Icon from '@/components/ui/Icon.vue'

const props = defineProps({ item: { type: Object, required: true } })
const emit = defineEmits(['open', 'resume', 'cover-error'])
const art = ref(null)
function open() {
  vtTag(art.value, '.cover img')
  emit('open')
}
const cover = computed(() => imgProxy(props.item.cover, 640))
const metadata = computed(() => {
  const { chapter_count: count, upscaled, genres } = props.item
  return [
    count && (count === 1 ? '1 capítulo' : count + ' capítulos'),
    upscaled && upscaled + ' en 4K',
    ...(genres || []).slice(0, 3).map(genero),
  ].filter(Boolean).join(' · ')
})
const onLoad = useHeroAccent(cover, null, true)
</script>

<template>
  <section ref="art" class="reading-hero" aria-label="Manga destacado">
    <div class="panel" aria-hidden="true"><img :src="cover" alt="" /></div>
    <div class="copy">
      <p class="eyebrow"><span class="tick" />{{ item._resume ? 'EN LECTURA' : 'DE TU BIBLIOTECA' }}</p>
      <h1>{{ item.name }}</h1>
      <p v-if="metadata" class="genres">{{ metadata }}</p>
      <div class="actions">
        <button v-if="item._resume" @click="$emit('resume')">
          <Icon name="book" :size="17" /> Continuar · Cap. {{ item._resume.lastChapter }}
        </button>
        <button @click="open"><Icon v-if="!item._resume" name="book" :size="17" /> Ver capítulos</button>
      </div>
    </div>
    <button class="cover" :aria-label="'Ver ' + item.name" @click="open">
      <img :key="cover" :src="cover" alt="" @load="onLoad" @error="$emit('cover-error', item.cover)" />
    </button>
  </section>
</template>

<style scoped>
.reading-hero { position: relative; isolation: isolate; display: grid; grid-template-columns: minmax(0, 3fr) 2fr; align-items: center;
  gap: var(--s-4); padding-block: var(--s-4) var(--s-8); }
.panel { position: absolute; inset: 0 0 1rem 34%; z-index: -1; overflow: hidden;
  clip-path: polygon(19% 0,100% 0,100% 100%,0 100%); background: var(--azure);
  mask-image: linear-gradient(100deg,transparent 3%,black 55%,transparent 100%); }
.panel img { width: 100%; height: 100%; object-fit: cover; object-position: center 29%;
  filter: grayscale(1) contrast(1.3); mix-blend-mode: multiply; opacity: .85; }
.panel::after { content: ''; position: absolute; inset: 0;
  background: radial-gradient(var(--base) .055rem,transparent .08rem) 0 0 / .23rem .23rem,
    linear-gradient(105deg,var(--base) 15%,transparent 75%); }
.copy { text-shadow: 0 .15rem .35rem var(--base); }
.eyebrow { font-size: var(--fs-xs); font-weight: 700; letter-spacing: .2em; }
h1 { font: 700 clamp(1.8rem, 3.3vw, 4rem)/1.05 var(--font-display); text-wrap: balance;
  margin: var(--s-3) 0; letter-spacing: -.045em; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.genres { color: var(--ink-soft); font-size: var(--fs-sm); }
.cover { justify-self: center; border-radius: var(--r-md); }
.cover img { display: block; height: clamp(12rem, 32vh, 21rem); max-width: 32vw; object-fit: contain;
  border-radius: inherit; box-shadow: 0 1rem 2rem #0006; }
.actions { display: flex; flex-wrap: wrap; gap: var(--s-3); margin-top: var(--s-5); }
.actions button { display: flex; align-items: center; gap: var(--s-2); padding: .8rem 1.2rem;
  border-radius: var(--r-md); background: var(--surface-2); font-weight: 600; }
.actions button:first-child, .actions button:hover { background: var(--azure); color: var(--ink-on-accent); }
.actions button:first-child:hover { background: white; }
</style>

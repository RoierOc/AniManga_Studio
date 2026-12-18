<script setup>
import { computed, watch } from 'vue'
import { useStudyDictionaryStore } from '@/stores/studyDictionary'
const props = defineProps({ segment: { type: Object, required: true } })
const emit = defineEmits(['phrase', 'word'])
const dictionary = useStudyDictionaryStore()
const tokens = computed(() => dictionary.tokens[props.segment.text] || [])
dictionary.loadStatus()
watch(() => [props.segment.text, dictionary.status.ready, dictionary.status.version], () => dictionary.analyze(props.segment.text), { immediate: true })
const consultable = token => token.known && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(token.text)
</script>

<template>
  <div v-if="tokens.length" class="study-japanese">
    <span class="study-japanese__line"><template v-for="(token, index) in tokens" :key="index"><button v-if="consultable(token)" type="button" :aria-label="`Consultar ${token.text}`" :aria-pressed="dictionary.selected?.segmentId === segment.id && dictionary.selected?.index === index" @click="emit('word', { token, index, anchor: $event.currentTarget })">{{ token.text }}</button><span v-else>{{ token.text }}</span></template></span>
    <button type="button" class="study-japanese__phrase" aria-label="Consultar frase en español" data-tip="Consultar la frase completa en español" @click="emit('phrase')">Consultar frase</button>
  </div>
  <button v-else type="button" @click="emit('phrase')">{{ segment.text }}</button>
</template>

<style scoped>
.study-japanese__line { white-space: pre-wrap; overflow-wrap: anywhere; }
.study-japanese__line button { padding: 0; border: 0; border-radius: 0; background: transparent; color: inherit; font: inherit; line-height: inherit; text-shadow: inherit; -webkit-text-stroke: inherit; cursor: pointer; }
.study-japanese__line button:hover, .study-japanese__line button[aria-pressed=true] { text-decoration: underline; text-decoration-color: var(--azure-bright); text-underline-offset: .18em; }
.study-japanese button:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.study-japanese__phrase { display: block; margin: var(--s-1) auto 0; padding: var(--s-1) var(--s-2); background: transparent; color: inherit; font-family: var(--font-body); font-size: var(--fs-xs); font-weight: 500; line-height: 1.4; -webkit-text-stroke: 0; text-shadow: inherit; border-radius: var(--r-sm); }
.study-japanese__phrase:hover { text-decoration: underline; text-underline-offset: .2em; }
</style>

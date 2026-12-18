<script setup>
import PlayerTrackList from './PlayerTrackList.vue'
defineProps({ tracks: { type: Array, default: () => [] }, selected: { type: Number, default: -1 }, compact: Boolean })
defineEmits(['select'])
</script>
<template><PlayerTrackList class="subtitle-tracks" :tracks="tracks" :selected="selected" :compact="compact" @select="$emit('select', $event)" /></template>

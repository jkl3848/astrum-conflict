<script setup lang="ts">
import { computed } from 'vue'
import { ICONS, type IconDef, type IconName } from '../lib/icons'

const props = defineProps<{ name: IconName }>()
const icon = computed<IconDef>(() => ICONS[props.name])
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    class="inline-block h-[1em] w-[1em] shrink-0"
    :fill="icon.fill ? 'currentColor' : 'none'"
    stroke="currentColor"
    stroke-width="2.2"
    stroke-linejoin="round"
    stroke-linecap="round"
    aria-hidden="true"
  ><path :d="icon.d" /></svg>
</template>

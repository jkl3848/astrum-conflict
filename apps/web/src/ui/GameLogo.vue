<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { loadArtUrl } from '../lib/art'

// Art is gitignored, so this file is missing on a clean checkout (including CI). Unlike a static
// import, a glob that matches nothing is an empty object instead of a build error.
const bundledLogos = import.meta.glob<string>(
  '../../../../.asset-cache/logo/astrum_conflict_logo_color_trans.png',
  { query: '?url', import: 'default', eager: true },
)
const bundledLogo: string | undefined = Object.values(bundledLogos)[0]

const props = withDefaults(
  defineProps<{
    to?: string
    /** Tailwind max-height class segment, e.g. `max-h-16` */
    maxHeightClass?: string
    /** Tailwind font-size classes for the text logo shown when there is no image */
    textClass?: string
    priority?: 'eager' | 'lazy'
  }>(),
  {
    to: '/',
    maxHeightClass: 'max-h-20',
    textClass: 'text-2xl',
    priority: 'lazy',
  },
)

const src = ref(bundledLogo)

// Only hit Storage when a remote logo is opted into; otherwise use the bundled image or the text.
onMounted(async () => {
  if (import.meta.env.VITE_REMOTE_LOGO !== 'true') return
  const remote = await loadArtUrl('logo/astrum_conflict_logo_color_trans.png')
  if (remote) src.value = remote
})
</script>

<template>
  <component :is="to ? RouterLink : 'div'" :to="to" class="inline-block">
    <img
      v-if="src"
      :src="src"
      alt="Astrum Conflict"
      class="w-auto drop-shadow-[4px_4px_0_#0d3d5c]"
      :class="maxHeightClass"
      :loading="priority"
      decoding="async"
    />
    <span v-else class="comic-title block leading-none" :class="textClass">Astrum Conflict</span>
  </component>
</template>
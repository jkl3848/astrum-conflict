<script setup lang="ts">
import { RouterLink } from 'vue-router'
import logo from '../images/astrum-conflict-logo.png'

withDefaults(
  defineProps<{
    to?: string
    /** Tailwind max-height class segment, e.g. `max-h-16` */
    maxHeightClass?: string
    priority?: 'eager' | 'lazy'
  }>(),
  {
    to: '/',
    maxHeightClass: 'max-h-20',
    priority: 'lazy',
  },
)
</script>

<template>
  <component :is="to ? RouterLink : 'div'" :to="to" class="inline-block">
    <img
      :src="logo"
      alt="Astrum Conflict"
      class="w-auto drop-shadow-[4px_4px_0_#0d3d5c]"
      :class="maxHeightClass"
      :loading="priority"
      decoding="async"
    />
  </component>
</template>

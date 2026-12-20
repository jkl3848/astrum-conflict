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
    priority: 'eager',
  },
)
</script>

<template>
  <component :is="to ? RouterLink : 'div'" :to="to" class="inline-block">
    <img
      :src="logo"
      alt="Astrum Conflict"
      class="w-auto"
      :class="maxHeightClass"
      :loading="priority"
      decoding="sync"
    />
  </component>
</template>

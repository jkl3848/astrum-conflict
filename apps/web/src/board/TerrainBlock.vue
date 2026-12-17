<script setup lang="ts">
import { ELEVATION_STEP } from './layout'

defineProps<{ x: number; y: number; height: number }>()
</script>

<template>
  <!-- A 1x1 terrain block: blocks movement and Line of Sight; Flight units can stand on top. -->
  <TresMesh :position="[x, (height * ELEVATION_STEP) / 2, y]" cast-shadow receive-shadow>
    <TresBoxGeometry :args="[0.96, height * ELEVATION_STEP, 0.96]" />
    <TresMeshStandardMaterial color="#7d8a5a" />
  </TresMesh>
</template>

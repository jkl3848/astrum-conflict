<script setup lang="ts">
defineProps<{
  x: number
  y: number
  /** Carried by the unit on this square: shown above its standee. */
  carried?: boolean
  /** Dropped and waiting for its player to place it: pulses brighter. */
  pending?: boolean
}>()
</script>

<template>
  <!-- Scenario objective token: a gold disc on its square, or floating over its carrier. -->
  <TresMesh :position="[x, carried ? 1.95 : 0.04, y]">
    <TresCylinderGeometry :args="carried ? [0.18, 0.18, 0.06, 20] : [0.3, 0.3, 0.06, 20]" />
    <TresMeshStandardMaterial color="#e8b84a" emissive="#e8b84a" :emissive-intensity="pending ? 0.9 : 0.25" />
  </TresMesh>
</template>

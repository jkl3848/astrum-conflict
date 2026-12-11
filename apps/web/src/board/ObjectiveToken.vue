<script setup lang="ts">
defineProps<{ x: number; y: number }>()
</script>

<template>
  <!-- Scenario objective token: a flat gold disc on its square. -->
  <TresMesh :position="[x, 0.04, y]">
    <TresCylinderGeometry :args="[0.3, 0.3, 0.06, 20]" />
    <TresMeshStandardMaterial color="#e8b84a" emissive="#e8b84a" :emissive-intensity="0.25" />
  </TresMesh>
</template>

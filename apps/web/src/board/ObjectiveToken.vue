<script setup lang="ts">
import { Billboard } from '@tresjs/cientos'
import { objectiveTexture } from './textures'

defineProps<{
  x: number
  y: number
  /** Carried by the unit on this square: shown above its standee. */
  carried?: boolean
  /** Dropped and waiting for its player to place it: drawn larger. */
  pending?: boolean
}>()
</script>

<template>
  <!-- Scenario objective: a cardboard token on its square, or floating over its carrier. -->
  <Billboard v-if="carried" :position="[x, 2.35, y]">
    <TresMesh>
      <TresPlaneGeometry :args="[0.56, 0.56]" />
      <TresMeshBasicMaterial :map="objectiveTexture()" :transparent="true" :alpha-test="0.1" />
    </TresMesh>
  </Billboard>
  <TresGroup v-else :position="[x, 0, y]" :scale="pending ? 1.25 : 1">
    <TresMesh :position="[0, 0.05, 0]" cast-shadow>
      <TresCylinderGeometry :args="[0.42, 0.42, 0.08, 32]" />
      <TresMeshLambertMaterial color="#f4f0e8" />
    </TresMesh>
    <TresMesh :position="[0, 0.095, 0]" :rotation-x="-Math.PI / 2">
      <TresPlaneGeometry :args="[0.86, 0.86]" />
      <TresMeshBasicMaterial :map="objectiveTexture()" :transparent="true" :alpha-test="0.1" />
    </TresMesh>
  </TresGroup>
</template>

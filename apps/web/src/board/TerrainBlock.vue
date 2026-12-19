<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { BackSide, type Mesh } from 'three'
import { ELEVATION_STEP } from './layout'
import { crateTexture } from './textures'

const props = defineProps<{
  x: number
  y: number
  height: number
  kind?: string
  breakable?: number
  maxBreakable?: number
  /** The targeting attack can hit this piece (gold ring). */
  targetable?: boolean
}>()

const ice = computed(() => props.kind === 'ice-wall')
/** Ice Walls look more cracked (more transparent) as their Breakable value runs down. */
const opacity = computed(() =>
  ice.value && props.breakable !== undefined && props.maxBreakable
    ? 0.45 + 0.45 * (props.breakable / props.maxBreakable)
    : 1,
)
const h = computed(() => props.height * ELEVATION_STEP)

// BoardGrid reads this to turn a click on the block into a click on its square.
const block = shallowRef<Mesh | null>(null)
watch(() => [block.value, props.x, props.y] as const, ([mesh, x, y]) => {
  if (mesh) mesh.userData.cell = { x, y }
}, { flush: 'post' })
</script>

<template>
  <!-- A 1x1 terrain block: blocks movement and Line of Sight; Flight units can stand on top. -->
  <TresGroup>
    <TresMesh ref="block" :position="[x, h / 2, y]" cast-shadow receive-shadow>
      <TresBoxGeometry :args="[0.9, h, 0.9]" />
      <TresMeshLambertMaterial v-if="ice" color="#8fdcff" :transparent="true" :opacity="opacity" emissive="#1b5f86" />
      <TresMeshLambertMaterial v-else :map="crateTexture()" />
    </TresMesh>
    <!-- ink outline -->
    <TresMesh :position="[x, h / 2, y]">
      <TresBoxGeometry :args="[0.97, h + 0.07, 0.97]" />
      <TresMeshBasicMaterial :color="ice ? '#0f3d5c' : '#0d0b10'" :side="BackSide" />
    </TresMesh>
    <TresMesh v-if="targetable" :position="[x, 0.04, y]" :rotation="[-Math.PI / 2, 0, 0]">
      <TresRingGeometry :args="[0.68, 0.84, 40]" />
      <TresMeshBasicMaterial color="#ffb800" />
    </TresMesh>
  </TresGroup>
</template>

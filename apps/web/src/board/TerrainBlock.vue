<script setup lang="ts">
import { computed } from 'vue'
import { ELEVATION_STEP } from './layout'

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
const emit = defineEmits<{ select: [] }>()

const ice = computed(() => props.kind === 'ice-wall')
/** Ice Walls look more cracked (more transparent) as their Breakable value runs down. */
const opacity = computed(() =>
  ice.value && props.breakable !== undefined && props.maxBreakable
    ? 0.45 + 0.45 * (props.breakable / props.maxBreakable)
    : 1,
)
const h = computed(() => props.height * ELEVATION_STEP)
</script>

<template>
  <!-- A 1x1 terrain block: blocks movement and Line of Sight; Flight units can stand on top. -->
  <TresGroup>
    <TresMesh :position="[x, h / 2, y]" cast-shadow receive-shadow @click="emit('select')">
      <TresBoxGeometry :args="[0.96, h, 0.96]" />
      <TresMeshStandardMaterial
        :color="ice ? '#9fd8f5' : '#7d8a5a'"
        :transparent="ice"
        :opacity="opacity"
        :roughness="ice ? 0.15 : 0.9"
      />
    </TresMesh>
    <TresMesh v-if="targetable" :position="[x, 0.03, y]" :rotation="[-Math.PI / 2, 0, 0]">
      <TresRingGeometry :args="[0.5, 0.62, 32]" />
      <TresMeshBasicMaterial color="#f5c542" />
    </TresMesh>
  </TresGroup>
</template>

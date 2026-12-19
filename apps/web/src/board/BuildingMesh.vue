<script setup lang="ts">
import { computed } from 'vue'
import { BackSide } from 'three'
import type { EntranceDir } from './layout'
import { brickTexture } from './textures'

const props = defineProps<{
  x: number
  y: number
  w: number
  h: number
  entrance?: EntranceDir
  selected?: boolean
  /** Aimed somewhere it may not stand. */
  invalid?: boolean
}>()

const emit = defineEmits<{ select: [] }>()

const T = 0.1
const H = 1.35
const gap = 0.7
const color = computed(() => (props.invalid ? '#e0442f' : props.selected ? '#7fd6cd' : '#a284bd'))

const walls = computed(() => {
  const e = props.entrance ?? 'S'
  const w = props.w
  const h = props.h
  const cx = 0
  const cz = 0
  const halfW = w / 2
  const halfH = h / 2
  const items: { key: string; pos: [number, number, number]; args: [number, number, number] }[] = []

  function add(key: string, x: number, z: number, sx: number, sz: number) {
    items.push({ key, pos: [x, H / 2, z], args: [sx, H, sz] })
  }

  // North / South walls (along X)
  if (e === 'N') {
    const side = (w - gap) / 2
    add('n-l', cx - (gap / 2 + side / 2), cz - halfH + T / 2, side, T)
    add('n-r', cx + (gap / 2 + side / 2), cz - halfH + T / 2, side, T)
  } else {
    add('n', cx, cz - halfH + T / 2, w, T)
  }
  if (e === 'S') {
    const side = (w - gap) / 2
    add('s-l', cx - (gap / 2 + side / 2), cz + halfH - T / 2, side, T)
    add('s-r', cx + (gap / 2 + side / 2), cz + halfH - T / 2, side, T)
  } else {
    add('s', cx, cz + halfH - T / 2, w, T)
  }
  // West / East walls (along Z)
  if (e === 'W') {
    const side = (h - gap) / 2
    add('w-l', cx - halfW + T / 2, cz - (gap / 2 + side / 2), T, side)
    add('w-r', cx - halfW + T / 2, cz + (gap / 2 + side / 2), T, side)
  } else {
    add('w', cx - halfW + T / 2, cz, T, h)
  }
  if (e === 'E') {
    const side = (h - gap) / 2
    add('e-l', cx + halfW - T / 2, cz - (gap / 2 + side / 2), T, side)
    add('e-r', cx + halfW - T / 2, cz + (gap / 2 + side / 2), T, side)
  } else {
    add('e', cx + halfW - T / 2, cz, T, h)
  }
  return items
})
</script>

<template>
  <TresGroup
    :position="[x + w / 2 - 0.5, 0, y + h / 2 - 0.5]"
    @click.stop="emit('select')"
  >
    <!-- floor, so squares inside read as inside -->
    <TresMesh :position="[0, 0.008, 0]" :rotation-x="-Math.PI / 2">
      <TresPlaneGeometry :args="[w, h]" />
      <TresMeshBasicMaterial color="#5d3f74" :transparent="true" :opacity="0.3" :depth-write="false" />
    </TresMesh>
    <template v-for="wall in walls" :key="wall.key">
      <TresMesh :position="wall.pos" cast-shadow receive-shadow>
        <TresBoxGeometry :args="wall.args" />
        <TresMeshLambertMaterial :map="brickTexture(Math.max(wall.args[0], wall.args[2]))" :color="color" />
      </TresMesh>
      <!-- pale cap, like the trim on a printed building -->
      <TresMesh :position="[wall.pos[0], H + 0.03, wall.pos[2]]">
        <TresBoxGeometry :args="[wall.args[0] + 0.05, 0.06, wall.args[2] + 0.05]" />
        <TresMeshLambertMaterial :color="invalid ? '#ffb3a6' : '#efe6f5'" />
      </TresMesh>
      <!-- ink outline -->
      <TresMesh :position="[wall.pos[0], H / 2 + 0.03, wall.pos[2]]">
        <TresBoxGeometry :args="[wall.args[0] + 0.12, H + 0.13, wall.args[2] + 0.12]" />
        <TresMeshBasicMaterial color="#0d0b10" :side="BackSide" />
      </TresMesh>
    </template>
  </TresGroup>
</template>

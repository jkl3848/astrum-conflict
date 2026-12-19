<script setup lang="ts">
import { computed } from 'vue'
import { getCharacter } from '@astrum/game'
import { FACTION_COLOR } from '../lib/icons'
import { FACE, characterArtPath, useArt } from '../lib/art'

/** A character's real art: the whole figure, or a head-and-shoulders crop filling its box. */
const props = defineProps<{ id: string; face?: boolean }>()
const character = computed(() => getCharacter(props.id))
const url = useArt(() => characterArtPath(props.id))
const crop = computed(() => {
  const f = FACE[props.id] ?? { x: 0.5, y: 0.12, w: 0.5 }
  return {
    width: `${100 / f.w}%`,
    transform: `translate(${-f.x * 100}%, ${-f.y * 100}%)`,
  }
})
</script>

<template>
  <div class="relative h-full w-full overflow-hidden">
    <img
      v-if="url && face"
      :src="url"
      alt=""
      class="absolute left-1/2 top-1/2 max-w-none"
      :style="crop"
      draggable="false"
    />
    <img
      v-else-if="url"
      :src="url"
      alt=""
      class="h-full w-full object-contain object-bottom"
      draggable="false"
    />
    <!-- No finished art: the same lettered pawn the board uses, so units can still be told apart. -->
    <svg
      v-else-if="character"
      :viewBox="face ? '40 10 240 240' : '0 0 320 560'"
      :preserveAspectRatio="face ? 'xMidYMid slice' : 'xMidYMax meet'"
      class="h-full w-full"
      :class="face ? 'bg-[#fffdf8]' : ''"
      aria-hidden="true"
    >
      <g :fill="FACTION_COLOR[character.faction]" stroke="#0d0b10" stroke-width="10" stroke-linejoin="round">
        <path d="M160 190C250 260 240 420 300 560H20C80 420 70 260 160 190Z" />
        <circle cx="160" cy="130" r="110" />
      </g>
      <text
        x="160" y="136" text-anchor="middle" dominant-baseline="central" font-size="150"
        fill="#fff" stroke="#0d0b10" stroke-width="16" stroke-linejoin="round" paint-order="stroke"
        style="font-family: Bangers, Impact, sans-serif"
      >{{ character.name[0] }}</text>
    </svg>
  </div>
</template>

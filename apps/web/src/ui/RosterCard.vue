<script setup lang="ts">
import { computed } from 'vue'
import { getCharacter, type UnitState } from '@astrum/game'
import { useGameStore } from '../stores/game'
import CharacterArt from './CharacterArt.vue'
import GameIcon from './GameIcon.vue'
import StatusTokens from './StatusTokens.vue'

/** One unit in the side list: portrait, HP and Energy tracks, tokens. Click to select it. */
const props = defineProps<{ unit: UnitState }>()
const store = useGameStore()
const character = computed(() => getCharacter(props.unit.characterId))
const maxEnergy = computed(() => props.unit.maxEnergy + (props.unit.energyBonus ?? 0))
const selected = computed(() => props.unit.id === store.selectedUnitId)
const state = computed(() => {
  if (props.unit.downed) return 'Downed'
  if (props.unit.id === store.activatingUnitId) return 'Acting'
  return props.unit.activated ? 'Done' : ''
})
</script>

<template>
  <div
    class="roster relative cursor-pointer overflow-hidden rounded-md border-[3px] border-[var(--color-ink)] bg-[var(--color-board)] text-left"
    :class="[selected ? 'is-selected' : '', (unit.activated || unit.downed) && !selected ? 'is-spent' : '']"
    :style="{ '--side': `var(--color-${character?.faction === 'villains' ? 'villain-red' : 'hero-blue'})` }"
    @click="store.selectUnit(unit.id)"
  >
    <div class="flex">
      <div class="side relative w-14 shrink-0 self-stretch border-r-[3px] border-[var(--color-ink)]">
        <CharacterArt :id="unit.characterId" face class="!absolute inset-0" :class="unit.downed ? 'grayscale' : ''" />
      </div>
      <div class="min-w-0 flex-1 px-2 py-1">
        <div class="flex items-baseline justify-between gap-1">
          <button type="button" class="comic-title truncate text-left text-[15px]" :aria-pressed="selected">{{ character?.name }}</button>
          <span v-if="state" class="shrink-0 text-[10px] font-bold uppercase" :class="state === 'Acting' ? 'text-[var(--color-teal)]' : 'text-white/70'">{{ state }}</span>
        </div>
        <div class="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-[var(--color-hp)]">
          <GameIcon name="hp" class="text-xs" />
          <span class="track" aria-hidden="true"><i v-for="n in unit.maxHp" :key="n" :class="{ on: n <= unit.hp }" /></span>
          <span class="w-7 text-right tabular-nums">{{ unit.hp }}/{{ unit.maxHp }}</span>
        </div>
        <div class="flex items-center gap-1 text-[11px] font-bold text-[var(--color-energy)]">
          <GameIcon name="energy" class="text-xs" />
          <span class="track" aria-hidden="true"><i v-for="n in maxEnergy" :key="n" :class="{ on: n <= unit.energy }" /></span>
          <span class="w-7 text-right tabular-nums">{{ unit.energy }}/{{ maxEnergy }}</span>
        </div>
      </div>
    </div>
    <div class="border-t-2 border-[var(--color-ink)] bg-black/25 px-1.5 py-1">
      <StatusTokens :unit="unit" />
    </div>
  </div>
</template>

<style scoped>
.roster {
  box-shadow: 0 0 0 1.5px rgb(244 240 232 / 0.75);
}
.side {
  background: var(--dots), var(--side);
}
.is-selected {
  box-shadow: 0 0 0 4px var(--color-teal);
}
.is-spent {
  filter: saturate(0.45) brightness(0.72);
}
.track {
  display: flex;
  flex: 1;
  gap: 2px;
}
.track i {
  flex: 1;
  height: 7px;
  border: 1px solid var(--color-ink);
  background: rgb(0 0 0 / 0.45);
  transform: skewX(-14deg);
}
.track i.on {
  background: currentColor;
}
</style>

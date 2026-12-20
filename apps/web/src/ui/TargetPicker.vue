<script setup lang="ts">
import { computed } from 'vue'
import { getCharacter, formatRange } from '@astrum/game'
import { useGameStore } from '../stores/game'

// Shown while an attack/heal ability waits for a target: lists every standing unit with
// whether it can be targeted and, if not, why (range, Line of Sight, Stealth...).
const store = useGameStore()
const ability = computed(() => store.targetingAbility)
// Reuse picks the Downed unit to remove first, then who to heal.
const removing = computed(() => store.consumeOptions.length > 0)
const options = computed(() =>
  [...(removing.value ? store.consumeOptions : store.targetOptions)].sort((a, b) => Number(Boolean(a.reason)) - Number(Boolean(b.reason))),
)

function unitName(id: string) {
  const u = store.game?.units.find((x) => x.id === id)
  if (!u) return id
  return `${getCharacter(u.characterId)?.name ?? u.characterId} (${u.seat})${u.downed ? ' · Downed' : ''}`
}

function terrainLabel(id: string) {
  const t = store.game?.terrain?.find((x) => x.id === id)
  if (!t) return id
  return t.kind === 'ice-wall'
    ? `Ice Wall at ${t.x},${t.y} · ${t.breakable}/${t.maxBreakable} Breakable · Def 4`
    : `Terrain at ${t.x},${t.y}`
}
</script>

<template>
  <div v-if="ability" class="border-[3px] border-[var(--color-ink)] bg-[var(--color-board)] p-2 text-white">
    <div class="flex items-center justify-between gap-2">
      <p class="text-xs font-bold uppercase text-[var(--color-banner)]">
        {{ ability.name }} · range {{ formatRange(ability) }} ·
        {{ removing ? 'choose a Downed unit to remove' : ability.removeTerrain ? 'choose terrain to remove' : 'choose a target' }}
      </p>
      <button type="button" class="text-xs underline text-white/70" @click="store.cancelTargeting()">Cancel</button>
    </div>
    <p v-if="ability.createTerrain" class="mt-1 text-[11px] text-white/80">
      Click a blue square on the board. Any Ice Wall already on the field shatters.
    </p>
    <p v-else class="mt-1 text-[11px] text-white/80">Click a highlighted unit on the board or below.</p>
    <ul class="mt-2 space-y-1">
      <li v-for="o in options" :key="o.unitId">
        <button
          type="button"
          class="w-full rounded border border-black/60 px-2 py-1 text-left text-xs"
          :class="o.reason ? 'cursor-not-allowed bg-black/30 text-white/50' : 'bg-[var(--color-teal)] font-bold text-black'"
          :title="o.reason ?? 'Valid target'"
          @click="store.chooseTarget(o.unitId)"
        >
          {{ unitName(o.unitId) }}
          <span v-if="o.reason" class="block font-normal">{{ o.reason }}</span>
        </button>
      </li>
      <li v-for="o in store.terrainOptions" :key="o.unitId">
        <button
          type="button"
          class="w-full rounded border border-black/60 px-2 py-1 text-left text-xs"
          :class="o.reason ? 'cursor-not-allowed bg-black/30 text-white/50' : 'bg-[#9fd8f5] font-bold text-black'"
          :title="o.reason ?? 'Valid target'"
          @click="store.chooseTerrainTarget(o.unitId)"
        >
          {{ terrainLabel(o.unitId) }}
          <span v-if="o.reason" class="block font-normal">{{ o.reason }}</span>
        </button>
      </li>
    </ul>
    <p v-if="store.targetError" class="mt-2 text-xs text-[var(--color-alert)]">{{ store.targetError }}</p>
  </div>
</template>

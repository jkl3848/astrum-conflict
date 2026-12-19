<script setup lang="ts">
import { computed } from 'vue'
import { allStatuses, getCharacter, getUpgrade, type UnitState } from '@astrum/game'
import { useGameStore } from '../stores/game'

/** Asks a unit's player about an optional upgrade effect (Guardian, Quick Step, Charge...). */
const store = useGameStore()
const reaction = computed(() => store.reaction)
const unit = computed(() => store.reactingUnit)
const upgrade = computed(() => getUpgrade(reaction.value?.upgradeId ?? ''))
/** What the prompt asks about: the upgrade, or the status a passive can give. */
const effect = computed(() => upgrade.value?.name ?? (reaction.value?.kind === 'gain' ? statusName(reaction.value.status) : ''))
const statusName = (id: string) => allStatuses.find((s) => s.id === id)?.name ?? id
const roll = computed(() => store.game?.lastRoll ?? null)
const nameOf = (u?: UnitState | null) => (u ? (getCharacter(u.characterId)?.name ?? 'Unit') : '')
const ally = computed(() => {
  const r = reaction.value
  return r?.kind === 'guard' || r?.kind === 'raise' ? (store.game?.units.find((u) => u.id === r.targetId) ?? null) : null
})
const allyDamage = computed(() => roll.value?.targets?.find((t) => t.unitId === ally.value?.id)?.damage ?? 0)
const player = computed(() => (unit.value ? store.game?.players[unit.value.seat].name || `Player ${unit.value.seat}` : ''))
</script>

<template>
  <div
    v-if="reaction && unit"
    class="ink-panel absolute left-1/2 z-20 w-[min(24rem,calc(100%-1.5rem))] -translate-x-1/2 border-2 border-[var(--color-banner)] p-3 text-sm"
    :class="reaction.kind === 'move' ? 'top-3' : 'bottom-20'"
    data-testid="reaction-prompt"
    role="alertdialog"
    :aria-label="reaction.kind === 'gain' ? `Gain ${effect}?` : `Use ${effect}?`"
  >
    <template v-if="store.canReact">
      <p class="comic-title text-lg">{{ player }}: {{ reaction.kind === 'gain' ? `give ${nameOf(unit)} ${effect}?` : `use ${nameOf(unit)}'s ${effect}?` }}</p>
      <p class="mt-1 text-white/80">
        <template v-if="reaction.kind === 'reroll'">{{ roll?.abilityName }} hit. Pick 1 die for the attacker to reroll.</template>
        <template v-else-if="reaction.kind === 'guard'">
          {{ nameOf(ally) }} is about to take {{ allyDamage }} damage. {{ nameOf(unit) }} ({{ unit.hp }} HP) can take 1 to make it {{ allyDamage - 1 }}.
        </template>
        <template v-else-if="reaction.kind === 'raise'">{{ nameOf(ally) }} was Downed. Raise them to {{ reaction.hp }} HP?</template>
        <template v-else-if="reaction.kind === 'gain'">{{ nameOf(unit) }} can do this once per game, in a Recovery Phase.</template>
        <template v-else>Move up to {{ reaction.spaces }} for free: click a green square.</template>
      </p>
      <div class="mt-2 flex flex-wrap gap-2">
        <template v-if="reaction.kind === 'reroll'">
          <button
            v-for="(f, i) in roll?.faces ?? []"
            :key="i"
            type="button"
            class="comic-btn !py-1 !px-3 text-sm"
            :aria-label="`Reroll the ${f}`"
            @click="store.react(true, { index: i })"
          >{{ f }}</button>
        </template>
        <button v-else-if="reaction.kind !== 'move'" type="button" class="comic-btn !py-1 !px-3 text-sm" @click="store.react(true)">
          {{ reaction.kind === 'guard' ? 'Take 1 damage' : reaction.kind === 'gain' ? `Gain ${effect}` : `Raise ${nameOf(ally)}` }}
        </button>
        <button type="button" class="comic-btn secondary !py-1 !px-3 text-sm" @click="store.react(false)">
          {{ reaction.kind === 'move' ? 'Stay here' : reaction.kind === 'gain' ? 'Save it for later' : "Don't use it" }}
        </button>
      </div>
    </template>
    <p v-else>Waiting for {{ player }} to decide about {{ nameOf(unit) }}'s {{ effect }}.</p>
  </div>
</template>

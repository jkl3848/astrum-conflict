<script setup lang="ts">
import { computed } from 'vue'
import { getCharacter, shieldChoices, unitAbilities, type UnitState } from '@astrum/game'
import { useGameStore } from '../stores/game'

/** Asks the attacked player whether to spend a Shield before the dice are thrown (16-status-effects). */
const store = useGameStore()
const roll = computed(() => store.game?.lastRoll ?? null)
const waiting = computed(() => (store.game?.status === 'playing' ? shieldChoices(store.game) : []))
/** One question at a time, about a unit this device decides for. */
const mine = computed(() => waiting.value.find((u) => store.canChooseShield(u)) ?? null)
const nameOf = (u?: UnitState | null) => (u ? (getCharacter(u.characterId)?.name ?? 'Unit') : '')
const attacker = computed(() => store.game?.units.find((u) => u.id === roll.value?.unitId) ?? null)
const defense = computed(() => roll.value?.targets?.find((t) => t.unitId === mine.value?.id)?.defense ?? 0)
const critBlocks = computed(
  () => attacker.value && unitAbilities(attacker.value).find((a) => a.id === roll.value?.abilityId)?.critBlocksShield,
)
const playerOf = (u: UnitState) => store.game?.players[u.seat].name || `Player ${u.seat}`
</script>

<template>
  <div
    v-if="waiting.length"
    class="ink-panel absolute bottom-20 left-1/2 z-20 w-[min(24rem,calc(100%-1.5rem))] -translate-x-1/2 border-2 border-[var(--color-banner)] p-3 text-sm"
    data-testid="shield-prompt"
    role="alertdialog"
    aria-label="Spend Shield?"
  >
    <template v-if="mine">
      <p class="comic-title text-lg">{{ playerOf(mine) }}: spend {{ nameOf(mine) }}'s Shield?</p>
      <p class="mt-1 text-white/80">
        {{ nameOf(attacker) }} attacks with {{ roll?.abilityName }} ({{ roll?.formula }}). Spending it raises Defense
        from {{ defense }} to {{ defense + 1 }} for this attack.
        <template v-if="critBlocks">If a crit is rolled, the Shield has no effect and is not spent.</template>
      </p>
      <div class="mt-2 flex flex-wrap gap-2">
        <button type="button" class="comic-btn !py-1 !px-3 text-sm" @click="store.chooseShield(mine.id, true)">Spend Shield</button>
        <button type="button" class="comic-btn secondary !py-1 !px-3 text-sm" @click="store.chooseShield(mine.id, false)">Keep it</button>
      </div>
    </template>
    <p v-else>
      Waiting for {{ playerOf(waiting[0]) }} to decide whether {{ waiting.map(nameOf).join(' and ') }}
      {{ waiting.length > 1 ? 'spend their Shields' : 'spends its Shield' }}.
    </p>
  </div>
</template>

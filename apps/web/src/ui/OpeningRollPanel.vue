<script setup lang="ts">
import { computed } from 'vue'
import { isDefaultName, rollerName, seatsDecided, type SeatId } from '@astrum/game'
import { useGameStore } from '../stores/game'

/** Rules 02-game-setup: each player rolls a die, and the higher roll is Player A. */
const store = useGameStore()
const opening = computed(() => store.game?.opening ?? null)
const decided = computed(() => Boolean(store.game && seatsDecided(store.game)))
const seats = ['A', 'B'] as const

const nameOf = (seat: SeatId) => (store.game ? rollerName(store.game, seat) : '')
const result = computed(() => {
  const g = store.game
  if (!g) return ''
  const name = g.players.A.name
  if (!isDefaultName(name)) return `${name} rolled higher and is Player A.`
  if (g.playMode === 'online') return 'The higher roll is Player A.'
  return `The ${(g.hostSeat ?? 'A') === 'A' ? 'first' : 'second'} player to roll won and is Player A.`
})
</script>

<template>
  <div v-if="opening" class="ink-panel p-4" data-testid="opening-roll">
    <h2 class="comic-title text-xl">Roll for Player A</h2>
    <p class="mt-1 text-sm text-white/70">
      Each player rolls a die. The higher roll is Player A, who picks a side and places first.
    </p>
    <div class="mt-3 flex flex-wrap gap-6">
      <div v-for="seat in seats" :key="seat" class="flex items-center gap-3">
        <span
          class="flex h-14 w-14 items-center justify-center border-4 border-black text-2xl font-bold text-black"
          :class="decided && seat === 'A' ? 'bg-[var(--color-banner)]' : 'bg-[var(--color-paper)]'"
        >{{ opening.rolls[seat] ?? '–' }}</span>
        <div>
          <p class="text-sm font-bold">{{ decided ? store.game?.players[seat].name || `Player ${seat}` : nameOf(seat) }}</p>
          <button
            v-if="!decided && store.canEditSeat(seat)"
            type="button"
            class="comic-btn mt-1 !py-1 !px-3 text-sm"
            :disabled="opening.rolls[seat] !== null"
            @click="store.rollOpening(seat)"
          >{{ opening.rolls[seat] === null ? 'Roll' : 'Rolled' }}</button>
          <p v-else-if="!decided" class="text-xs text-white/60">
            {{ opening.rolls[seat] === null ? 'Waiting for their roll' : 'Rolled' }}
          </p>
        </div>
      </div>
    </div>
    <p class="mt-3 text-sm font-bold text-[var(--color-banner)]" role="status">
      <template v-if="decided">{{ result }}</template>
      <template v-else-if="opening.tie">You both rolled {{ opening.tie }}. Roll again.</template>
    </p>
  </div>
</template>

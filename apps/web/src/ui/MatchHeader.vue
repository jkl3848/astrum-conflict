<script setup lang="ts">
import { computed } from 'vue'
import { gameConstants, type SeatId } from '@astrum/game'
import { useGameStore } from '../stores/game'

/** Scoreboard across the top of a match: whose turn it is, both scores, and the round track. */
const store = useGameStore()
const g = computed(() => store.game!)
const online = computed(() => Boolean(store.online))

const turnText = computed(() => {
  if (g.value.status === 'setup') {
    const step = { objectives: 'Objectives', terrain: 'Terrain', deploy: 'Deploy', buildings: 'Buildings' } as Record<string, string>
    return `Setup: ${step[store.setupStep ?? 'buildings'] ?? 'Buildings'}`
  }
  if (g.value.status === 'finished') return 'Game over'
  if (online.value) return g.value.activeSeat === store.mySeat ? 'Your turn' : `${name(g.value.activeSeat)}'s turn`
  return `${name(g.value.activeSeat)}'s turn`
})
const name = (seat: SeatId) => g.value.players[seat].name || `Player ${seat}`
const active = (seat: SeatId) => g.value.status === 'playing' && g.value.activeSeat === seat
const side = (seat: SeatId) => (g.value.players[seat].faction === 'villains' ? 'var(--color-villain-red)' : 'var(--color-hero-blue)')
</script>

<template>
  <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
    <div class="flex items-stretch">
      <template v-for="(seat, i) in (['A', 'B'] as const)" :key="seat">
        <div v-if="i" class="vs comic-title z-10 -mx-2 grid place-items-center text-xl text-[var(--color-banner)]" aria-hidden="true">VS</div>
        <div
          class="score flex items-center gap-2 px-3 py-1"
          :class="[i ? 'right flex-row-reverse' : 'left', active(seat) ? 'is-active' : '']"
          :style="{ '--side': side(seat) }"
        >
          <span class="max-w-32 truncate text-sm font-bold text-white">
            {{ name(seat) }}<span v-if="online && seat === store.mySeat" class="font-normal"> (you)</span>
          </span>
          <span class="comic-title text-2xl text-white" :aria-label="`${g.scores[seat]} points`">{{ g.scores[seat] }}</span>
        </div>
      </template>
    </div>

    <p class="comic-title text-xl text-[var(--color-banner)] md:text-2xl" data-testid="turn-banner">{{ turnText }}</p>

    <div class="flex items-center gap-1.5" :aria-label="`Round ${g.round} of ${gameConstants.maxRounds}`" role="img">
      <span class="text-xs font-bold uppercase text-white/80">Round</span>
      <span
        v-for="n in gameConstants.maxRounds"
        :key="n"
        class="grid h-6 w-6 place-items-center rounded-sm border-2 border-[var(--color-ink)] text-xs font-bold"
        :class="n === g.round ? 'now' : n < g.round ? 'bg-[var(--color-plum)] text-white/80' : 'bg-white/10 text-white/60'"
      >{{ n }}</span>
    </div>
  </div>
</template>

<style scoped>
.score {
  border: 3px solid var(--color-ink);
  background: var(--dots), color-mix(in srgb, var(--side) 62%, #17121d);
  min-width: 7rem;
  justify-content: space-between;
}
.score.left { clip-path: polygon(0 0, 100% 0, calc(100% - 0.8rem) 100%, 0 100%); padding-right: 1.4rem; }
.score.right { clip-path: polygon(0.8rem 0, 100% 0, 100% 100%, 0 100%); padding-left: 1.4rem; }
.score.is-active { background: var(--dots), var(--side); box-shadow: inset 0 -4px 0 var(--color-banner); }
.now {
  background: var(--color-banner);
  color: var(--color-ink);
  box-shadow: 0 0 0 2px var(--color-paper);
}
</style>

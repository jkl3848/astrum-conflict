<script setup lang="ts">
import { computed } from 'vue'
import { allScenarios, gameConstants } from '@astrum/game'
import { useGameStore } from '../stores/game'

// Final result once the match is finished: winner (or draw), why it ended, and scores.
const store = useGameStore()
const g = computed(() => store.game)
const name = (seat: 'A' | 'B') => g.value?.players[seat].name || `Player ${seat}`
const objectivePoints = computed(
  () => allScenarios.find((s) => s.id === g.value?.scenarioId)?.objectivePoints ?? 0,
)
const headline = computed(() => {
  const w = g.value?.winner
  if (!w) return 'Game over'
  return w === 'draw' ? 'Draw!' : `${name(w)} wins!`
})
const loser = computed(() => name(g.value?.winner === 'A' ? 'B' : 'A'))
const reason = computed(() => {
  switch (g.value?.endReason) {
    case 'wipeout':
      return 'Every unit on a team is Downed.'
    case 'concede':
      return `${loser.value} conceded.`
    case 'abandoned':
      return `${loser.value} left the match.`
    default:
      return `${gameConstants.maxRounds} rounds played — highest score wins.`
  }
})
function breakdown(seat: 'A' | 'B') {
  const tokens = g.value?.objectiveTokens?.[seat] ?? 0
  const total = g.value?.scores[seat] ?? 0
  const objectives = tokens * objectivePoints.value
  return { total, tokens, objectives, eliminations: total - objectives }
}
</script>

<template>
  <div v-if="g?.status === 'finished'" class="ink-panel border-4 border-[var(--color-banner)] p-4">
    <h3 class="comic-title text-2xl text-[var(--color-banner)]">{{ headline }}</h3>
    <p class="mt-1 text-sm text-white/70">{{ reason }}</p>
    <table class="mt-3 w-full text-sm">
      <thead class="text-[10px] uppercase text-white/50">
        <tr><th class="text-left">Player</th><th>Eliminations</th><th>Objectives</th><th>Total</th></tr>
      </thead>
      <tbody>
        <tr v-for="seat in (['A', 'B'] as const)" :key="seat" :class="g.winner === seat ? 'font-bold' : ''">
          <td>{{ name(seat) }}</td>
          <td class="text-center">{{ breakdown(seat).eliminations }}</td>
          <td class="text-center">{{ breakdown(seat).objectives }} <span class="text-white/50">({{ breakdown(seat).tokens }})</span></td>
          <td class="text-center">{{ breakdown(seat).total }}</td>
        </tr>
      </tbody>
    </table>
    <router-link to="/" class="comic-btn secondary mt-3 inline-block !py-1 !px-3 text-sm">Back to home</router-link>
  </div>
</template>

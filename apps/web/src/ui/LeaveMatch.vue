<script setup lang="ts">
import { computed, ref } from 'vue'
import { useNow } from '@vueuse/core'
import { ABANDON_MS, otherSeat, type SeatId } from '@astrum/game'
import { useGameStore } from '../stores/game'

/** Ways out of a match that is not going to be finished: conceding, or claiming an abandoned win. */
const store = useGameStore()
const g = computed(() => store.game!)
const online = computed(() => Boolean(store.online))
const inMatch = computed(() => g.value.status === 'setup' || g.value.status === 'playing')
const name = (seat: SeatId) => g.value.players[seat].name || `Player ${seat}`

const confirming = ref(false)
/** Seats this device can concede for: yours online, either one in local hotseat. */
const seats = computed<SeatId[]>(() => (online.value ? (store.mySeat ? [store.mySeat] : []) : ['A', 'B']))
function concede(seat: SeatId) {
  confirming.value = false
  store.concede(seat)
}

/** Say nothing about a quiet opponent until they have been quiet this long. */
const NOTICE_MS = 3 * 60 * 1000
const now = useNow({ interval: 1000 })
const opponent = computed(() => (store.mySeat ? name(otherSeat(store.mySeat)) : 'Your opponent'))
const msLeft = computed(() => (store.winClaimAt === null ? null : store.winClaimAt - now.value.getTime()))
const quiet = computed(() => inMatch.value && msLeft.value !== null && msLeft.value <= ABANDON_MS - NOTICE_MS)
const canClaim = computed(() => quiet.value && msLeft.value! <= 0)
const minutesLeft = computed(() => Math.max(1, Math.ceil((msLeft.value ?? 0) / 60_000)))
</script>

<template>
  <button
    v-if="inMatch && !confirming"
    type="button"
    class="comic-btn secondary !py-1 !px-3 text-sm"
    @click="confirming = true"
  >Concede</button>
  <div
    v-else-if="inMatch"
    class="flex w-full flex-wrap items-center justify-end gap-3 text-sm text-white"
    role="group"
    aria-label="Concede the match"
  >
    <span>{{ online ? `Concede? ${opponent} wins the match.` : 'Who concedes? The other player wins.' }}</span>
    <button
      v-for="seat in seats"
      :key="seat"
      type="button"
      class="comic-btn villain !py-1 !px-3 text-sm"
      @click="concede(seat)"
    >{{ online ? 'Concede' : name(seat) }}</button>
    <button type="button" class="comic-btn secondary !py-1 !px-3 text-sm" @click="confirming = false">Keep playing</button>
  </div>
  <div
    v-if="quiet"
    class="flex w-full flex-wrap items-center gap-3 border-2 border-[var(--color-banner)] px-3 py-1 text-sm text-white"
    role="status"
    data-testid="quiet-opponent"
  >
    <template v-if="canClaim">
      <span>{{ opponent }} has not moved for {{ ABANDON_MS / 60_000 }} minutes.</span>
      <button type="button" class="comic-btn !py-1 !px-3 text-sm" @click="store.claimWin()">Claim the win</button>
      <span class="text-white/70">Or keep waiting.</span>
    </template>
    <span v-else>
      {{ opponent }} has not moved for a while. You can claim the win in {{ minutesLeft }} minute{{ minutesLeft === 1 ? '' : 's' }}.
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { getEpic } from '@astrum/game'
import { useGameStore } from '../stores/game'
import EpicCard from './cards/EpicCard.vue'
import EpicPlay from './EpicPlay.vue'

const props = defineProps<{
  seat: 'A' | 'B'
}>()

const store = useGameStore()
const zone = computed(() => store.game?.epics?.[props.seat])
const mine = computed(() => store.canSeeEpicHand(props.seat))
const name = computed(() => store.game?.players[props.seat].name || `Player ${props.seat}`)
const cards = computed(() => (zone.value?.hand ?? []).map((id) => getEpic(id)).filter((c): c is NonNullable<typeof c> => Boolean(c)))
const canPlay = computed(() => mine.value && store.canPlayEpicNow() && store.game?.activeSeat === props.seat)
</script>

<template>
  <section v-if="zone && mine" class="ink-panel p-3" :aria-label="`Epic cards for ${name}`">
    <div class="flex items-baseline justify-between gap-2">
      <h3 class="comic-title text-lg">Epics · {{ name }}</h3>
      <span class="text-[10px] uppercase tracking-wide text-white/55">
        Hand {{ zone.hand.length }} · Deck {{ zone.deck.length }}
      </span>
    </div>

    <div class="mt-2 space-y-2">
      <p v-if="!cards.length" class="text-xs text-white/55">No Epic Cards in hand. Draw when an ally is downed.</p>
      <article v-for="card in cards" :key="card.id" class="space-y-1">
        <EpicCard :epic="card" />
        <EpicPlay v-if="canPlay && store.epicDraft?.cardId === card.id" />
        <button
          v-else-if="canPlay"
          type="button"
          class="comic-btn !py-1 !px-3 text-xs"
          @click="store.playEpic(card.id)"
        >Play at start of turn</button>
      </article>
      <p v-if="canPlay && cards.length" class="text-[11px] text-white/55">
        Play before you activate a unit. The unit it is played on is ready again with full Energy.
      </p>
    </div>
  </section>
  <!-- Opponent's hand stays hidden: show a compact count instead of a full panel. -->
  <div
    v-else-if="zone"
    class="flex items-center justify-between gap-2 rounded border-2 border-black/60 bg-black/35 px-3 py-1.5 text-xs text-white/70"
  >
    <span class="font-bold uppercase tracking-wide">Epics · {{ name }}</span>
    <span class="flex items-center gap-1.5">
      <span class="flex" aria-hidden="true">
        <span
          v-for="n in Math.min(zone.hand.length, 5)"
          :key="n"
          class="-ml-1 h-4 w-3 rounded-[2px] border border-black bg-[var(--color-plum)] first:ml-0"
        />
      </span>
      {{ zone.hand.length }} {{ zone.hand.length === 1 ? 'card' : 'cards' }}
    </span>
  </div>
</template>

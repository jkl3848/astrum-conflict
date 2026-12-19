<script setup lang="ts">
import { computed } from 'vue'
import { getEpic } from '@astrum/game'
import { useGameStore } from '../stores/game'
import EpicCard from './cards/EpicCard.vue'
import EpicPlay from './EpicPlay.vue'
import { useArt } from '../lib/art'

const props = defineProps<{
  seat: 'A' | 'B'
}>()

const store = useGameStore()
const cardBack = useArt(() => 'logo/card_back.webp')
const zone = computed(() => store.game?.epics?.[props.seat])
const mine = computed(() => store.canSeeEpicHand(props.seat))
const name = computed(() => store.game?.players[props.seat].name || `Player ${props.seat}`)
const cards = computed(() => (zone.value?.hand ?? []).map((id) => getEpic(id)).filter((c): c is NonNullable<typeof c> => Boolean(c)))
const canPlay = computed(() => mine.value && store.canPlayEpicNow() && store.game?.activeSeat === props.seat)
</script>

<template>
  <section v-if="zone && mine" class="ink-panel shrink-0 p-3" :aria-label="`Epic cards for ${name}`">
    <div class="flex items-baseline justify-between gap-2">
      <h3 class="plate">Epics: {{ name }}</h3>
      <span class="text-[11px] uppercase text-white/75">
        Hand {{ zone.hand.length }} · Deck {{ zone.deck.length }}
      </span>
    </div>

    <div class="mt-3 space-y-3">
      <p v-if="!cards.length" class="text-xs text-white/75">No Epic Cards in hand. Draw when an ally is downed.</p>
      <article v-for="card in cards" :key="card.id" class="space-y-2">
        <EpicCard :epic="card" />
        <EpicPlay v-if="canPlay && store.epicDraft?.cardId === card.id" />
        <button
          v-else-if="canPlay"
          type="button"
          class="comic-btn !py-1 !px-3 text-xs"
          @click="store.playEpic(card.id)"
        >Play at start of turn</button>
      </article>
      <p v-if="canPlay && cards.length" class="text-[11px] text-white/75">
        Play before you activate a unit. The unit it is played on is ready again with full Energy.
      </p>
    </div>
  </section>
  <!-- Opponent's hand stays hidden: show a compact count instead of a full panel. -->
  <div v-else-if="zone" class="ink-panel flex shrink-0 items-center justify-between gap-2 px-3 py-2 text-sm">
    <span class="font-bold">{{ name }}'s Epics</span>
    <span class="flex items-center gap-2">
      <span class="flex pl-3" aria-hidden="true">
        <span
          v-for="n in Math.min(zone.hand.length, 5)"
          :key="n"
          class="-ml-3 h-11 w-8 rounded-sm border-2 border-[var(--color-ink)] bg-[var(--color-plum)] bg-cover shadow-[0_0_0_1px_var(--color-paper)]"
          :style="{ backgroundImage: cardBack ? `url(${cardBack})` : undefined, transform: `rotate(${(n - 1) * 5 - 5}deg)` }"
        />
      </span>
      {{ zone.hand.length }} {{ zone.hand.length === 1 ? 'card' : 'cards' }}
    </span>
  </div>
</template>

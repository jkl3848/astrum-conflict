<script setup lang="ts">
import { computed, ref } from 'vue'
import { useGameStore } from '../stores/game'

const store = useGameStore()
const open = ref(true)
const showAll = ref(false)
const RECENT = 8

/** Log is stored newest-first. */
const entries = computed(() => store.game?.log ?? [])
const visible = computed(() => (showAll.value ? entries.value : entries.value.slice(0, RECENT)))

function time(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
</script>

<template>
  <section class="ink-panel p-3">
    <button
      type="button"
      class="flex w-full items-center justify-between gap-2 text-left"
      :aria-expanded="open"
      aria-controls="game-log-list"
      @click="open = !open"
    >
      <h3 class="comic-title text-lg">Log</h3>
      <span class="text-[10px] uppercase tracking-wide text-white/55">
        {{ entries.length }} {{ entries.length === 1 ? 'entry' : 'entries' }} · {{ open ? 'Hide' : 'Show' }}
      </span>
    </button>
    <div v-show="open" id="game-log-list">
      <ol class="mt-2 max-h-56 space-y-1 overflow-y-auto pr-1 text-xs">
        <li
          v-for="(l, i) in visible"
          :key="`${l.id}-${i}`"
          class="flex gap-2 border-l-2 pl-2 leading-snug"
          :class="i === 0 ? 'border-[var(--color-teal)] text-white' : 'border-white/15 text-white/70'"
        >
          <time class="shrink-0 tabular-nums text-white/40" :datetime="new Date(l.at).toISOString()">{{ time(l.at) }}</time>
          <span>{{ l.text }}</span>
        </li>
      </ol>
      <button
        v-if="entries.length > RECENT"
        type="button"
        class="mt-2 text-[11px] text-white/55 underline hover:text-[var(--color-teal)]"
        @click="showAll = !showAll"
      >
        {{ showAll ? 'Show recent only' : `Show all ${entries.length}` }}
      </button>
    </div>
  </section>
</template>

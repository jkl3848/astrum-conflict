<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useGameStore, type DiceRollView } from '../stores/game'

/**
 * Short-lived announcements for dice results, downed units and turn changes. Derived purely from
 * store state (lastRoll, log, activeSeat) so it needs no hooks in the game store. Mirrored into an
 * aria-live region for screen readers.
 */
type Tone = 'roll' | 'down' | 'turn'
interface Toast {
  id: number
  tone: Tone
  title: string
  detail?: string
}

const store = useGameStore()
const toasts = ref<Toast[]>([])
const announcement = ref('')
const timers = new Set<ReturnType<typeof setTimeout>>()
let seq = 0

function push(tone: Tone, title: string, detail?: string) {
  const id = ++seq
  toasts.value = [...toasts.value.slice(-2), { id, tone, title, detail }]
  announcement.value = detail ? `${title}. ${detail}` : title
  const t = setTimeout(() => {
    toasts.value = toasts.value.filter((x) => x.id !== id)
    timers.delete(t)
  }, tone === 'roll' ? 3500 : 4500)
  timers.add(t)
}

function describeRoll(r: DiceRollView) {
  const faces = r.modified.length ? r.modified : r.faces
  const parts = [`Rolled ${faces.join(' · ')}`]
  if (r.kind === 'heal') parts.push(`${r.hits} healed`)
  else if (r.damage) parts.push(`${r.damage} damage`)
  else if (r.hits) parts.push(`${r.hits} ${r.hits === 1 ? 'hit' : 'hits'}`)
  if (r.crits.length) parts.push(`${r.crits.length} crit${r.crits.length === 1 ? '' : 's'}!`)
  return parts.join(' — ')
}

watch(
  () => store.game?.lastRoll,
  (roll, prev) => {
    // Online, every snapshot is a fresh object: compare contents, not identity.
    if (!roll || roll === prev || (prev && JSON.stringify(roll) === JSON.stringify(prev))) return
    if (roll.awaitingShield) return
    push('roll', `${roll.abilityName} ${roll.formula}`, describeRoll(roll))
  },
)

// The log is newest-first with increasing numeric ids; announce new "downed" entries.
// (Tracking the newest id rather than the length also works once the online log is capped.)
watch(
  () => store.game?.log[0]?.id ?? null,
  (id, prevId) => {
    const log = store.game?.log
    if (!log || !id || !prevId || Number(id) <= Number(prevId)) return
    const fresh = log.filter((e) => Number(e.id) > Number(prevId))
    for (const entry of fresh.reverse()) {
      const m = entry.text.match(/^(.+?) downed\.\s*(.*)$/)
      if (m) push('down', `${m[1]} is down!`, m[2] || undefined)
    }
  },
)

watch(
  () => (store.game?.status === 'playing' ? store.game.activeSeat : null),
  (seat, prev) => {
    if (!seat || !prev || seat === prev) return
    const name = store.game?.players[seat].name || `Player ${seat}`
    push('turn', `${name}'s turn`)
  },
)

onBeforeUnmount(() => {
  for (const t of timers) clearTimeout(t)
  timers.clear()
})
</script>

<template>
  <div class="pointer-events-none absolute inset-x-0 top-3 z-10 flex flex-col items-center gap-2 px-3">
    <TransitionGroup name="toast">
      <div
        v-for="t in toasts"
        :key="t.id"
        class="pop max-w-sm rounded-md border-[3px] border-black px-4 py-1.5 text-center"
        :class="{
          '[--pop:var(--color-paper)] text-black': t.tone === 'roll',
          '[--pop:var(--color-villain-red)] text-white': t.tone === 'down',
          '[--pop:var(--color-banner)] text-black': t.tone === 'turn',
        }"
      >
        <p class="comic-title text-xl text-white">{{ t.title }}</p>
        <p v-if="t.detail" class="text-xs font-semibold leading-snug">{{ t.detail }}</p>
      </div>
    </TransitionGroup>
    <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ announcement }}</p>
  </div>
</template>

<style scoped>
.pop {
  background: var(--dots), var(--pop);
  box-shadow: var(--die-cut), 5px 6px 0 2px rgb(0 0 0 / 0.55);
}
.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.toast-enter-from {
  opacity: 0;
  transform: translateY(-8px) scale(0.96);
}
.toast-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .toast-enter-active,
  .toast-leave-active {
    transition: none;
  }
}
</style>

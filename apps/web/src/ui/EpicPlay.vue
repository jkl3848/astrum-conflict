<script setup lang="ts">
import { computed } from 'vue'
import { getCharacter, getEpic, type StatusId } from '@astrum/game'
import { useGameStore } from '../stores/game'

// Choices for the Epic Card being played: which ally it refreshes (generic cards), plus
// whatever the card's text asks for. Units and squares can also be picked on the board.
const store = useGameStore()
const draft = computed(() => store.epicDraft)
const card = computed(() => (draft.value ? getEpic(draft.value.cardId) : null))
const options = computed(() => store.epicOptions)
const allies = computed(() =>
  card.value?.characterId
    ? []
    : (store.game?.units ?? []).filter((u) => u.seat === store.game?.activeSeat && !u.downed),
)
const unitOptions = computed(() =>
  [...(options.value?.unit?.options ?? [])].sort((a, b) => Number(Boolean(a.reason)) - Number(Boolean(b.reason))),
)
const healed = computed(() => Object.values(draft.value?.heals ?? {}).reduce((a, b) => a + b, 0))
const ready = computed(
  () => Boolean(options.value) && (!options.value?.unit?.required || Boolean(draft.value?.unitId)),
)

function unitName(id: string | null | undefined) {
  const u = store.game?.units.find((x) => x.id === id)
  return u ? (getCharacter(u.characterId)?.name ?? u.characterId) : 'none'
}
function unitNote(id: string) {
  const u = store.game?.units.find((x) => x.id === id)
  if (!u) return ''
  return u.downed ? 'Downed' : `${u.hp}/${u.maxHp} HP · ${u.energy} EN${u.activated ? ' · done' : ''}`
}
function toggleToken(unitId: string, status: StatusId) {
  const tokens = { ...draft.value!.tokens }
  if (tokens[unitId] === status) delete tokens[unitId]
  else tokens[unitId] = status
  store.updateEpicDraft({ tokens })
}
function stepHeal(unitId: string, delta: number) {
  store.updateEpicDraft({ heals: { ...draft.value!.heals, [unitId]: (draft.value!.heals[unitId] ?? 0) + delta } })
}
const pick = 'w-full rounded border border-black/60 px-2 py-1 text-left text-xs'
</script>

<template>
  <div v-if="draft && card" class="space-y-3 rounded border-2 border-[var(--color-banner)] bg-black/50 p-2" data-testid="epic-play">
    <div class="flex items-center justify-between gap-2">
      <p class="text-xs font-bold uppercase text-[var(--color-banner)]">Playing {{ card.name }}</p>
      <button type="button" class="text-xs underline text-white/70" @click="store.cancelEpic()">Cancel</button>
    </div>

    <fieldset v-if="allies.length" class="space-y-1">
      <legend class="text-[11px] text-white/70">Ally to refresh (ready again, full Energy)</legend>
      <button
        v-for="u in allies"
        :key="u.id"
        type="button"
        :class="[pick, draft.targetUnitId === u.id ? 'bg-[var(--color-teal)] font-bold text-black' : 'bg-black/40']"
        :aria-pressed="draft.targetUnitId === u.id"
        @click="store.updateEpicDraft({ targetUnitId: u.id })"
      >{{ unitName(u.id) }} <span class="opacity-75">· {{ unitNote(u.id) }}</span></button>
    </fieldset>

    <fieldset v-if="options?.unit" class="space-y-1">
      <legend class="text-[11px] text-white/70">{{ options.unit.prompt }}</legend>
      <p v-if="!options.unit.required" class="text-xs text-[var(--color-banner)]">
        No unit can be chosen right now. The rest of the card still applies.
      </p>
      <button
        v-for="o in unitOptions"
        :key="o.unitId"
        type="button"
        :disabled="Boolean(o.reason)"
        :class="[
          pick,
          o.reason ? 'cursor-not-allowed bg-black/30 text-white/50' : draft.unitId === o.unitId ? 'bg-[var(--color-teal)] font-bold text-black' : 'bg-black/40',
        ]"
        :aria-pressed="draft.unitId === o.unitId"
        @click="store.updateEpicDraft({ unitId: o.unitId })"
      >
        {{ unitName(o.unitId) }} <span class="opacity-75">· {{ unitNote(o.unitId) }}</span>
        <span v-if="o.reason" class="block font-normal">{{ o.reason }}</span>
      </button>
    </fieldset>

    <div v-if="options?.square" class="text-xs">
      <p class="text-[11px] text-white/70">{{ options.square.prompt }} (optional)</p>
      <p v-if="draft.square">
        Square {{ draft.square.x }},{{ draft.square.y }}
        <button type="button" class="ml-2 underline" @click="store.updateEpicDraft({ square: null })">Clear</button>
      </p>
      <p v-else-if="options.square.keys.length">Click a highlighted square on the board, or play without it.</p>
      <p v-else>No square is free in range.</p>
    </div>

    <div v-if="options?.tokens" class="space-y-1 text-xs">
      <p class="text-[11px] text-white/70">Tokens to remove (up to 1 per ally, optional)</p>
      <p v-if="!options.tokens.length">No ally has a status token.</p>
      <div v-for="t in options.tokens" :key="t.unitId" class="flex flex-wrap items-center gap-1">
        <span class="mr-1 font-bold">{{ unitName(t.unitId) }}</span>
        <button
          v-for="st in t.statuses"
          :key="st"
          type="button"
          class="rounded border border-black/60 px-2 py-0.5 uppercase"
          :class="draft.tokens[t.unitId] === st ? 'bg-[var(--color-teal)] font-bold text-black' : 'bg-black/40'"
          :aria-pressed="draft.tokens[t.unitId] === st"
          @click="toggleToken(t.unitId, st)"
        >{{ st }}</button>
      </div>
    </div>

    <div v-if="options?.heals" class="space-y-1 text-xs">
      <p class="text-[11px] text-white/70">Share out healing: {{ healed }} of {{ options.heals.total }} HP</p>
      <p v-if="!options.heals.units.length">No ally is wounded.</p>
      <div v-for="h in options.heals.units" :key="h.unitId" class="flex items-center gap-2">
        <span class="flex-1 font-bold">{{ unitName(h.unitId) }} <span class="font-normal opacity-75">· {{ unitNote(h.unitId) }}</span></span>
        <button
          type="button"
          class="comic-btn !px-2 !py-0"
          :aria-label="`Heal ${unitName(h.unitId)} less`"
          :disabled="!draft.heals[h.unitId]"
          @click="stepHeal(h.unitId, -1)"
        >−</button>
        <span class="w-4 text-center font-bold">{{ draft.heals[h.unitId] ?? 0 }}</span>
        <button
          type="button"
          class="comic-btn !px-2 !py-0"
          :aria-label="`Heal ${unitName(h.unitId)} more`"
          :disabled="healed >= options.heals.total || (draft.heals[h.unitId] ?? 0) >= h.missing"
          @click="stepHeal(h.unitId, 1)"
        >+</button>
      </div>
    </div>

    <button type="button" class="comic-btn !py-1 !px-3 text-xs" :disabled="!ready" @click="store.confirmEpic()">
      Play {{ card.name }}
    </button>
    <p v-if="store.epicError" class="text-xs text-[var(--color-villain-red)]">{{ store.epicError }}</p>
  </div>
</template>

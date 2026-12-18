<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { deriveUnitStats, getCharacter, getUpgrade, type Ability, type UnitState } from '@astrum/game'
import { useGameStore } from '../stores/game'
import { diceFormula } from '../board/layout'
import RulesText from './RulesText.vue'
import { closeKeywordTips } from '../lib/keywordTips'
import TargetPicker from './TargetPicker.vue'
import { abilityNeedsTarget, abilitySpentReason, effectiveDefense, formatRange, gameConstants, maxX, resolveX } from '@astrum/game'

const props = defineProps<{
  unit: UnitState
}>()

const store = useGameStore()
/** Defense including Siphon's +1 per nearby Corrupted unit. */
const defense = computed(() => (store.game ? effectiveDefense(store.game, props.unit) : props.unit.defense))
const character = computed(() => getCharacter(props.unit.characterId))
const upgrades = computed(() =>
  props.unit.upgradeIds.map((id) => getUpgrade(id)).filter((u): u is NonNullable<typeof u> => Boolean(u)),
)
const derived = computed(() =>
  character.value ? deriveUnitStats(character.value, upgrades.value) : null,
)
const myTurn = computed(() => store.canActWith(props.unit))
/** No One Escapes Me: the ability this unit may use for free as its last action. */
const finalShot = computed(() => derived.value?.abilities.find((a) => a.id === props.unit.finalShot) ?? null)
const canFinalShot = computed(() => {
  const act = store.game?.activation
  return act?.unitId === props.unit.id && Boolean(act.targeted?.length)
})
/** Tokens chosen to spend on X-cost abilities (Nova Burst), by ability id. Default: all. */
const xChoice = ref<Record<string, number>>({})
/** Tokens available to spend (Nova Burst) or discard for a boost (Blaze's Basic Attack). */
function xMax(ab: Ability): number {
  if (ab.boostFromStatus) return props.unit.statuses[ab.boostFromStatus] ?? 0
  return maxX(ab, props.unit)
}
function xStatus(ab: Ability) {
  return ab.xFromStatus ?? ab.boostFromStatus
}
function chosenX(ab: Ability): number {
  const max = xMax(ab)
  // Nova Burst defaults to all and needs at least 1; a boost defaults to 0.
  const min = ab.boostFromStatus ? 0 : max > 0 ? 1 : 0
  return Math.max(Math.min(xChoice.value[ab.id] ?? (ab.boostFromStatus ? 0 : max), max), min)
}
function stepX(ab: Ability, delta: number) {
  xChoice.value = { ...xChoice.value, [ab.id]: chosenX(ab) + delta }
}

// Don't leave a keyword tooltip floating over a different unit's card.
watch(() => props.unit.id, closeKeywordTips)

function formula(ab: Ability) {
  return diceFormula(ab.dice, ab.modifier ?? 0)
}

function rollLabel(printed: Ability) {
  const spent = abilitySpentReason(props.unit, printed)
  if (spent) return printed.exhaust ? 'Exhausted' : 'No uses left'
  // Nova Burst: X dice for X Energy, X = Heat.
  const ab = resolveX(printed, props.unit, chosenX(printed))
  if (printed.xFromStatus && ab.dice <= 0) return `Needs ${printed.xFromStatus} (X = ${printed.xFromStatus} spent)`
  if (printed.xFromStatus) {
    return `Spend ${ab.dice} ${printed.xFromStatus} · roll ${formula(ab)} vs all units in range · spend ${ab.energy} EN`
  }
  if (ab.area && ab.dice > 0) {
    return `Roll ${formula(ab)} vs all ${ab.area === 'enemies' ? 'enemies' : 'units'} in range · spend ${ab.energy} EN`
  }
  if (store.targetingAbilityId === ab.id) {
    return ab.createTerrain ? 'Choosing square… (click to cancel)' : 'Choosing target… (click to cancel)'
  }
  if (ab.createTerrain) return `Choose a square · spend ${ab.energy} EN`
  if (ab.removeTerrain) return `Choose terrain · spend ${ab.energy} EN`
  if (ab.raise) return `Choose a Downed ally · spend ${ab.energy} EN`
  if (ab.drain) return `Choose a bleeding enemy you damaged · spend ${ab.energy} EN`
  if (ab.consume && ab.dice <= 0) return `Choose a ${ab.consume.kind === 'downed' ? 'Downed' : 'Corrupted'} unit · spend ${ab.energy} EN`
  if (ab.dice <= 0) return `Use · spend ${ab.energy} EN`
  if (abilityNeedsTarget(ab)) {
    return store.targetingAbilityId === ab.id
      ? 'Choosing target… (click to cancel)'
      : ab.consume
        ? `Remove a Downed unit, then heal ${formula(ab)} · spend ${ab.energy} EN`
        : `Target & roll ${formula(ab)} · spend ${ab.energy} EN`
  }
  return `Roll ${formula(ab)} · spend ${ab.energy} EN`
}

function canAfford(printed: Ability) {
  const ab = resolveX(printed, props.unit, chosenX(printed))
  if (printed.xFromStatus && ab.dice <= 0) return false
  return myTurn.value && props.unit.energy >= ab.energy && !abilitySpentReason(props.unit, printed)
}

function usageNote(ab: Ability) {
  const parts: string[] = []
  if (ab.usage !== undefined) parts.push(`Usage ${props.unit.usesSpent?.[ab.id] ?? 0}/${ab.usage}`)
  if (ab.exhaust) parts.push('Exhaust')
  return parts.join(' · ')
}

function useAbility(ab: Ability) {
  store.useAbility(ab, xStatus(ab) ? chosenX(ab) : undefined)
}
</script>

<template>
  <section v-if="character" class="ink-panel flex shrink-0 flex-col overflow-hidden p-3 lg:max-h-[60vh]">
    <header class="border-b-2 border-black/40 pb-2">
      <div class="flex items-start justify-between gap-2">
        <div>
          <h2 class="comic-title text-2xl">{{ character.name }}</h2>
          <p class="text-xs uppercase tracking-wide text-white/60">
            {{ character.faction }} · {{ character.keywords.join(' · ') }}
          </p>
        </div>
        <div
          class="flex h-10 w-10 items-center justify-center rounded-sm border-2 border-black bg-[#c5ccd4] font-bold text-black"
          title="Defense"
        >
          {{ defense }}
        </div>
      </div>
      <div class="mt-3 grid grid-cols-2 gap-2 text-sm">
        <div class="rounded bg-black/30 px-2 py-1">
          <div class="text-[10px] uppercase text-[var(--color-hp)]">HP</div>
          <div class="flex items-center gap-2 font-bold">
            <button type="button" @click="store.adjustStat(unit.id, 'hp', -1)">−</button>
            {{ unit.hp }}/{{ unit.maxHp }}
            <button type="button" @click="store.adjustStat(unit.id, 'hp', 1)">+</button>
          </div>
        </div>
        <div class="rounded bg-black/30 px-2 py-1">
          <div class="text-[10px] uppercase text-[var(--color-energy)]">Energy</div>
          <div class="flex items-center gap-2 font-bold">
            <button type="button" @click="store.adjustStat(unit.id, 'energy', -1)">−</button>
            {{ unit.energy }}/{{ unit.maxEnergy + (unit.energyBonus ?? 0) }}
            <button type="button" @click="store.adjustStat(unit.id, 'energy', 1)">+</button>
          </div>
        </div>
      </div>
      <p class="mt-2 text-xs text-white/70">
        Free move {{ unit.freeMoveRemaining }} ·
        <span v-if="unit.id === store.activatingUnitId">Acting this turn</span>
        <span v-else-if="unit.activated">Activated</span>
        <span v-else>Ready</span>
        <span v-if="unit.downed" class="text-[var(--color-villain-red)]"> · DOWNED</span>
      </p>
    </header>

    <div class="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
      <p v-if="character.passive" class="text-sm leading-snug text-white/90">
        <span class="font-bold uppercase text-[var(--color-teal)]">Passive · </span>
        <RulesText :text="character.passive" />
      </p>

      <div>
        <h3 class="comic-title text-sm text-[var(--color-banner)]">Abilities</h3>
        <TargetPicker v-if="myTurn" class="mt-2" />
        <button
          v-if="myTurn && finalShot"
          type="button"
          class="mt-2 w-full border-2 border-black bg-[rgba(125,203,196,0.85)] px-2 py-1 text-left text-xs font-bold uppercase text-black disabled:opacity-60"
          :disabled="!canFinalShot"
          data-testid="final-shot"
          @click="store.startFinalShot()"
        >
          No One Escapes Me · free {{ finalShot.name }}
          <span class="block font-normal normal-case">
            {{ canFinalShot ? 'At a unit already targeted this turn. Ends the activation.' : 'Target a unit first, then take this shot to end the activation.' }}
          </span>
        </button>
        <template v-for="ab in (derived?.abilities ?? character.abilities)" :key="ab.id">
        <div
          v-if="ab.passive"
          class="mt-2 w-full border-2 border-black/60 bg-black/30 px-2 py-2 text-left text-xs"
        >
          <span class="font-bold uppercase">{{ ab.name }}</span>
          <span class="text-white/60"> · keyword reminder, not an action</span>
        </div>
        <button
          v-else
          type="button"
          class="mt-2 w-full border-2 border-black px-2 py-2 text-left text-black"
          :class="[
            canAfford(ab) ? 'bg-[rgba(232,184,74,0.92)]' : 'bg-[rgba(232,184,74,0.45)]',
            store.targetingAbilityId === ab.id ? 'ring-2 ring-[var(--color-teal)]' : '',
          ]"
          :disabled="store.game?.status !== 'playing' || unit.downed"
          @click="useAbility(ab)"
        >
          <div class="flex flex-wrap items-center justify-between gap-1 font-bold uppercase text-sm">
            <span>{{ ab.name }}</span>
            <span class="text-xs">
              {{ ab.kind }} · {{ formula(ab) }} · R{{ formatRange(ab) }}
            </span>
          </div>
          <p v-if="ab.text" class="mt-1 text-xs font-normal normal-case leading-snug">
            <RulesText :text="ab.text" />
          </p>
          <div class="mt-2 inline-flex items-center rounded border-2 border-black bg-black px-2 py-1 text-xs font-bold uppercase text-[var(--color-banner)]">
            {{ rollLabel(ab) }}
          </div>
          <span v-if="usageNote(ab)" class="ml-2 text-[10px] font-bold uppercase">{{ usageNote(ab) }}</span>
        </button>
        <div
          v-if="xStatus(ab) && !ab.passive && xMax(ab) > 0"
          class="mt-1 flex items-center gap-2 text-xs"
          data-testid="x-picker"
        >
          <span class="uppercase text-white/70">
            {{ xStatus(ab) }} to {{ ab.boostFromStatus ? 'discard (+1 each)' : 'spend' }}
          </span>
          <button
            type="button"
            class="comic-btn !px-2 !py-0"
            :disabled="chosenX(ab) <= (ab.boostFromStatus ? 0 : 1)"
            @click="stepX(ab, -1)"
          >−</button>
          <span class="w-5 text-center font-bold">{{ chosenX(ab) }}</span>
          <button type="button" class="comic-btn !px-2 !py-0" :disabled="chosenX(ab) >= xMax(ab)" @click="stepX(ab, 1)">+</button>
          <span class="text-white/50">of {{ xMax(ab) }}</span>
        </div>
        </template>
      </div>

      <button
        v-if="myTurn"
        type="button"
        class="w-full border-2 border-black bg-[rgba(125,203,196,0.85)] px-2 py-1 text-left text-xs font-bold uppercase text-black"
        :disabled="unit.energy < gameConstants.defendEnergyCost || Boolean(unit.statuses.shield)"
        title="Defensive Action: gain 1 Shield (max 1). Ends this unit's turn."
        @click="store.defend()"
      >
        Defend · spend {{ gameConstants.defendEnergyCost }} EN · +1 Shield, ends turn
      </button>

      <button
        v-for="o in (myTurn ? store.claimable : [])"
        :key="o.id"
        type="button"
        class="w-full border-2 border-black bg-[rgba(232,184,74,0.92)] px-2 py-1 text-left text-xs font-bold uppercase text-black"
        :disabled="unit.energy < gameConstants.objectiveActionCost"
        title="Objective Action: claim an objective token within Range 1. It moves with this unit and drops if it is Downed."
        @click="store.objectiveAction(o.id)"
      >
        Claim objective at {{ o.x }},{{ o.y }} · spend {{ gameConstants.objectiveActionCost }} EN
      </button>

      <div v-if="upgrades.length">
        <h3 class="comic-title text-sm text-[var(--color-teal)]">Upgrades</h3>
        <article v-for="up in upgrades" :key="up.id" class="mt-2 rounded border-2 border-black/50 bg-black/25 p-2">
          <div class="flex justify-between text-xs uppercase text-white/60">
            <span class="font-bold text-white">{{ up.name }}</span>
            <span>{{ up.slot }} · P-{{ up.points }}</span>
          </div>
          <p class="mt-1 text-xs leading-snug"><RulesText :text="up.text" /></p>
        </article>
      </div>
    </div>
  </section>
</template>

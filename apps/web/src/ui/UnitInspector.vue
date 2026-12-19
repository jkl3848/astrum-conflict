<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { deriveUnitStats, getCharacter, getUpgrade, type Ability, type UnitState } from '@astrum/game'
import { useGameStore } from '../stores/game'
import { diceFormula } from '../board/layout'
import RulesText from './RulesText.vue'
import { closeKeywordTips } from '../lib/keywordTips'
import TargetPicker from './TargetPicker.vue'
import CharacterArt from './CharacterArt.vue'
import GameIcon from './GameIcon.vue'
import StatRail from './cards/StatRail.vue'
import DefenseShield from './cards/DefenseShield.vue'
import AbilityStats from './cards/AbilityStats.vue'
import { abilityNeedsTarget, abilitySpentReason, effectiveDefense, gameConstants, maxX, resolveX, upgradeRules } from '@astrum/game'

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

/** Fire Boost: the status this unit can pay for movement with. */
const moveStatus = computed(() => upgradeRules(props.unit, 'moveWithStatus')[0] ?? null)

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
  <section v-if="character" class="game-card shrink-0" :class="character.faction">
    <div class="flex">
      <StatRail
        kind="hp" interactive :value="unit.hp" :max="unit.maxHp"
        @change="store.adjustStat(unit.id, 'hp', $event)"
      />
      <div class="art-field relative min-h-56 min-w-0 flex-1">
        <CharacterArt :id="character.id" class="!absolute inset-x-0 bottom-0 top-8 !h-auto" :class="unit.downed ? 'grayscale' : ''" />
        <h2 class="name-plate absolute left-0 top-0 max-w-[80%] text-2xl">{{ character.name }}</h2>
        <DefenseShield :value="defense" class="!absolute right-1.5 top-1.5" />
        <div class="absolute bottom-2 left-2 flex flex-col items-start gap-1 text-xs font-bold uppercase">
          <span v-if="unit.downed" class="stamp !bg-[var(--color-villain-red)] !text-white">Downed</span>
          <span v-else-if="unit.id === store.activatingUnitId" class="stamp !bg-[var(--color-teal)]">Acting</span>
          <span v-else-if="unit.activated" class="stamp">Done this round</span>
          <span v-else class="stamp">Ready</span>
          <span class="stamp">Free move {{ unit.freeMoveRemaining }}</span>
        </div>
      </div>
      <StatRail
        kind="energy" interactive :value="unit.energy" :max="unit.maxEnergy + (unit.energyBonus ?? 0)"
        @change="store.adjustStat(unit.id, 'energy', $event)"
      />
    </div>

    <div class="space-y-2 border-t-[3px] border-[var(--color-ink)] p-2">
      <TargetPicker v-if="myTurn" />
      <button
        v-if="myTurn && finalShot"
        type="button"
        class="action"
        :disabled="!canFinalShot"
        data-testid="final-shot"
        @click="store.startFinalShot()"
      >
        No One Escapes Me: free {{ finalShot.name }}
        <span class="block font-normal normal-case">
          {{ canFinalShot ? 'At a unit already targeted this turn. Ends the activation.' : 'Target a unit first, then take this shot to end the activation.' }}
        </span>
      </button>

      <template v-for="ab in (derived?.abilities ?? character.abilities)" :key="ab.id">
        <div v-if="ab.passive" class="card-box px-2 py-1 text-xs">
          <span class="font-bold uppercase">{{ ab.name }}</span> · keyword reminder, not an action
        </div>
        <button
          v-else
          type="button"
          class="ability card-box block w-full text-left"
          :class="[canAfford(ab) ? 'can' : '', store.targetingAbilityId === ab.id ? 'aiming' : '']"
          :disabled="store.game?.status !== 'playing' || unit.downed"
          @click="useAbility(ab)"
        >
          <span class="banner plate !block w-full border-b-[3px] border-[var(--color-ink)] [clip-path:none]">{{ ab.name }}</span>
          <span class="block px-2 py-1.5">
            <AbilityStats :ability="ab" />
            <span v-if="ab.text" class="card-text mt-1 block text-[13px]"><RulesText :text="ab.text" /></span>
            <span class="mt-1.5 flex flex-wrap items-center gap-2">
              <span class="go">{{ rollLabel(ab) }}</span>
              <span v-if="usageNote(ab)" class="text-[11px] font-bold uppercase">{{ usageNote(ab) }}</span>
            </span>
          </span>
        </button>
        <div
          v-if="xStatus(ab) && !ab.passive && xMax(ab) > 0"
          class="card-box flex items-center gap-2 px-2 py-1 text-xs"
          data-testid="x-picker"
        >
          <span class="font-bold uppercase">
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
          <span>of {{ xMax(ab) }}</span>
        </div>
      </template>

      <button
        v-if="myTurn"
        type="button"
        class="action"
        :disabled="unit.energy < gameConstants.defendEnergyCost || Boolean(unit.statuses.shield)"
        title="Defensive Action: gain 1 Shield (max 1). Ends this unit's turn."
        @click="store.defend()"
      >
        <GameIcon name="shield" class="text-lg" />
        Defend · {{ gameConstants.defendEnergyCost }} Energy · +1 Shield, ends turn
      </button>

      <label v-if="myTurn && moveStatus" class="card-box flex cursor-pointer items-center gap-2 px-2 py-1 text-xs font-bold uppercase">
        <input v-model="store.moveWithTokens" type="checkbox" data-testid="move-with-tokens" />
        {{ moveStatus.name }}: move with {{ moveStatus.effect.status }} before Energy ({{ unit.statuses[moveStatus.effect.status] ?? 0 }})
      </label>

      <button
        v-for="o in (myTurn ? store.claimable : [])"
        :key="o.id"
        type="button"
        class="action [--act:var(--color-banner)]"
        :disabled="unit.energy < gameConstants.objectiveActionCost"
        title="Objective Action: claim an objective token within Range 1. It moves with this unit and drops if it is Downed."
        @click="store.objectiveAction(o.id)"
      >
        <GameIcon name="check" class="text-lg" />
        Claim objective at {{ o.x }},{{ o.y }} · {{ gameConstants.objectiveActionCost }} Energy
      </button>

      <p v-if="character.passive" class="card-box card-text px-2 py-1.5 text-[13px]">
        <RulesText :text="character.passive" />
      </p>

      <article v-for="up in upgrades" :key="up.id" class="card-box">
        <div class="flex items-center justify-between gap-2 border-b-[3px] border-[var(--color-ink)] px-2 py-0.5 text-xs font-bold uppercase">
          <span class="text-sm">{{ up.name }}</span>
          <span class="inline-flex items-center gap-1">P-{{ up.points }} <GameIcon :name="up.slot" class="text-base" /></span>
        </div>
        <p class="card-text px-2 py-1 text-[13px]"><RulesText :text="up.text" /></p>
      </article>
    </div>
    <footer class="card-foot text-sm">
      <span>P: {{ character.points }}</span>
      <span>{{ (derived?.keywords ?? character.keywords).join(', ') }}</span>
    </footer>
  </section>
</template>

<style scoped>
.art-field {
  background: radial-gradient(circle, rgb(13 11 16 / 0.13) 1.3px, transparent 1.7px) 0 0 / 7px 7px, #fffdf8;
}
.stamp {
  padding: 0.05rem 0.4rem;
  border: 2px solid var(--color-ink);
  background: #fffdf8;
}
.ability {
  cursor: pointer;
  transition: transform 0.1s ease, box-shadow 0.1s ease;
}
.ability:disabled {
  cursor: default;
}
.ability:not(.can) .banner {
  --plate: #a9a6af;
}
.ability.can:hover {
  transform: translate(-1px, -2px);
  box-shadow: 3px 4px 0 var(--color-ink);
}
.ability.aiming {
  box-shadow: 0 0 0 4px var(--color-teal);
}
.go {
  padding: 0.15rem 0.5rem;
  background: var(--color-ink);
  color: var(--color-banner);
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
}
.ability:not(.can) .go {
  background: #57535e;
  color: #fff;
}
.action {
  display: block;
  width: 100%;
  padding: 0.3rem 0.5rem;
  text-align: left;
  font-size: 0.8rem;
  font-weight: 700;
  text-transform: uppercase;
  border: 3px solid var(--color-ink);
  background: var(--dots), var(--act, var(--color-teal));
  cursor: pointer;
}
.action:hover:not(:disabled) {
  filter: brightness(1.08);
}
.action:disabled {
  cursor: not-allowed;
  background: #b9b6bf;
  color: rgb(13 11 16 / 0.65);
}
</style>

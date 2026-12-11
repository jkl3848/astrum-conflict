<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { gameConstants, getCharacter } from '@astrum/game'
import { useGameStore } from '../stores/game'

const store = useGameStore()
const roll = computed(() => store.game?.lastRoll ?? null)
const modifier = computed(() => roll.value?.modifier ?? 0)
const pending = computed(() => Boolean(roll.value?.pending))
const target = computed(() => store.game?.units.find((u) => u.id === roll.value?.targetUnitId) ?? null)
const targetName = computed(() => (target.value ? getCharacter(target.value.characterId)?.name ?? '' : ''))
const roller = computed(() => store.game?.units.find((u) => u.id === roll.value?.unitId) ?? null)

/** Dice picked for a reroll (indices into roll.faces). */
const picked = ref<number[]>([])
watch(roll, () => (picked.value = []), { deep: true })
const rerollCost = computed(() => picked.value.length * gameConstants.rerollEnergyCost)
const canReroll = computed(
  () => pending.value && picked.value.length > 0 && (roller.value?.energy ?? 0) >= rerollCost.value,
)

function toggle(i: number) {
  if (!pending.value) return
  picked.value = picked.value.includes(i) ? picked.value.filter((x) => x !== i) : [...picked.value, i]
}

function reroll() {
  store.rerollDice(picked.value)
}
</script>

<template>
  <div class="ink-panel p-3">
    <h3 class="comic-title text-lg">Dice</h3>
    <div v-if="roll" class="mt-3">
      <p class="text-sm font-bold uppercase tracking-wide text-[var(--color-banner)]">
        {{ roll.abilityName }}
        <span class="text-white">{{ roll.formula }}</span>
        <span v-if="targetName" class="text-white/80"> → {{ targetName }}</span>
      </p>
      <p v-if="modifier || roll.defense !== undefined" class="mt-1 text-xs text-white/70">
        <span v-if="modifier">Each die {{ modifier > 0 ? '+' : '' }}{{ modifier }}</span>
        <span v-if="target && roll.kind !== 'heal'">
          {{ modifier ? ' · ' : '' }}beat Defense {{ roll.defense }}<template v-if="roll.armor"> · Armor {{ roll.armor }}</template>
        </span>
      </p>
      <div class="mt-3 flex flex-wrap gap-2">
        <button
          v-for="(f, i) in roll.faces"
          :key="i"
          type="button"
          class="relative flex h-14 w-14 flex-col items-center justify-center border-4 border-black bg-[var(--color-paper)] font-bold text-black"
          :class="[
            roll.crits.includes(i) ? 'bg-[var(--color-banner)]' : '',
            picked.includes(i) ? 'ring-4 ring-[var(--color-teal)]' : '',
            pending ? 'cursor-pointer' : 'cursor-default',
          ]"
          :title="pending ? 'Select to reroll' : undefined"
          @click="toggle(i)"
        >
          <span class="text-xl leading-none">{{ f }}</span>
          <span v-if="modifier" class="text-[10px] font-bold leading-none text-black/70">
            {{ modifier > 0 ? '+' : '' }}{{ modifier }} → {{ roll.modified[i] }}
          </span>
          <span
            v-if="roll.crits.includes(i)"
            class="absolute -right-2 -top-2 comic-title text-[10px] text-[var(--color-villain-red)]"
          >POW</span>
        </button>
      </div>
      <p v-if="target" class="mt-2 text-sm font-bold">
        <template v-if="roll.kind === 'heal'">Heals {{ roll.damage }}</template>
        <template v-else>{{ roll.hits }} hit{{ roll.hits === 1 ? '' : 's' }} → {{ roll.damage }} damage</template>
        <span class="font-normal text-white/60">{{ pending ? ' (not applied yet)' : ' (applied)' }}</span>
      </p>
      <p v-if="roll.energySpent || (roll.kind === 'heal' && !target)" class="mt-1 text-sm text-white/80">
        <span v-if="roll.kind === 'heal' && !target">Heal successes: {{ roll.hits }}</span>
        <span v-if="roll.energySpent">{{ roll.kind === 'heal' && !target ? ' · ' : '' }}−{{ roll.energySpent }} EN</span>
        <span v-if="roll.rerolls" class="text-white/60"> · {{ roll.rerolls }} rerolled</span>
      </p>
      <div v-if="pending" class="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          class="comic-btn secondary !py-1 !px-3 text-sm"
          :disabled="!canReroll"
          :title="`Reroll selected dice for ${gameConstants.rerollEnergyCost} EN each`"
          @click="reroll"
        >Reroll {{ picked.length || '' }} ({{ rerollCost }} EN)</button>
        <button type="button" class="comic-btn !py-1 !px-3 text-sm" @click="store.applyRoll()">
          Apply {{ roll.kind === 'heal' ? 'healing' : 'damage' }}
        </button>
      </div>
      <p v-if="pending" class="mt-1 text-[11px] text-white/50">
        Click dice to pick rerolls. Moving or ending the activation applies the result.
      </p>
    </div>
    <p v-else class="mt-2 text-xs text-white/50">Click an ability, then a target, to roll its dice.</p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { chooseCandidates, gameConstants, getCharacter, type StatusId } from '@astrum/game'
import { useGameStore } from '../stores/game'
import DieFace from './DieFace.vue'

const store = useGameStore()
const roll = computed(() => store.game?.lastRoll ?? null)
const modifier = computed(() => roll.value?.modifier ?? 0)
/** The dice are not thrown until the defender answers about a Shield (see ShieldPrompt). */
const awaiting = computed(() => Boolean(roll.value?.awaitingShield))
/** The attacker is done and a defender is deciding about an upgrade (see ReactionPrompt). */
const reacting = computed(() => Boolean(roll.value?.pending && store.reaction))
const pending = computed(() => Boolean(roll.value?.pending) && !awaiting.value && !reacting.value)
/** Dice can be changed until the attacker applies the roll. */
const open = computed(() => pending.value && !roll.value?.locked)
const target = computed(() => store.game?.units.find((u) => u.id === roll.value?.targetUnitId) ?? null)
const targetName = computed(() => (target.value ? getCharacter(target.value.characterId)?.name ?? '' : ''))
const roller = computed(() => store.game?.units.find((u) => u.id === roll.value?.unitId) ?? null)
const nameOf = (id: string) => {
  const u = store.game?.units.find((x) => x.id === id)
  if (u) return getCharacter(u.characterId)?.name ?? id
  return store.game?.terrain?.some((t) => t.id === id && t.kind === 'ice-wall') ? 'Ice Wall' : id
}
/** Multi-target rolls list each target's own result. */
const multi = computed(() => (roll.value?.targets?.length ?? 0) > 1)
/** Hit targets the attacker may give the `choose` status to (Timber!). */
const choices = computed(() => (store.game && pending.value ? chooseCandidates(store.game, roll.value) : []))
/** Divinity's heal: status tokens on the healed unit she may remove one of. */
const cleanseOptions = computed(() => {
  if (!pending.value || !roll.value?.cleanse) return []
  const t = store.game?.units.find((u) => u.id === roll.value?.targetUnitId)
  return t ? (Object.keys(t.statuses) as StatusId[]) : []
})

/** Dice picked for a reroll (indices into roll.faces). */
const picked = ref<number[]>([])
watch(roll, () => (picked.value = []), { deep: true })
const rerollCost = computed(() => picked.value.length * gameConstants.rerollEnergyCost)
const canReroll = computed(
  () => open.value && picked.value.length > 0 && (roller.value?.energy ?? 0) >= rerollCost.value,
)

function toggle(i: number) {
  if (!open.value) return
  picked.value = picked.value.includes(i) ? picked.value.filter((x) => x !== i) : [...picked.value, i]
}

const CHANGE = { boost: '+1 to a die', reroll: 'free reroll', six: 'turn a die to 6' } as const

function reroll() {
  store.rerollDice(picked.value)
}
</script>

<template>
  <div class="tray p-3">
    <h3 class="plate">Dice tray</h3>
    <div v-if="roll" class="mt-2">
      <p class="text-sm font-bold uppercase tracking-wide text-[var(--color-banner)]">
        {{ roll.abilityName }}
        <span class="text-white">{{ roll.formula }}</span>
        <span v-if="targetName" class="text-white/80"> → {{ targetName }}</span>
        <span v-else-if="multi" class="text-white/80"> → {{ roll.targets!.length }} targets</span>
      </p>
      <p v-if="modifier || roll.defense !== undefined" class="mt-1 text-xs text-white/70">
        <span v-if="modifier">Each die {{ modifier > 0 ? '+' : '' }}{{ modifier }}</span>
        <span v-if="target && roll.kind !== 'heal'">
          {{ modifier ? ' · ' : '' }}beat Defense {{ roll.defense }}<template v-if="roll.armor"> · Armor {{ roll.armor }}</template>
        </span>
      </p>
      <p v-if="awaiting" class="mt-2 text-sm font-bold text-[var(--color-banner)]">Waiting for a Shield decision before rolling.</p>
      <div class="mt-3 flex flex-wrap gap-x-4 gap-y-3">
        <button
          v-for="(f, i) in roll.faces"
          :key="`${i}-${f}-${roll.rerolls ?? 0}`"
          type="button"
          class="die-slot relative flex flex-col items-center gap-1"
          :class="[picked.includes(i) ? 'picked' : '', open ? 'cursor-pointer' : 'cursor-default']"
          :style="{ '--i': i }"
          :aria-pressed="open ? picked.includes(i) : undefined"
          :title="open ? 'Select to change' : undefined"
          @click="toggle(i)"
        >
          <DieFace :value="f" :gold="roll.crits.includes(i)" />
          <span class="text-xs font-bold tabular-nums">
            {{ f }}<template v-if="roll.modified[i] !== f"> {{ roll.modified[i] > f ? '+' : '−' }} {{ Math.abs(roll.modified[i] - f) }} = {{ roll.modified[i] }}</template>
          </span>
          <span
            v-if="roll.crits.includes(i)"
            class="comic-title absolute -right-3 -top-3 rotate-12 text-base text-[var(--color-banner)]"
          >Pow!</span>
        </button>
      </div>
      <ul v-if="multi && !awaiting" class="mt-2 space-y-0.5 text-sm" data-testid="roll-targets">
        <li v-for="t in roll.targets" :key="t.unitId">
          <span class="font-bold">{{ nameOf(t.unitId) }}</span>:
          {{ t.hits }} hit{{ t.hits === 1 ? '' : 's' }} vs Def {{ t.defense }}<template v-if="t.armor"> · Armor {{ t.armor }}</template>
          → <span class="font-bold">{{ t.damage }} damage</span>
        </li>
        <li class="text-white/60">{{ roll.pending ? 'Not applied yet' : 'Applied' }}</li>
      </ul>
      <p v-if="target && !multi && !awaiting" class="mt-2 text-sm font-bold">
        <template v-if="roll.kind === 'heal'">Heals {{ roll.damage }}</template>
        <template v-else>{{ roll.hits }} hit{{ roll.hits === 1 ? '' : 's' }} → {{ roll.damage }} damage</template>
        <span class="font-normal text-white/60">{{ roll.pending ? ' (not applied yet)' : ' (applied)' }}</span>
      </p>
      <p v-if="roll.energySpent || (roll.kind === 'heal' && !target)" class="mt-1 text-sm text-white/80">
        <span v-if="roll.kind === 'heal' && !target">Heal successes: {{ roll.hits }}</span>
        <span v-if="roll.energySpent">{{ roll.kind === 'heal' && !target ? ' · ' : '' }}−{{ roll.energySpent }} EN</span>
        <span v-if="roll.rerolls" class="text-white/60"> · {{ roll.rerolls }} rerolled</span>
      </p>
      <p v-if="reacting" class="mt-2 text-sm font-bold text-[var(--color-banner)]">Waiting for an upgrade decision before applying.</p>
      <div v-if="pending" class="mt-2 flex flex-wrap gap-2">
        <button
          v-if="open"
          type="button"
          class="comic-btn secondary !py-1 !px-3 text-sm"
          :disabled="!canReroll"
          :title="`Reroll selected dice for ${gameConstants.rerollEnergyCost} EN each`"
          @click="reroll"
        >Reroll {{ picked.length || '' }} ({{ rerollCost }} EN)</button>
        <button
          v-for="c in store.dieControls"
          :key="c.id"
          type="button"
          class="comic-btn secondary !py-1 !px-3 text-sm"
          :disabled="picked.length !== 1"
          title="Select exactly 1 die first"
          :data-testid="`die-${c.mode}`"
          @click="store.changeDie(c.mode, picked[0])"
        >{{ c.name }}: {{ CHANGE[c.mode] }}<template v-if="c.effect.energy"> ({{ c.effect.energy }} EN)</template></button>
        <button
          v-if="choices.length <= 1"
          type="button"
          class="comic-btn !py-1 !px-3 text-sm"
          @click="store.applyRoll()"
        >
          Apply {{ roll.kind === 'heal' ? 'healing' : 'damage' }}
        </button>
        <button
          v-for="id in choices.length > 1 ? choices : []"
          :key="id"
          type="button"
          class="comic-btn !py-1 !px-3 text-sm"
          @click="store.applyRoll(id)"
        >Apply · {{ roll.choose!.status }} → {{ nameOf(id) }}</button>
        <button
          v-for="st in cleanseOptions"
          :key="st"
          type="button"
          class="comic-btn !py-1 !px-3 text-sm"
          @click="store.applyRoll(null, st)"
        >Heal · remove 1 {{ st }}</button>
      </div>
      <p v-if="open" class="mt-2 text-[11px] text-white/75">
        Click dice to pick them. Moving or ending the activation applies the result.
      </p>
    </div>
    <p v-else class="mt-2 text-xs text-white/75">Click an ability, then a target, to roll its dice.</p>
  </div>
</template>

<style scoped>
/* A felt-lined tray with a wooden rim. */
.tray {
  flex-shrink: 0;
  border: 9px solid #5d3d33;
  border-color: #6e4a3d #523429 #472c23 #634236;
  border-radius: 10px;
  outline: 3px solid var(--color-ink);
  background: radial-gradient(circle, rgb(255 255 255 / 0.05) 1px, transparent 1.4px) 0 0 / 4px 4px, #4a2440;
  box-shadow: inset 3px 5px 12px rgb(0 0 0 / 0.65), 5px 7px 0 2px rgb(0 0 0 / 0.5);
}
.die-slot {
  animation: tumble 0.42s cubic-bezier(0.2, 0.9, 0.3, 1.2) backwards;
  animation-delay: calc(var(--i) * 45ms);
}
.picked :deep(.die) {
  outline: 4px solid var(--color-teal);
  transform: translateY(-4px);
}
@keyframes tumble {
  from { transform: translate(-50px, -26px) rotate(-200deg); opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .die-slot { animation: none; }
}
</style>

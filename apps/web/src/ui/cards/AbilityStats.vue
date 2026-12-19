<script setup lang="ts">
import { computed } from 'vue'
import { formatRange, type Ability } from '@astrum/game'
import GameIcon from '../GameIcon.vue'

/** The symbol row under an ability's banner: attack type and range, Energy cost, dice, modifier. */
const props = defineProps<{ ability: Ability }>()
const kinds = { melee: 'Melee', ranged: 'Ranged', heal: 'Heal', special: 'Special' } as const
const icon = computed(() => (props.ability.kind in kinds ? (props.ability.kind as keyof typeof kinds) : 'special'))
const range = computed(() => formatRange(props.ability))
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm font-bold">
    <span class="inline-flex items-center gap-1" :title="`${kinds[icon]} · Range ${range}`">
      <GameIcon :name="icon" class="text-lg" /><span class="sr-only">{{ kinds[icon] }}, range</span>{{ range }}
    </span>
    <span class="inline-flex items-center gap-1" :title="`Costs ${ability.energy} Energy`">
      <GameIcon name="energy" class="text-lg" /><span class="sr-only">Energy</span>{{ ability.energy }}
    </span>
    <span v-if="ability.dice" class="inline-flex items-center gap-1" :title="`Rolls ${ability.dice}d6`">
      <GameIcon name="die" class="text-lg" /><span class="sr-only">Dice</span>{{ ability.dice }}
    </span>
    <span v-if="ability.modifier" :title="`${ability.modifier > 0 ? '+' : ''}${ability.modifier} to each die`">
      {{ ability.modifier > 0 ? '+' : '−' }}{{ Math.abs(ability.modifier) }}
    </span>
  </div>
</template>

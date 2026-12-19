<script setup lang="ts">
import { computed } from 'vue'
import GameIcon from '../GameIcon.vue'

/**
 * The HP or Energy track down the edge of a character card. On a printed card the starting value is
 * picked out; during a match a clip marks the current value instead, and clicking a number moves it.
 */
const props = defineProps<{
  kind: 'hp' | 'energy'
  value: number
  max: number
  interactive?: boolean
}>()
const emit = defineEmits<{ change: [delta: number] }>()

const label = computed(() => (props.kind === 'hp' ? 'HP' : 'Energy'))
/** Printed tracks run to 9; upgrades can push a unit past that. */
const numbers = computed(() => {
  const top = props.interactive ? Math.max(props.max, props.value) : Math.max(9, props.max)
  const bottom = props.interactive ? 0 : 1
  return Array.from({ length: top - bottom + 1 }, (_, i) => top - i)
})
</script>

<template>
  <div
    class="rail flex w-9 shrink-0 flex-col items-center py-1"
    :class="kind === 'hp' ? 'rail-hp' : 'rail-energy'"
    :aria-label="`${label} ${value} of ${max}`"
    role="group"
  >
    <component
      :is="interactive ? 'button' : 'span'"
      v-for="n in numbers"
      :key="n"
      :type="interactive ? 'button' : undefined"
      class="num"
      :class="{ on: n === value, over: n > max, spent: interactive && n > value, live: interactive }"
      :title="interactive ? `Set ${label} to ${n}` : undefined"
      :aria-label="interactive ? `Set ${label} to ${n}` : undefined"
      @click="interactive && n !== value && emit('change', n - value)"
    >{{ n }}</component>
    <GameIcon :name="kind" class="mt-auto pt-0.5 text-2xl text-[var(--color-ink)]" />
  </div>
</template>

<style scoped>
.rail {
  border: 0 solid var(--color-ink);
}
.rail-hp {
  background: var(--dots), #7d4268;
  border-right-width: 3px;
}
.rail-energy {
  background: var(--dots), #8cc9c5;
  border-left-width: 3px;
}
.num {
  flex: 1 1 0;
  min-height: 1.35rem;
  display: grid;
  place-items: center;
  width: 100%;
  font-family: var(--font-display);
  font-size: 1.15rem;
  line-height: 1;
  color: #fff;
  -webkit-text-stroke: 0.2em var(--color-ink);
  paint-order: stroke fill;
}
.num.over,
.num.spent {
  opacity: 0.42;
}
/* Starting value on a printed card. */
.num.on {
  color: var(--color-banner);
}
/* The clip on the current value. */
.num.live.on {
  width: 2.35rem;
  opacity: 1;
  color: #fff;
  border: 3px solid var(--color-ink);
  border-radius: 4px;
  background: var(--color-banner);
  box-shadow: 0 0 0 1.5px var(--color-paper), 2px 3px 0 1px rgb(0 0 0 / 0.45);
  z-index: 1;
}
button.num {
  cursor: pointer;
}
button.num:hover {
  opacity: 1;
  color: var(--color-banner);
}
</style>

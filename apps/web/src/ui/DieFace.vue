<script setup lang="ts">
import { computed } from 'vue'

/** A six-sided die showing `value`, or blank before it is rolled. */
const props = defineProps<{ value: number | null; gold?: boolean }>()
/** Lit cells of a 3x3 grid for each face. */
const FACES: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
}
const pips = computed(() => (props.value ? FACES[props.value] ?? [] : []))
</script>

<template>
  <span class="die" :class="{ gold, blank: !value }" role="img" :aria-label="value ? `Die showing ${value}` : 'Die not rolled'">
    <i v-for="n in 9" :key="n" :class="{ pip: pips.includes(n - 1) }" />
    <b v-if="!value">?</b>
  </span>
</template>

<style scoped>
.die {
  position: relative;
  display: inline-grid;
  grid-template: repeat(3, 1fr) / repeat(3, 1fr);
  place-items: center;
  width: 3.25rem;
  height: 3.25rem;
  padding: 0.42rem;
  border: 3px solid var(--color-ink);
  border-radius: 0.7rem;
  background: linear-gradient(145deg, #fffefb 55%, #d9d2c4);
  box-shadow: 3px 4px 0 1px rgb(0 0 0 / 0.5);
}
.gold {
  background: linear-gradient(145deg, #ffdc6b 55%, #d99a1e);
}
.blank {
  opacity: 0.75;
}
.die b {
  position: absolute;
  font-family: var(--font-display);
  font-size: 1.7rem;
  font-weight: 400;
  color: rgb(13 11 16 / 0.35);
}
.pip {
  width: 0.58rem;
  height: 0.58rem;
  border-radius: 50%;
  background: var(--color-ink);
}
</style>

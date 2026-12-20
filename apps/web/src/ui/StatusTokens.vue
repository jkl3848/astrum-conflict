<script setup lang="ts">
import { statusCap, type StatusId, type UnitState } from '@astrum/game'
import { useGameStore } from '../stores/game'
import { STATUS_COLOR } from '../lib/icons'
import GameIcon from './GameIcon.vue'

/** A unit's status tokens. Punched-out slots are empty; click one to place or remove a token. */
defineProps<{ unit: UnitState }>()
const store = useGameStore()
const statusKeys = ['bleed', 'slow', 'stunned', 'shield', 'stealth', 'heat', 'exposed'] as const satisfies readonly StatusId[]
/** Bleed and Heat stack: click adds a token, the − button removes one. Others toggle. */
const stacks = (s: StatusId) => statusCap(s) > 1
</script>

<template>
  <div class="flex flex-wrap items-center gap-1">
    <span v-for="s in statusKeys" :key="s" class="relative inline-flex items-center">
      <button
        type="button"
        class="h-[1.35rem] w-[1.35rem] text-[0.85rem]"
        :class="unit.statuses[s] ? 'token' : 'slot'"
        :style="{ '--token': STATUS_COLOR[s] }"
        :title="stacks(s) ? `${s}: add 1` : `${s}: ${unit.statuses[s] ? 'remove' : 'add'}`"
        :aria-label="`${s}${unit.statuses[s] ? ` ${unit.statuses[s]}` : ', none'}`"
        :aria-pressed="stacks(s) ? undefined : Boolean(unit.statuses[s])"
        :data-testid="`status-${unit.id}-${s}`"
        @click.stop="stacks(s) ? store.adjustStatus(unit.id, s, 1) : store.toggleStatus(unit.id, s)"
      ><GameIcon :name="s" /></button>
      <template v-if="stacks(s) && unit.statuses[s]">
        <span class="px-1 text-xs font-bold">{{ unit.statuses[s] }}</span>
        <button
          type="button"
          class="grid h-4 w-4 place-items-center rounded-full border border-white/50 text-xs leading-none hover:bg-white/20"
          :title="`Remove 1 ${s}`"
          :aria-label="`Remove 1 ${s}`"
          @click.stop="store.adjustStatus(unit.id, s, -1)"
        >−</button>
      </template>
    </span>
  </div>
</template>

<style scoped>
.slot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 9999px;
  background: rgb(0 0 0 / 0.4);
  box-shadow: inset 1px 2px 2px rgb(0 0 0 / 0.7), 0 1px 0 rgb(255 255 255 / 0.14);
  color: rgb(255 255 255 / 0.5);
}
.slot:hover {
  color: var(--token);
}
</style>

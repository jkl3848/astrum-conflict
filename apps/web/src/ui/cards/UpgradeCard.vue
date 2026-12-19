<script setup lang="ts">
import { computed } from 'vue'
import { getCharacter, type Upgrade } from '@astrum/game'
import GameIcon from '../GameIcon.vue'
import RulesText from '../RulesText.vue'

const props = defineProps<{ upgrade: Upgrade; selected?: boolean }>()
/** Who may take it, as printed in the middle of the card's header strip. */
const limit = computed(() => {
  const r = props.upgrade.restrictions
  const names = (r?.characters ?? []).map((id) => getCharacter(id)?.name ?? id)
  return [...names, ...(r?.keywords ?? []), ...(r?.factions ?? [])].join(', ')
})
</script>

<template>
  <article
    class="game-card flex h-full flex-col p-1.5 text-left"
    :class="selected ? 'ring-4 ring-[var(--color-teal)]' : ''"
  >
    <div class="card-box flex flex-1 flex-col">
      <h3 class="comic-title px-2.5 py-1.5 text-lg text-white">{{ upgrade.name }}</h3>
      <div class="flex items-center justify-between gap-2 border-y-[3px] border-[var(--color-ink)] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide">
        <span>P-{{ upgrade.points }}</span>
        <span class="text-center">{{ limit }}</span>
        <span class="inline-flex items-center gap-1">{{ upgrade.slot }} <GameIcon :name="upgrade.slot" class="text-lg" /></span>
      </div>
      <p class="card-text flex-1 px-2.5 py-2 text-sm"><RulesText :text="upgrade.text" /></p>
    </div>
  </article>
</template>

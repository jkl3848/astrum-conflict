<script setup lang="ts">
import type { Character } from '@astrum/game'
import RulesText from '../RulesText.vue'
import CharacterArt from '../CharacterArt.vue'
import GameIcon from '../GameIcon.vue'
import AbilityStats from './AbilityStats.vue'
import DefenseShield from './DefenseShield.vue'
import StatRail from './StatRail.vue'

defineProps<{
  character: Character
  selected?: boolean
  /** Leave out the rules text. */
  compact?: boolean
}>()

const slotKinds = ['gear', 'trait', 'power'] as const
</script>

<template>
  <article
    class="game-card flex h-full flex-col text-left"
    :class="[character.faction, selected ? 'ring-4 ring-[var(--color-teal)]' : '']"
  >
    <div class="flex flex-1">
      <StatRail kind="hp" :value="character.hp" :max="character.hp" />
      <div class="flex min-w-0 flex-1 flex-col">
        <div class="art-panel relative h-48 shrink-0">
          <div class="art-field absolute inset-0"><CharacterArt :id="character.id" class="pt-7" /></div>
          <h3 class="name-plate absolute left-0 top-0 max-w-[80%] text-xl">{{ character.name }}</h3>
          <DefenseShield :value="character.defense" class="!absolute right-1.5 top-1.5" />
        </div>
        <div class="flex flex-1 flex-col gap-2 px-2 pb-2">
          <div v-for="ab in character.abilities" :key="ab.id" class="card-box">
            <div class="plate block w-full border-b-[3px] border-[var(--color-ink)] !text-base [clip-path:none]">{{ ab.name }}</div>
            <div class="px-2 py-1">
              <AbilityStats v-if="!ab.passive" :ability="ab" />
              <p v-if="ab.text && !compact" class="card-text mt-0.5 text-[13px]"><RulesText :text="ab.text" /></p>
            </div>
          </div>
          <p v-if="character.passive && !compact" class="card-box card-text flex-1 px-2 py-1.5 text-[13px]">
            <RulesText :text="character.passive" />
          </p>
        </div>
      </div>
      <StatRail kind="energy" :value="character.energy" :max="character.energy" />
    </div>
    <footer class="card-foot text-sm">
      <span class="text-lg">P: {{ character.points }}</span>
      <span class="min-w-0 flex-1">{{ character.keywords.join(', ') }}</span>
      <span class="flex items-center gap-0.5 text-[var(--color-ink)]" :title="slotKinds.map((k) => `${character.slots[k]} ${k}`).join(', ')">
        <template v-for="k in slotKinds" :key="k">
          <GameIcon v-for="n in character.slots[k]" :key="n" :name="k" class="text-xl" />
        </template>
      </span>
    </footer>
  </article>
</template>

<style scoped>
/* White art panel cut on the diagonal, as printed. */
.art-field {
  background: radial-gradient(circle, rgb(13 11 16 / 0.13) 1.3px, transparent 1.7px) 0 0 / 7px 7px, #fffdf8;
  clip-path: polygon(0 0, 100% 0, 100% 84%, 0 97%);
}
.art-panel::after {
  content: "";
  position: absolute;
  inset: 0;
  background: var(--color-ink);
  clip-path: polygon(0 97%, 100% 84%, 100% 86.5%, 0 99.5%);
}
</style>

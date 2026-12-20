<script setup lang="ts">
import { computed } from 'vue'
import { getCharacter, type EpicCard } from '@astrum/game'
import CharacterArt from '../CharacterArt.vue'
import RulesText from '../RulesText.vue'

const props = defineProps<{ epic: EpicCard; selected?: boolean }>()
const owner = computed(() => (props.epic.characterId ? getCharacter(props.epic.characterId) : null))
</script>

<template>
  <article
    class="game-card flex h-full flex-col p-1.5 text-left [--card:var(--color-plum)]"
    :class="selected ? 'ring-4 ring-[var(--color-banner)]' : ''"
  >
    <div class="card-box flex flex-1 flex-col">
      <div class="flex items-stretch border-b-[3px] border-[var(--color-ink)]">
        <div
          v-if="owner"
          class="h-14 w-14 shrink-0 border-r-[3px] border-[var(--color-ink)]"
          :style="{ background: `var(--dots), var(--color-${owner.faction === 'heroes' ? 'hero-blue' : 'villain-red'})` }"
        ><CharacterArt :id="owner.id" face /></div>
        <div class="min-w-0 flex-1 self-center px-2 py-1.5">
          <h3 class="comic-title text-lg text-white">{{ epic.name }}</h3>
          <p class="text-[11px] font-bold uppercase tracking-wider">{{ owner?.name ?? 'Any unit' }}</p>
        </div>
      </div>
      <p class="card-text flex-1 px-2.5 py-2 text-sm"><RulesText :text="epic.text" /></p>
    </div>
  </article>
</template>

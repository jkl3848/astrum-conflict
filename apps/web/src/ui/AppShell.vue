<script setup lang="ts">
import { computed, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { contentVersion } from '@astrum/game'
import { useAuthStore } from '../stores/auth'
import GameLogo from './GameLogo.vue'

const auth = useAuthStore()
const route = useRoute()
const isPlay = computed(() => route.name === 'play')
// Only pages with online features need Firebase; elsewhere skip loading the SDK entirely.
const needsAuth = computed(() => route.name === 'play' || route.name === 'join')
watch(needsAuth, (need) => {
  if (need) void auth.init()
}, { immediate: true })

const primaryLinks = [
  { to: '/play', label: 'Create Game' },
  { to: '/join', label: 'Join' },
  { to: '/build', label: 'Build Team' },
  { to: '/rules', label: 'Rules' },
] as const
</script>

<template>
  <div class="flex min-h-dvh flex-col" :class="isPlay ? 'lg:h-dvh lg:overflow-hidden' : 'min-h-screen'">
    <header class="sticky top-0 z-40 border-b-[3px] border-[var(--color-paper)] bg-[var(--color-space)]">
      <div class="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 md:gap-4" :class="isPlay ? 'py-1' : 'py-2'">
        <GameLogo :max-height-class="isPlay ? 'max-h-9' : 'max-h-10 md:max-h-12'" priority="eager" />
        <nav class="flex flex-wrap items-center justify-end gap-x-1 gap-y-1 text-xs sm:text-sm md:gap-x-3">
          <RouterLink
            v-for="item in primaryLinks"
            :key="item.to"
            class="comic-title px-2 py-1 text-base hover:text-[var(--color-banner)] sm:text-lg"
            active-class="text-[var(--color-banner)]"
            :to="item.to"
          >
            {{ item.label }}
          </RouterLink>
          <RouterLink
            to="/changelog"
            class="rounded-sm border-2 border-[var(--color-paper)] px-1.5 py-0.5 text-xs font-bold hover:bg-[var(--color-paper)] hover:text-black"
            title="What's new"
          >
            v{{ contentVersion.version }}
          </RouterLink>
        </nav>
      </div>
    </header>
    <main class="flex min-h-0 flex-1 flex-col">
      <slot />
    </main>
    <footer v-if="!isPlay" class="border-t border-[var(--color-plum)] px-4 py-4 text-center text-xs text-white/70">
      Astrum Conflict · A comic-book minis skirmish
    </footer>
  </div>
</template>
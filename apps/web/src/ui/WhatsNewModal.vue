<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { contentVersion } from '@astrum/game'
import { changelog } from '../content/rules'
import MarkdownIt from 'markdown-it'

const md = new MarkdownIt()
const open = ref(false)
const okBtn = ref<HTMLButtonElement | null>(null)
const KEY = 'astrum-last-seen-version'

const latest = changelog[0]

onMounted(() => {
  const seen = localStorage.getItem(KEY)
  if (seen !== contentVersion.version && latest) {
    open.value = true
    nextTick(() => okBtn.value?.focus())
  }
})

function dismiss() {
  localStorage.setItem(KEY, contentVersion.version)
  open.value = false
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && latest"
      class="fixed inset-0 z-[60] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="whats-new-title"
      @keydown.esc="dismiss"
    >
      <button class="absolute inset-0 bg-black/70" type="button" aria-label="Close" tabindex="-1" @click="dismiss" />
      <div class="ink-panel relative z-10 w-full max-w-lg p-5">
        <div class="comic-title absolute -right-3 -top-4 rotate-6 border-[3px] border-black bg-[var(--color-villain-red)] px-3 py-1 text-lg shadow-[var(--die-cut)]">
          NEW ISSUE!
        </div>
        <h2 id="whats-new-title" class="comic-title text-3xl text-[var(--color-teal)]">What's New</h2>
        <p class="mt-1 text-sm text-white/70">
          <template v-if="latest.version">v{{ latest.version }}</template>
          <template v-if="latest.version && latest.date"> · </template>
          <time v-if="latest.date" :datetime="latest.date">{{ latest.date }}</time>
        </p>
        <p v-if="latest.headline" class="mt-3 comic-title text-xl">{{ latest.headline }}</p>
        <div class="md-body mt-3 text-sm leading-relaxed" v-html="md.render(latest.body)" />
        <button ref="okBtn" type="button" class="comic-btn mt-5 w-full" @click="dismiss">Got it</button>
      </div>
    </div>
  </Teleport>
</template>

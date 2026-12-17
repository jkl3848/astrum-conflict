<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useFloating, offset, flip, shift, autoUpdate } from '@floating-ui/vue'
import { glossary } from '../content/rules'
import { useRulesDrawer } from '../stores/rulesDrawer'
import { activeKeywordTip, nextKeywordTipId } from '../lib/keywordTips'

const props = defineProps<{ term: string }>()
const id = nextKeywordTipId()
const reference = ref<HTMLElement | null>(null)
const floating = ref<HTMLElement | null>(null)
const drawer = useRulesDrawer()

const open = computed(() => activeKeywordTip.value === id)
let closeTimer: ReturnType<typeof setTimeout> | null = null
let openedAt = 0

const entry = computed(() => {
  const t = props.term.toLowerCase()
  return glossary.find((g) => {
    const names = [g.term, ...(g.aliases ?? [])].map((x) => x.toLowerCase())
    return names.some((n) => t === n || t.startsWith(n.replace(/:$/, '')))
  })
})

const { floatingStyles } = useFloating(reference, floating, {
  whileElementsMounted: autoUpdate,
  middleware: [offset(8), flip(), shift({ padding: 8 })],
  placement: 'top',
})

function cancelClose() {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = null
}

function show() {
  if (!entry.value) return
  cancelClose()
  if (activeKeywordTip.value !== id) openedAt = Date.now()
  activeKeywordTip.value = id
}

function hide() {
  cancelClose()
  if (activeKeywordTip.value === id) activeKeywordTip.value = null
}

/** Small delay so the pointer can cross the gap into the bubble (to reach "Full rule"). */
function hideSoon() {
  cancelClose()
  closeTimer = setTimeout(hide, 120)
}

function toggle() {
  // A click also fires focus/mouseenter first; don't let it immediately close what they opened.
  if (open.value && Date.now() - openedAt > 300) hide()
  else show()
}

function onFocusOut(e: FocusEvent) {
  const next = e.relatedTarget as Node | null
  if (next && (reference.value?.contains(next) || floating.value?.contains(next))) return
  hide()
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (open.value) e.stopPropagation()
    hide()
    reference.value?.focus()
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    toggle()
  }
}

function openFull() {
  if (entry.value?.section) drawer.open(entry.value.section)
  hide()
}

// While open, dismiss on scroll (the anchor may have moved), Escape anywhere, or a click elsewhere.
function onScroll(e: Event) {
  if (floating.value && e.target instanceof Node && floating.value.contains(e.target)) return
  hide()
}
function onDocKey(e: KeyboardEvent) {
  if (e.key === 'Escape') hide()
}
function onDocPointer(e: PointerEvent) {
  const t = e.target as Node | null
  if (t && (reference.value?.contains(t) || floating.value?.contains(t))) return
  hide()
}

function listen(on: boolean) {
  if (on) {
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('keydown', onDocKey)
    window.addEventListener('pointerdown', onDocPointer, true)
  } else {
    window.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('keydown', onDocKey)
    window.removeEventListener('pointerdown', onDocPointer, true)
  }
}

watch(open, (now) => listen(now))
watch(() => props.term, hide)

onBeforeUnmount(() => {
  listen(false)
  hide()
})
</script>

<template>
  <span
    ref="reference"
    class="keyword-chip"
    role="button"
    tabindex="0"
    :aria-expanded="entry ? open : undefined"
    :aria-describedby="open && entry ? id : undefined"
    @mouseenter="show"
    @mouseleave="hideSoon"
    @focus="show"
    @focusout="onFocusOut"
    @click.stop="toggle"
    @keydown="onKeydown"
  >
    <slot>{{ term }}</slot>
  </span>
  <Teleport to="body">
    <div
      v-if="open && entry"
      :id="id"
      ref="floating"
      role="tooltip"
      class="speech-bubble"
      :style="floatingStyles"
      @mouseenter="cancelClose"
      @mouseleave="hideSoon"
      @focusout="onFocusOut"
      @keydown.esc="hide(); reference?.focus()"
    >
      <div class="font-bold uppercase tracking-wide">{{ entry.term }}</div>
      <p class="mt-1 leading-snug">{{ entry.short }}</p>
      <button
        v-if="entry.section"
        type="button"
        class="mt-2 text-xs font-semibold text-[var(--color-magenta)] underline"
        @click="openFull"
      >
        Full rule
      </button>
    </div>
  </Teleport>
</template>

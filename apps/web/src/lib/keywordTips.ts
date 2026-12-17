import { ref } from 'vue'

/** Id of the keyword tooltip currently open; only one is shown at a time. */
export const activeKeywordTip = ref<string | null>(null)

let seq = 0
export function nextKeywordTipId() {
  seq += 1
  return `kw-tip-${seq}`
}

/** Close any open keyword tooltip (e.g. when the selected unit changes). */
export function closeKeywordTips() {
  activeKeywordTip.value = null
}

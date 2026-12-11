<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { firebaseConfigured } from '../firebase'

const code = ref('')
const error = ref('')
const router = useRouter()
const CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/

// /play/:code calls the joinGame callable (or rejoins an existing seat) and shows
// server errors such as a full or unknown room.
function join() {
  const c = code.value.trim().toUpperCase()
  if (!CODE_RE.test(c)) {
    error.value = 'Room codes are 6 letters/numbers (no 0, 1, I or O).'
    return
  }
  error.value = ''
  router.push(`/play/${c}`)
}
</script>

<template>
  <div class="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-4">
    <h1 class="comic-title text-4xl">Join Game</h1>
    <p class="mt-2 text-white/70">Enter the room code from your friend.</p>
    <p v-if="!firebaseConfigured" class="mt-2 text-sm text-[var(--color-villain-red)]">
      Online play is not configured on this site, so rooms can't be joined. Local play still works.
    </p>
    <input
      v-model="code"
      class="mt-6 w-full rounded border-4 border-black bg-black/50 px-4 py-3 text-center text-2xl tracking-[0.3em] uppercase"
      maxlength="6"
      placeholder="ABC123"
      :disabled="!firebaseConfigured"
      @keyup.enter="join"
    />
    <p v-if="error" class="mt-2 text-sm text-[var(--color-villain-red)]" role="alert">{{ error }}</p>
    <button type="button" class="comic-btn mt-4 w-full" :disabled="!firebaseConfigured" @click="join">Jump In</button>
  </div>
</template>

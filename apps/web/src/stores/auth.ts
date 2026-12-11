import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { User } from 'firebase/auth'

const firebaseConfigured = Boolean(
  import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_PROJECT_ID,
)

/**
 * Tracks the Firebase user without forcing a sign-in. Firebase is imported lazily so pages that
 * don't need it never load the SDK; anonymous sign-in happens in `ensureSignedIn()` when an
 * online feature (e.g. creating an online room) needs it.
 */
export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null)
  const ready = ref(false)
  const offline = ref(!firebaseConfigured)
  let started: Promise<void> | null = null

  function init(): Promise<void> {
    if (!firebaseConfigured) {
      ready.value = true
      offline.value = true
      return Promise.resolve()
    }
    started ??= (async () => {
      try {
        const [{ getFirebaseAuth }, { onAuthStateChanged }] = await Promise.all([
          import('../firebase'),
          import('firebase/auth'),
        ])
        const auth = await getFirebaseAuth()
        await auth.authStateReady()
        user.value = auth.currentUser
        onAuthStateChanged(auth, (next) => {
          user.value = next
        })
      } catch (err) {
        console.warn('[auth] Firebase unavailable, continuing offline.', err)
        offline.value = true
      } finally {
        ready.value = true
      }
    })()
    return started
  }

  return { user, ready, offline, init }
})

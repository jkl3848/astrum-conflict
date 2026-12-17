/**
 * Firebase accessors.
 *
 * Only `firebase/app` and `firebase/functions` are imported statically (the game store needs a
 * synchronous Functions handle). Auth, Firestore, Storage and App Check are loaded on demand so
 * pages that never talk to Firebase (home, rules, builder, offline play) don't download them.
 */
import { initializeApp, type FirebaseApp } from 'firebase/app'
import { getFunctions, connectFunctionsEmulator, type Functions } from 'firebase/functions'
import type { Auth, User } from 'firebase/auth'
import type { Firestore } from 'firebase/firestore'
import type { FirebaseStorage } from 'firebase/storage'
import type { AppCheck } from 'firebase/app-check'

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
}

export const firebaseConfigured = Boolean(config.apiKey && config.projectId)
const useEmulators = import.meta.env.VITE_USE_EMULATORS === 'true'

let app: FirebaseApp | null = null
let functions: Functions | null = null
let authP: Promise<Auth> | null = null
let dbP: Promise<Firestore> | null = null
let storageP: Promise<FirebaseStorage> | null = null
let appCheckP: Promise<AppCheck | null> | null = null

export function getFirebaseApp(): FirebaseApp {
  if (!firebaseConfigured) {
    throw new Error('Firebase is not configured. Copy .env.example to apps/web/.env.local')
  }
  if (!app) app = initializeApp(config)
  return app
}

/** App Check must be initialised before other services issue requests. Safe to call repeatedly. */
export function initAppCheck(): Promise<AppCheck | null> {
  const siteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY
  if (!siteKey || !firebaseConfigured) return Promise.resolve(null)
  appCheckP ??= import('firebase/app-check').then(({ initializeAppCheck, ReCaptchaEnterpriseProvider }) =>
    initializeAppCheck(getFirebaseApp(), {
      provider: new ReCaptchaEnterpriseProvider(siteKey),
      isTokenAutoRefreshEnabled: true,
    }),
  )
  return appCheckP
}

export function getFirebaseAuth(): Promise<Auth> {
  authP ??= Promise.all([initAppCheck(), import('firebase/auth')]).then(([, mod]) => {
    const auth = mod.getAuth(getFirebaseApp())
    if (useEmulators) mod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
    return auth
  })
  return authP
}

export function getDb(): Promise<Firestore> {
  dbP ??= Promise.all([initAppCheck(), import('firebase/firestore')]).then(([, mod]) => {
    const db = mod.getFirestore(getFirebaseApp())
    if (useEmulators) mod.connectFirestoreEmulator(db, '127.0.0.1', 8080)
    return db
  })
  return dbP
}

export function getFirebaseStorage(): Promise<FirebaseStorage> {
  storageP ??= Promise.all([initAppCheck(), import('firebase/storage')]).then(([, mod]) => {
    const storage = mod.getStorage(getFirebaseApp())
    if (useEmulators) mod.connectStorageEmulator(storage, '127.0.0.1', 9199)
    return storage
  })
  return storageP
}

export function getFirebaseFunctions(): Functions {
  if (!functions) {
    functions = getFunctions(getFirebaseApp())
    if (useEmulators) connectFunctionsEmulator(functions, '127.0.0.1', 5001)
  }
  return functions
}

/** Signs in anonymously if needed. Only call when an online feature actually needs a user. */
export async function ensureSignedIn(): Promise<User | null> {
  if (!firebaseConfigured) return null
  const auth = await getFirebaseAuth()
  await auth.authStateReady()
  if (auth.currentUser) return auth.currentUser
  const { signInAnonymously } = await import('firebase/auth')
  const cred = await signInAnonymously(auth)
  return cred.user
}

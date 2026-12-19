import { ref, watchEffect, type Ref } from 'vue'

const firebaseConfigured = Boolean(
  import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_PROJECT_ID,
)

const urlCache = new Map<string, Promise<string | null>>()

/** Dev only: `.asset-cache` served by the local-art plugin in vite.config.ts. Never in a build. */
async function localArtUrl(path: string): Promise<string | null> {
  if (!import.meta.env.DEV) return null
  const url = `/__art/${path}`
  const res = await fetch(url, { method: 'HEAD' }).catch(() => null)
  return res?.ok ? url : null
}

/** Private Storage art. Storage rules require a signed-in user, so this signs in anonymously. */
async function storageArtUrl(path: string): Promise<string | null> {
  if (!firebaseConfigured) return null
  const [{ getFirebaseStorage, ensureSignedIn }, { getBlob, ref: storageRef }] = await Promise.all([
    import('../firebase'),
    import('firebase/storage'),
  ])
  await ensureSignedIn()
  const blob = await getBlob(storageRef(await getFirebaseStorage(), `art/${path}`))
  return URL.createObjectURL(blob)
}

/**
 * URL for a piece of private game art, or null when it isn't available. Results (including misses)
 * are cached per path so a missing object is requested once per session; callers must look fine
 * without the art.
 */
export function loadArtUrl(path: string): Promise<string | null> {
  let pending = urlCache.get(path)
  if (!pending) {
    pending = (async () => {
      try {
        return (await localArtUrl(path)) ?? (await storageArtUrl(path))
      } catch {
        return null
      }
    })()
    urlCache.set(path, pending)
  }
  return pending
}

/** Null until a character has finished, drawn art; they get the lettered stand-in instead. */
export const characterArtPath = (id: string) => (id in FACE ? `characters/${id}.webp` : null)

/** Reactive art URL: null until loaded, and when the art is missing. */
export function useArt(path: () => string | null | undefined): Ref<string | null> {
  const url = ref<string | null>(null)
  watchEffect((onCleanup) => {
    const p = path()
    let stale = false
    onCleanup(() => (stale = true))
    url.value = null
    if (p) void loadArtUrl(p).then((u) => { if (!stale) url.value = u })
  })
  return url
}

/**
 * The characters with finished art, and where the face is in it (fractions of width/height from the
 * top left) plus how much of the width a head-and-shoulders crop should show.
 */
export const FACE: Record<string, { x: number; y: number; w: number }> = {
  blaze: { x: 0.41, y: 0.15, w: 0.46 },
  eagle: { x: 0.62, y: 0.46, w: 0.34 },
  'mountain-jack': { x: 0.49, y: 0.1, w: 0.44 },
  wolffe: { x: 0.63, y: 0.14, w: 0.33 },
}

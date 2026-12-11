const firebaseConfigured = Boolean(
  import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_PROJECT_ID,
)

const urlCache = new Map<string, Promise<string | null>>()

/**
 * Load private Storage art via getBlob (respects auth + App Check).
 * Firebase is imported on first use. Results (including misses) are cached per path so a missing
 * object is requested once per session, and callers should keep a bundled fallback.
 */
export function loadArtUrl(storagePath: string): Promise<string | null> {
  if (!firebaseConfigured) return Promise.resolve(null)
  const fullPath = storagePath.startsWith('art/') ? storagePath : `art/${storagePath}`
  let pending = urlCache.get(fullPath)
  if (!pending) {
    pending = (async () => {
      try {
        const [{ getFirebaseStorage }, { getBlob, ref }] = await Promise.all([
          import('../firebase'),
          import('firebase/storage'),
        ])
        const blob = await getBlob(ref(await getFirebaseStorage(), fullPath))
        return URL.createObjectURL(blob)
      } catch {
        return null
      }
    })()
    urlCache.set(fullPath, pending)
  }
  return pending
}

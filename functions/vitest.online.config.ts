import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// End-to-end tests against the Auth/Firestore/Functions emulators started by
// `npm run test:online` (firebase emulators:exec) at the repo root.
export default defineConfig({
  resolve: {
    alias: { '@astrum/game': fileURLToPath(new URL('../packages/game/src/index.ts', import.meta.url)) },
  },
  test: {
    include: ['test/online/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 60000,
    hookTimeout: 60000,
  },
})

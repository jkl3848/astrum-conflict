import { defineConfig } from 'vitest/config'

// Security-rules tests talk to the Firestore/Storage emulators started by
// `npm run test:rules` (firebase emulators:exec) at the repo root.
export default defineConfig({
  test: {
    include: ['test/rules/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
  },
})

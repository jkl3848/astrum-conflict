import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    // Test against the game package source so unit tests don't need a prior build.
    alias: { '@astrum/game': fileURLToPath(new URL('../packages/game/src/index.ts', import.meta.url)) },
  },
  test: {
    include: ['test/unit/**/*.test.ts'],
  },
})

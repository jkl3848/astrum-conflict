// Bundles the functions (and the workspace-only @astrum/game package) into a
// single CommonJS file. @astrum/game is not published to npm and its dist uses
// JSON imports Node cannot load directly, so it must be inlined; firebase-admin
// and firebase-functions stay external and are installed by Cloud Build.
import { rmSync } from 'node:fs'
import { build } from 'esbuild'

rmSync('lib', { recursive: true, force: true })

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: true,
  external: ['firebase-admin', 'firebase-admin/*', 'firebase-functions', 'firebase-functions/*'],
  logLevel: 'warning',
})

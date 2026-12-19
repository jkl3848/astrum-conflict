import { createReadStream, existsSync, statSync } from 'node:fs'
import { join, normalize, sep } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { templateCompilerOptions } from '@tresjs/core'
import { fileURLToPath, URL } from 'node:url'

/**
 * Serves the gitignored art cache (`npm run upload-assets`) at /__art/ on the dev server, so local
 * play has the real art without Firebase. `apply: 'serve'` keeps it out of production builds.
 */
function localArt(): Plugin {
  const root = fileURLToPath(new URL('../../.asset-cache', import.meta.url))
  return {
    name: 'astrum-local-art',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__art', (req, res) => {
        const file = normalize(join(root, decodeURIComponent((req.url ?? '').split('?')[0])))
        if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404
          res.end()
          return
        }
        res.setHeader('Content-Type', file.endsWith('.webp') ? 'image/webp' : 'application/octet-stream')
        res.setHeader('Cache-Control', 'no-cache')
        if (req.method === 'HEAD') res.end()
        else createReadStream(file).pipe(res)
      })
    },
  }
}

export default defineConfig({
  plugins: [vue(templateCompilerOptions), tailwindcss(), localArt()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@astrum/game': fileURLToPath(new URL('../../packages/game/src/index.ts', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    fs: {
      allow: [fileURLToPath(new URL('../..', import.meta.url))],
    },
  },
  build: {
    // three.js alone is ~690 kB minified (TresJS registers the whole THREE namespace), and it is
    // only loaded on the play page; warn if anything grows beyond that.
    chunkSizeWarningLimit: 750,
    rollupOptions: {
      output: {
        // Keep the 3D stack out of the PlayPage chunk so it caches independently of app code.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (/node_modules[\\/]three[\\/]/.test(id)) return 'three'
          if (/node_modules[\\/](@tresjs|camera-controls|three-stdlib|troika-[^\\/]+|postprocessing)[\\/]/.test(id)) return 'tres'
          if (/node_modules[\\/](vue|@vue|vue-router|pinia)[\\/]/.test(id)) return 'vue'
          return undefined
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['@astrum/game'],
  },
})


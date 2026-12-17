import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [vue(), tailwindcss()],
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


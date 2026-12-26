import { defineConfig } from 'electron-vite'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    build: {
      rollupOptions: { output: { chunkFileNames: '[name]-[hash].js' }, input: { index: 'src/main/index.ts', film: 'src/cli/film.ts' } }
    }
  },
  preload: {
    build: {
      rollupOptions: { input: {
        index: resolve('src/preload/index.ts'),
        film: resolve('src/cli/preload.ts')
      } }
    }
  },
  renderer: { plugins: [react()] }
})

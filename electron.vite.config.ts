import { cpSync } from 'node:fs'
import { examples } from './src/main/projects'
import { defineConfig } from 'electron-vite'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [{
      name: 'video-examples',
      writeBundle({ dir }) {
        for (const id of examples) cpSync(resolve('samples', id), resolve(dir!, 'samples', id), { recursive: true })
      }
    }],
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

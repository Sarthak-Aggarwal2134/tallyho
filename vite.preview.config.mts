// Plain Vite build of the renderer for the browser preview (npm run build:preview -> out/preview/preview.html).
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { windowAlias } from './vite.alias.mts'

export default defineConfig({
  root: resolve(import.meta.dirname, 'src/renderer'),
  base: './',
  plugins: [react()],
  resolve: { alias: windowAlias },
  build: {
    outDir: resolve(import.meta.dirname, 'out/preview'),
    emptyOutDir: true,
    rollupOptions: { input: resolve(import.meta.dirname, 'src/renderer/preview.html') }
  },
  worker: { format: 'es' }
})

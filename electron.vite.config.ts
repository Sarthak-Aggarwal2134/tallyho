import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import grammarList from './src/main/codeIndex/grammars.json'
import { windowAlias } from './vite.alias.mts'

const shared = resolve(__dirname, 'src/shared')

/** The fonts are given on with the app, and their licence has to go with them. */
const fontLicences = {
  name: 'font-licences',
  generateBundle(this: { emitFile(file: { type: 'asset'; fileName: string; source: Buffer }): string }): void {
    const from = resolve(__dirname, 'src/renderer/src/assets/fonts')
    for (const name of readdirSync(from).filter((f) => f.endsWith('.txt'))) this.emitFile({ type: 'asset', fileName: `assets/${name}`, source: readFileSync(join(from, name)) })
  }
}

/** The grammars of the code index: those that it uses, out of a package with many more, each with its licence (THIRD_PARTY_NOTICES.md). */
const grammars = {
  name: 'grammars',
  generateBundle(this: { emitFile(file: { type: 'asset'; fileName: string; source: Buffer }): string }): void {
    for (const { name, folder } of grammarList) this.emitFile({ type: 'asset', fileName: `grammars/tree-sitter-${name}.wasm`, source: readFileSync(resolve(__dirname, folder, `tree-sitter-${name}.wasm`)) })
    const own = resolve(__dirname, 'resources/grammars')
    for (const name of readdirSync(own).filter((f) => f.endsWith('.txt'))) this.emitFile({ type: 'asset', fileName: `grammars/${name}`, source: readFileSync(join(own, name)) })
  }
}

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
    plugins: [grammars],
    build: {
      // Dependencies are externalized by default (build.externalizeDeps);
      // node-pty is native and must never be bundled.
      rollupOptions: {
        external: ['node-pty'],
        // The second is a process of its own, started by its path.
        input: { index: resolve(__dirname, 'src/main/index.ts'), codeIndex: resolve(__dirname, 'src/main/codeIndex/process.ts') }
      }
    }
  },
  preload: {
    resolve: { alias: { '@shared': shared } }
  },
  renderer: {
    resolve: { alias: windowAlias },
    plugins: [react(), fontLicences]
  }
})

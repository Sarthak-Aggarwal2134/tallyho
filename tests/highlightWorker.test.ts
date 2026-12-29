// The worker that colours a language is built as in the app: nothing in it may need a page, or no line has a colour and nobody hears why.
import { join } from 'node:path'
import { build, type Rollup } from 'vite'
import { expect, it } from 'vitest'
import { windowAlias } from '../vite.alias.mts'

it('has everything it needs without a page', async () => {
  const built = (await build({
    configFile: false,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: { alias: windowAlias },
    build: { write: false, minify: false, lib: { entry: join(import.meta.dirname, '../src/renderer/src/dashboard/changes/highlight.worker.ts'), formats: ['es'], fileName: 'worker' } }
  })) as Rollup.RollupOutput[]
  const { code } = built[0]!.output[0]
  const answers: unknown[] = []
  const scope = { onmessage: null as ((e: unknown) => void) | null, postMessage: (m: unknown) => answers.push(m) }
  // As in a worker: `self` is there, and neither a window nor a document.
  new Function('self', 'window', 'document', code.replace(/^export .*$/gm, ''))(scope, undefined, undefined)
  scope.onmessage!({ data: { id: 7, language: 'typescript', hunks: [{ content: '', oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, changes: [{ type: 'insert', isInsert: true, lineNumber: 1, content: 'const a = 1' }] }] } })
  expect(answers).toEqual([{ id: 7, tokens: expect.anything() as unknown }])
  expect(JSON.stringify(answers)).toContain('keyword')
})

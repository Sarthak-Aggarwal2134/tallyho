// The lines of the change in the example, as git would give them. All of it is made up, and none of it is read from a disk.
import type { DiffHunk, DiffList, ReadBody } from '@shared/diff'
import type { StorySource } from './story/source'
import { EXAMPLE_BOARD } from './exampleBoard'
import { exampleStep } from './exampleSteps'

const hunk = (oldStart: number, newStart: number, text: string): DiffHunk => {
  const lines = text.split('\n')
  return { oldStart, newStart, oldLines: lines.filter((l) => l[0] !== '+').length, newLines: lines.filter((l) => l[0] !== '-').length, head: '', lines }
}
const added = (text: string): DiffHunk[] => [hunk(0, 1, text.split('\n').map((l) => `+${l}`).join('\n'))]

const HUNKS: Record<string, DiffHunk[]> = {
  'src/jobs/export.ts': [
    hunk(1, 1, ` import { listChunks, openExport } from '../lib/files'
 import { log } from '../lib/log'
+import { retry } from '../lib/retry'
 import { uploadChunk } from '../lib/storage'
 
 export interface ExportRun {`),
    hunk(35, 36, `   const names = partNames(chunks.length)
   let sent = 0
   for (const [i, chunk] of chunks.entries()) {
+    const name = \`\${targetOf(run)}/\${names[i]}\`
     try {
-      await uploadChunk(\`\${targetOf(run)}/\${names[i]}\`, chunk)
+      await retry(() => uploadChunk(name, chunk), {
+        onRetry: (error, wait) => log.warn('upload tried again', { name, wait, error })
+      })
       sent++
     } catch (error) {
-      log.error('export failed', { shop: run.shop, error })
-      return sent
+      // Every part that is there already stays: the next night goes on from it.
+      log.error('export failed', { shop: run.shop, name, error })
+      throw new ExportFailed(run, sent, { cause: error })
     }
   }
   log.info('export done', { shop: run.shop, sent })
   return sent
 }
 
+/** Some parts did not arrive, though they were tried again. */
+export class ExportFailed extends Error {
+  constructor(readonly run: ExportRun, readonly sent: number, options: ErrorOptions) {
+    super(\`The export of \${run.day} stopped after \${sent} files\`, options)
+  }
+}
+
 /** For the page of the shop owner. */
 export function describeExport(run: ExportRun, sent: number): string {
   return sent === 1 ? \`1 file for \${run.day}\` : \`\${sent} files for \${run.day}\``)
  ],
  'src/lib/retry.ts': added(`import { RETRY_LIMITS } from './config'
import { sleep } from './time'

export interface RetryOptions {
  /** How often it is tried at most, the first time among them. */
  tries?: number
  /** Told before each wait. */
  onRetry?(error: unknown, wait: number): void
}

/**
 * Runs \`call\`, and runs it again when it fails for a reason that may be gone in a moment.
 * The last error is thrown as it came.
 */
export async function retry<T>(call: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const tries = options.tries ?? RETRY_LIMITS.tries
  for (let i = 1; ; i++) {
    try {
      return await call()
    } catch (error) {
      if (i >= tries || !isRetryable(error)) throw error
      const wait = backoffDelay(i)
      options.onRetry?.(error, wait)
      await sleep(wait)
    }
  }
}

/** 1, 2, 4 and 8 seconds, never more than the limit. */
export function backoffDelay(attempt: number): number {
  return Math.min(1000 * 2 ** (attempt - 1), RETRY_LIMITS.longest)
}

interface HttpError extends Error {
  status?: number
  code?: string
}

const NETWORK = new Set(['ECONNRESET', 'ETIMEDOUT', 'EPIPE'])

/**
 * A server that is down for a moment, or a line that broke. "Too many requests"
 * is no such reason: asking again would make it worse.
 */
export function isRetryable(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const { status, code } = error as HttpError
  if (code !== undefined && NETWORK.has(code)) return true
  if (status === undefined) return false
  return status >= 500 && status !== 501
}`),
  'tests/lib/retry.test.ts': added(`import { describe, expect, it, vi } from 'vitest'
import { backoffDelay, isRetryable, retry } from '../../src/lib/retry'

vi.mock('../../src/lib/time', () => ({ sleep: async () => undefined }))

const failing = (status: number): Error => Object.assign(new Error('failed'), { status })

describe('retry', () => {
  it('goes on after two failed uploads', async () => {
    const call = vi.fn().mockRejectedValue(failing(503))
    await expect(retry(call)).rejects.toThrow('failed')
    expect(call).toHaveBeenCalledTimes(3)
  })

  it('stops at once when the service says "too many requests"', async () => {
    const call = vi.fn().mockRejectedValue(failing(429))
    await expect(retry(call)).rejects.toThrow('failed')
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('gives up after five tries', async () => {
    const call = vi.fn().mockRejectedValue(failing(500))
    await expect(retry(call)).rejects.toThrow('failed')
    expect(call).toHaveBeenCalledTimes(5)
  })

  it('does not try again what can never work', async () => {
    const call = vi.fn().mockRejectedValue(failing(404))
    await expect(retry(call)).rejects.toThrow('failed')
    expect(call).toHaveBeenCalledTimes(1)
  })
})

it('waits twice as long each time, and never longer than the limit', () => {
  expect([1, 2, 3, 4, 5, 6].map(backoffDelay)).toEqual([1000, 2000, 4000, 8000, 16_000, 16_000])
})

it('knows a line that broke', () => {
  expect(isRetryable(Object.assign(new Error('gone'), { code: 'ECONNRESET' }))).toBe(true)
  expect(isRetryable('gone')).toBe(false)
})`)
}
const countOf = (path: string, sign: string): number => HUNKS[path]!.reduce((n, h) => n + h.lines.filter((l) => l[0] === sign).length, 0)
const LIST: DiffList = { kind: 'ok', files: Object.keys(HUNKS).map((path) => ({ path, state: path === 'src/jobs/export.ts' ? 'changed' : 'new', added: countOf(path, '+'), removed: countOf(path, '-') })) }
const read = async (path: string): Promise<ReadBody> => (Object.hasOwn(HUNKS, path) ? { is: 'lines', hunks: HUNKS[path]! } : { is: 'nothing', why: 'gone' })

/** Where the example has its facts from: from here alone. It asks nobody, and says nothing of a pull request. */
export const EXAMPLE_SOURCE: StorySource = {
  list: async () => LIST,
  file: read,
  whole: read,
  saw: async () => ({ at: 0, hasChange: true }),
  step: async (service, step) => exampleStep(EXAMPLE_BOARD.services[service]?.story?.path?.steps[step])
}

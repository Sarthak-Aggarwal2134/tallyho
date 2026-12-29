// Asks the worker for the colours of the open file. Without them the lines are there all the same, so a worker that fails or takes too
// long is let go, and nobody has to hear of it.
import { useEffect, useState } from 'react'
import type { HunkTokens } from 'react-diff-view'
import type { HighlightRequest, HighlightResponse } from './highlight.worker'
import type { TokenRequest } from './tokens'

/** So long it may work at one file. */
const LIMIT_MS = 8000
/** Of more than this nobody waits for the colours. */
const MAX_CHARS = 1_500_000

let worker: Worker | null = null
let lastId = 0
let waiting: { id: number; end(tokens: HunkTokens | null): void } | null = null

function letGo(): void {
  worker?.terminate()
  worker = null
  waiting?.end(null)
  waiting = null
}

/** One file at a time: a new one takes the place of the one before, whose worker is stopped with it. */
function ask(request: TokenRequest): { tokens: Promise<HunkTokens | null>; stop(): void } {
  if (waiting) letGo()
  const id = ++lastId
  const tokens = new Promise<HunkTokens | null>((resolve) => {
    if (typeof Worker === 'undefined') return resolve(null)
    if (!worker) {
      worker = new Worker(new URL('./highlight.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }: MessageEvent<HighlightResponse>) => {
        if (waiting?.id !== data.id) return
        waiting.end('tokens' in data ? data.tokens : null)
        waiting = null
      }
      worker.onerror = (e) => {
        e.preventDefault()
        letGo()
      }
    }
    const timer = setTimeout(letGo, LIMIT_MS)
    waiting = {
      id,
      end: (found) => {
        clearTimeout(timer)
        resolve(found)
      }
    }
    worker.postMessage({ id, ...request } satisfies HighlightRequest)
  })
  return { tokens, stop: () => waiting?.id === id && letGo() }
}

/** Null until they are there. `request` has to be the same object while nothing changed. */
export function useTokens(request: TokenRequest): HunkTokens | null {
  const [found, setFound] = useState<{ of: TokenRequest; tokens: HunkTokens } | null>(null)
  useEffect(() => {
    const size = (request.oldSource?.length ?? 0) + request.hunks.reduce((sum, h) => sum + h.changes.reduce((s, c) => s + c.content.length, 0), 0)
    if (size > MAX_CHARS || request.hunks.length === 0) return
    let isOver = false
    const { tokens, stop } = ask(request)
    void tokens.then((t) => !isOver && t && setFound({ of: request, tokens: t }))
    return () => {
      isOver = true
      stop()
    }
  }, [request])
  return found?.of === request ? found.tokens : null
}

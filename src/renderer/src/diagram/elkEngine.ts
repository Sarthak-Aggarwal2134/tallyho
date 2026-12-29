// The layout engine behind every diagram: ELK's layered algorithm (and, for the Graph tab's Rings, a concentric
// placement), in a Web Worker by default. `createElkEngine({ worker: false })` runs the same code in-process (tests,
// or anywhere without workers).
import type { ELK } from 'elkjs/lib/elk-api'
import type { DiagramGraph, LayoutBox, LayoutDirection, LayoutEngine, LayoutPreset } from '@shared/diagram/types'
import { layoutGraph, type LayoutRequest, type LayoutResponse } from './elkGraph'

/** A newer layout was requested from the same engine before this one finished. */
export class LayoutSupersededError extends Error {
  constructor() {
    super('A newer layout was requested')
    this.name = 'LayoutSupersededError'
  }
}

type Boxes = Map<string, LayoutBox>
type Run = (graph: DiagramGraph, direction: LayoutDirection, preset: LayoutPreset | undefined) => Promise<Boxes>

/** A layout this slow means the worker is stuck (a huge graph, or a hang): give up and replace it. */
export const LAYOUT_TIMEOUT_MS = 10_000

// One worker for the whole renderer, created on first use and shared by every engine.
let worker: Worker | null = null
let nextMessageId = 1
const waiting = new Map<number, { resolve(boxes: Boxes): void; reject(err: Error): void; timer: ReturnType<typeof setTimeout> }>()

/** Rejects every request in flight; with `stop`, also ends the worker so the next request starts a fresh one. */
function failAll(err: Error, stop: Worker | null): void {
  for (const entry of waiting.values()) {
    clearTimeout(entry.timer)
    entry.reject(err)
  }
  waiting.clear()
  if (stop) {
    stop.terminate()
    if (worker === stop) worker = null
  }
}

function layoutWorker(): Worker {
  if (worker) return worker
  const w = new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' })
  w.onmessage = (e: MessageEvent<LayoutResponse>) => {
    const entry = waiting.get(e.data.id)
    if (!entry) return // an id nobody waits for any more (stale, or already failed)
    waiting.delete(e.data.id)
    clearTimeout(entry.timer)
    if ('error' in e.data) entry.reject(new Error(e.data.error))
    else entry.resolve(e.data.boxes)
  }
  // An answer that cannot be deserialised carries no id, so every request in flight fails.
  w.onmessageerror = () => failAll(new Error('A layout answer could not be read'), null)
  // The script failed to load or threw outside a request: fail everything in flight and start fresh next time.
  w.onerror = (e: ErrorEvent) => {
    e.preventDefault()
    failAll(new Error(`Layout worker failed: ${e.message || 'could not load'}`), w)
  }
  worker = w
  return w
}

const inWorker: Run = (graph, direction, preset) =>
  new Promise<Boxes>((resolve, reject) => {
    const id = nextMessageId++
    try {
      const w = layoutWorker()
      const timer = setTimeout(() => failAll(new Error(`Layout timed out after ${LAYOUT_TIMEOUT_MS / 1000} s`), w), LAYOUT_TIMEOUT_MS)
      waiting.set(id, { resolve, reject, timer })
      const request: LayoutRequest = { id, graph, direction, ...(preset !== undefined ? { preset } : {}) }
      w.postMessage(request)
    } catch (err) {
      const entry = waiting.get(id)
      if (entry) clearTimeout(entry.timer)
      waiting.delete(id)
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })

let inProcessElk: Promise<ELK> | null = null
const inProcess: Run = async (graph, direction, preset) => {
  inProcessElk ??= import('elkjs/lib/elk.bundled.js').then(
    (m) => new m.default(),
    (err: unknown) => {
      inProcessElk = null
      throw err
    }
  )
  return layoutGraph(await inProcessElk, graph, direction, preset)
}

/**
 * Lays out with ELK (positions relative to the parent group). Each engine keeps only its latest
 * request: an older request still in flight is rejected with `LayoutSupersededError`, and its late
 * answer is ignored. Give each canvas its own engine. In the worker, a request fails (rejects) when
 * the worker reports an error, sends an unreadable answer, or takes longer than LAYOUT_TIMEOUT_MS;
 * a worker error or a timeout also replaces the worker for the next request.
 */
export function createElkEngine(opts: { worker?: boolean } = {}): LayoutEngine {
  const run = opts.worker === false ? inProcess : inWorker
  let latest: object | null = null
  let rejectPending: ((err: Error) => void) | null = null
  return {
    layout(graph, { direction, preset }) {
      rejectPending?.(new LayoutSupersededError())
      const token = {}
      latest = token
      return new Promise<Boxes>((resolve, reject) => {
        rejectPending = reject
        const settle = (finish: () => void): void => {
          if (latest !== token) return
          rejectPending = null
          finish()
        }
        run(graph, direction, preset).then(
          (boxes) => settle(() => resolve(boxes)),
          (err: unknown) => settle(() => reject(err instanceof Error ? err : new Error(String(err))))
        )
      })
    }
  }
}

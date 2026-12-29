// The Graph tab's backend: graph + diff -> ChangeResult (for Story) or ImpactResult (for Every function, with a short result cache).
// The graph is made of the app's own index (codeIndex/provider.ts).
import { createHash } from 'node:crypto'
import { changeImpact } from '@shared/changeImpact'
import type { CodeGraph } from '@shared/codeGraph'
import type { ChangeResult, ImpactResult } from '@shared/ipc'
import { describeChanges, resolveChanges, type TicketChanges } from './changes'
import { changedCountOf, DEFAULT_RELATIONS, drawImpact } from '@shared/impactGraph'

export const RESULT_TTL_MS = 5000
const MAX_RESULTS = 20
/** How long the files of a change wait for the graph. A first reading of a large repo takes longer, and they come without it. */
const GRAPH_WAIT_MS = 1500
/** How long a graph that came too late is kept for whoever asks next. */
const LATE_MS = 10_000

export interface GraphProvider {
  /** Of the code in `dir`. Null when there is none that can be read. */
  load(dir: string): Promise<CodeGraph | null>
}

export interface GraphService {
  impact(ticket: { id: string; worktree: string; repo: string }, o: { depth: number; cap: number }): Promise<ImpactResult>
  /** One reading at a time for each ticket, and at most one more after it: whoever asks meanwhile gets that one. */
  change(ticket: { id: string; worktree: string; repo: string }): Promise<ChangeResult>
}

/** Runs one at a time for each key. Whoever asks while one runs gets the next, which begins after it and is shared by all of them. */
function createTurns<T>(): (key: string, run: () => Promise<T>) => Promise<T> {
  const running = new Map<string, { now: Promise<T>; next?: Promise<T> }>()
  const start = (key: string, run: () => Promise<T>): Promise<T> => {
    const mine: { now: Promise<T>; next?: Promise<T> } = {
      now: run().finally(() => {
        if (!mine.next) running.delete(key)
      })
    }
    running.set(key, mine)
    return mine.now
  }
  return (key, run) => {
    const it = running.get(key)
    if (!it) return start(key, run)
    return (it.next ??= it.now.catch(() => undefined).then(() => start(key, run)))
  }
}

export function createGraphService(deps: {
  provider: GraphProvider
  now(): number
  changes?(worktree: string, builtAtCommit?: string): Promise<TicketChanges>
  /** With each file of the ticket, for the change. */
  describe?: typeof describeChanges
  waitMs?: number
}): GraphService {
  const describe = deps.describe ?? describeChanges
  const inTurn = createTurns<ChangeResult>()
  const changesOf = deps.changes ?? resolveChanges
  const cache = new Map<string, { at: number; result: ImpactResult }>()

  /** Graphs that are being read, or that nobody has taken yet: by folder. */
  const loads = new Map<string, Promise<CodeGraph | null | { message: string }>>()
  /** The graph, or 'making' when it takes long. It is read once, and whoever asks again gets that reading. */
  const soon = async (dir: string): Promise<CodeGraph | null | { message: string } | 'making'> => {
    let load = loads.get(dir)
    if (!load) {
      load = deps.provider.load(dir).catch((e: unknown) => ({ message: e instanceof Error ? e.message : String(e) }))
      loads.set(dir, load)
      const mine = load
      void mine.then(() => setTimeout(() => loads.get(dir) === mine && loads.delete(dir), LATE_MS).unref())
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'making'>((resolve) => (timer = setTimeout(resolve, deps.waitMs ?? GRAPH_WAIT_MS, 'making')))
    const read = await Promise.race([load, late])
    clearTimeout(timer)
    if (read !== 'making') loads.delete(dir)
    return read
  }

  const readChange = async ({ worktree, repo }: { worktree: string; repo: string }): Promise<ChangeResult> => {
    // A graph that is not there yet, or cannot be read, hides neither the change nor what Claude says of it.
    const read = await soon(worktree)
    const graph = read !== null && read !== 'making' && 'nodes' in read ? read : null
    const { files, since, ranges, approximate, sameAs } = await describe(worktree, { hasGraph: graph !== null, ...(graph?.builtAtCommit !== undefined && { builtAtCommit: graph.builtAtCommit }) })
    return {
      kind: 'ok',
      files,
      since,
      ...(sameAs !== undefined && { sameAs }),
      repo,
      graph: graph
        ? { kind: 'ok', ...(approximate && { approximate }), impact: changeImpact(graph, ranges, files.map((f) => f.path)) }
        : read === 'making'
          ? { kind: 'making' }
          : read !== null && 'message' in read
            ? { kind: 'unreadable', message: read.message }
            : { kind: 'none' }
    }
  }

  return {
    change: ({ id, worktree, repo }) => inTurn(`${id}\n${worktree}`, () => readChange({ worktree, repo })),
    async impact({ id, worktree }, { depth, cap }) {
      const graph = await deps.provider.load(worktree)
      if (!graph) return { kind: 'empty', reason: 'no-code' }
      const { ranges: changed, approximate, sameAs } = await changesOf(worktree, graph.builtAtCommit)
      const found = approximate ? { approximate } : {}
      if (changed.length === 0) return { kind: 'empty', reason: 'no-changes', ...found, ...(sameAs !== undefined ? { sameAs } : {}) }

      const key = [id, depth, cap, graph.source.path, graph.source.stamp, createHash('sha1').update(JSON.stringify([changed, approximate])).digest('hex')].join('|')
      const now = deps.now()
      const hit = cache.get(key)
      if (hit && now - hit.at < RESULT_TTL_MS) return hit.result

      const { graph: diagram, total } = drawImpact(graph, changed, { depth, cap, relations: DEFAULT_RELATIONS })
      const changedCount = changedCountOf(diagram)
      const result: ImpactResult =
        changedCount === 0
          ? { kind: 'empty', reason: 'no-changes', ...found }
          : { kind: 'ok', graph: diagram, changedCount, total, truncated: diagram.nodes.some((n) => n.kind === 'more'), ...found }
      cache.delete(key)
      cache.set(key, { at: now, result })
      for (const oldest of [...cache.keys()].slice(0, Math.max(0, cache.size - MAX_RESULTS))) cache.delete(oldest)
      return result
    }
  }
}

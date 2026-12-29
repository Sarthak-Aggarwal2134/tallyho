// The worktrees that are being removed. Kept here and not in the page: a clean-up command can take minutes, and who comes back to the page
// finds what became of it.
import { create } from 'zustand'
import type { HalfDone } from '@shared/restore'
import { errorMessage, getApi } from '../api'

/** By the path of the folder. */
interface Removals {
  going: Record<string, true>
  /** Why the last one was not removed. */
  refusals: Record<string, string>
  /** What the clean-up command printed that has failed: the user is asked whether the folder is to go all the same. */
  asks: Record<string, string>
  /** The folders of done tickets, after a press on the button for all of them: how far that is, and what came of it. */
  all: { of: number; gone: number; stay: number; isOver: boolean } | null
}
const first = (): Removals => ({ going: {}, refusals: {}, asks: {}, all: null })
export const useRemovals = create<Removals>(first)
const set = useRemovals.setState

const without = <T,>(all: Record<string, T>, path: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([p]) => p !== path))

export const forgetRefusals = (): void => set((s) => ({ refusals: {}, all: s.all?.isOver ? null : s.all }))
/** "Keep the folder". */
export const keepFolder = (path: string): void => set((s) => ({ asks: without(s.asks, path) }))
/** For tests: as after a start of the app. */
export const resetRemovals = (): void => set(first(), true)

/** For a press on "Remove", or on "Remove anyway" (`withoutCleanup`). True when the folder is gone. */
export async function removeFolder(repo: string, path: string, { said, withoutCleanup }: { said?: HalfDone | undefined; withoutCleanup?: true } = {}): Promise<boolean> {
  set((s) => ({ going: { ...s.going, [path]: true }, refusals: without(s.refusals, path), asks: without(s.asks, path) }))
  let reason: string | undefined
  let cleanup: string | undefined
  try {
    const { remove } = getApi().worktrees
    const res = await (withoutCleanup ? remove(repo, path, said, true) : said ? remove(repo, path, said) : remove(repo, path))
    if (!res.ok) ({ reason, cleanup } = res)
  } catch (err) {
    reason = errorMessage(err)
  }
  set((s) => ({
    going: without(s.going, path),
    ...(reason !== undefined && { refusals: { ...s.refusals, [path]: reason } }),
    ...(cleanup !== undefined && { asks: { ...s.asks, [path]: cleanup } })
  }))
  return reason === undefined
}

/** For the button over the list: one after the other, also when the page is left. Each that stays has its reason in `refusals`. `cleanup`: the command that stood there. */
export async function removeAllDone(rows: ReadonlyArray<{ path: string; ticketId: string; cleanup?: string }>): Promise<void> {
  const now = useRemovals.getState()
  if (rows.length === 0 || (now.all && !now.all.isOver)) return
  const all = { of: rows.length, gone: 0, stay: 0, isOver: false }
  set((s) => ({ all, refusals: Object.fromEntries(Object.entries(s.refusals).filter(([path]) => !rows.some((r) => r.path === path))) }))
  for (const { path, ticketId, cleanup } of rows) {
    set((s) => ({ going: { ...s.going, [path]: true } }))
    let reason: string | undefined
    try {
      const res = await getApi().worktrees.removeOfDone(ticketId, cleanup)
      if (!res.ok) ({ reason } = res)
    } catch (err) {
      reason = errorMessage(err)
    }
    if (reason === undefined) all.gone++
    else all.stay++
    set((s) => ({ going: without(s.going, path), all: { ...all }, ...(reason !== undefined && { refusals: { ...s.refusals, [path]: reason } }) }))
  }
  set({ all: { ...all, isOver: true } })
}

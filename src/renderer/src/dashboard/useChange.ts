import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { changePicture, type ChangePicture } from '@shared/changePicture'
import type { ChangeResult } from '@shared/ipc'
import type { TicketSummary } from '@shared/summary'
import { errorMessage, getApi } from '../api'
import { useUi } from '../store'
import { useTurnsEnded } from './turns'
import { useEdits } from './useEdits'
import { useSummaryUpdates } from './useSummary'

export interface Reading<T> {
  /** The last answer. It stays while the next one is on its way, and when that fails. */
  result: T | null
  /** Why the last try failed. */
  error: string | null
  /** An answer is on its way, and takes longer than a moment. */
  isReading: boolean
  retry(): void
}
export type ReadChange = Reading<ChangeResult>

/** Claude edits one file after the other: so long they are gathered, and then asked for once. */
const GATHER_MS = 600
/** Nobody has to hear of a reading that is over before this. */
const SLOW_MS = 400
/** How soon it is asked again for a graph that is being made. */
export const MAKING_MS = 1500

/**
 * What the ticket changed and who relies on it. Asked again after each turn of Claude, a moment after its edits, while the code is read
 * for the first time, when Claude has written the summary, and when the ticket gets its folder. One reading at a time: what comes while one runs is
 * asked for once more after it, and each answer is shown. `isOn`: false while nobody shows it.
 */
export function useChange(ticketId: string, o?: { isOn?: boolean }): ReadChange {
  const read = useReading(ticketId, readChange, o)
  const { result, retry } = read
  // Each answer that says so is a new one, so this goes on until the graph is there.
  useEffect(() => {
    if (result?.kind !== 'ok' || result.graph.kind !== 'making') return
    const timer = setTimeout(retry, MAKING_MS)
    return () => clearTimeout(timer)
  }, [result, retry])
  return read
}
const readChange = (ticketId: string): Promise<ChangeResult> => getApi().graph.change(ticketId)

/** The same for whatever else is read from the ticket's folder. `ask` has to stay the same function. */
export function useReading<T>(ticketId: string, ask: (ticketId: string) => Promise<T>, { isOn = true }: { isOn?: boolean } = {}): Reading<T> {
  const turnsEnded = useTurnsEnded(ticketId)
  const updates = useSummaryUpdates(ticketId)
  const { done } = useEdits(ticketId)
  const edits = [...done.values()].reduce((sum, times) => sum + times.length, 0)
  const folder = useUi((s) => s.tickets[ticketId]?.worktreePath)
  const [result, setResult] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isReading, setReading] = useState(false)
  const [tries, setTries] = useState(0)
  /** The way to ask, for as long as the ticket has this folder. */
  const again = useRef<() => void>(() => undefined)

  useEffect(() => {
    if (!isOn) return
    let [isRunning, isAskedAgain, isOver] = [false, false, false]
    const read = async (): Promise<void> => {
      if (isRunning) {
        isAskedAgain = true
        return
      }
      isRunning = true
      const slow = setTimeout(() => !isOver && setReading(true), SLOW_MS)
      do {
        isAskedAgain = false
        try {
          const r = await ask(ticketId)
          if (isOver) break
          setResult(r)
          setError(null)
        } catch (err) {
          if (!isOver) setError(errorMessage(err))
        }
      } while (isAskedAgain && !isOver)
      isRunning = false
      clearTimeout(slow)
      if (!isOver) setReading(false)
    }
    again.current = () => void read()
    return () => {
      isOver = true
      again.current = () => undefined
      setReading(false)
    }
  }, [ticketId, folder, isOn, ask])
  useEffect(() => again.current(), [ticketId, folder, isOn, ask, turnsEnded, updates, tries])

  const asked = useRef(edits)
  const gathering = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => {
    if (asked.current === edits || gathering.current !== undefined) return
    gathering.current = setTimeout(() => {
      gathering.current = undefined
      again.current()
    }, GATHER_MS)
    asked.current = edits
  }, [edits])
  useEffect(() => () => {
    clearTimeout(gathering.current)
    gathering.current = undefined
  }, [])

  const retry = useCallback(() => setTries((n) => n + 1), [])
  return { result, error, isReading, retry }
}

/** Where a path of Claude can begin: the ticket's folder, and the main one. */
export function useRoots(ticketId: string, result: ChangeResult | null): readonly string[] {
  const folder = useUi((s) => s.tickets[ticketId]?.worktreePath)
  const known = useUi((s) => s.tickets[ticketId]?.repoPath)
  const repo = result?.kind === 'ok' ? result.repo : undefined
  return useMemo(() => [...new Set([folder, repo, known].filter((r) => r !== undefined))], [folder, repo, known])
}

/** That and Claude's words as one: the words alone until git has answered. Null for a ticket that has no folder yet. */
export function usePicture(result: ChangeResult | null, summary: TicketSummary | null, roots: readonly string[]): ChangePicture | null {
  return useMemo(() => {
    if (result?.kind === 'empty') return null
    return changePicture({ files: result && result.files, impact: result?.graph.kind === 'ok' ? result.graph.impact : undefined }, summary, roots)
  }, [result, summary, roots])
}

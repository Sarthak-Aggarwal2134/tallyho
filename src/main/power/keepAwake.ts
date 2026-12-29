// Settings → General, "Keep the Mac awake while Claude works": one power blocker while any ticket works, and for a minute
// after the last one stops, as the next turn often follows at once. Not while Claude waits for the person, and never for
// the watcher's checks.
import type { TdEvent } from '@shared/events'
import type { TicketStatus } from '@shared/status'
import { WATCHER_TICKET_ID } from '@shared/ticket'

export interface KeepAwake {
  /**
   * What a ticket does now, as its events tell, `e` being the latest. A ticket nothing is known of does not count, nor does one
   * that has said it waits for the person, whatever its status: the end of its turn may have been lost.
   */
  onStatus(ticketId: string, s: TicketStatus, e?: TdEvent): void
  /** The tickets whose Claude Code process lives: only they count. */
  onRunning(ids: readonly string[]): void
  /** The setting. Off releases the Mac at once. */
  setEnabled(on: boolean): void
  /** Whether the Mac is held awake now. */
  active(): boolean
  /** The app ends: the Mac is released at once, and not held again. */
  stop(): void
}

const GRACE_MS = 60_000

const saysIdle = (e: TdEvent): boolean => e.kind === 'notification' && e.notificationType === 'idle_prompt'
/** A prompt, an answer to its question or a call, but not one of Claude Code's own hidden helpers, which have no type: their work is not the ticket's. */
const setsGoing = (e: TdEvent): boolean => e.kind === 'prompt' || e.kind === 'question-answered' || (e.kind === 'tool-start' && (e.agentId === undefined || !!e.agentType))

export function createKeepAwake(d: {
  /** Starts a power blocker and gives its id. */
  start(): number
  stop(id: number): void
  setTimer(fn: () => void, ms: number): () => void
  /** The window shows it. */
  onChange(active: boolean): void
  /** The blocker could not be started: told once, until one can. */
  onError?(err: unknown): void
  /** How long the Mac is still held after the last ticket stops working. */
  graceMs?: number
}): KeepAwake {
  let running = new Set<string>()
  const working = new Set<string>() // of those that run
  const idle = new Set<string>() // of those that run: they have said so, and nothing has set them going since
  let enabled = false
  let ended = false
  let blocker: number | undefined
  let failed = false
  let cancelRelease: (() => void) | undefined

  const stopWaiting = (): void => {
    cancelRelease?.()
    cancelRelease = undefined
  }
  const release = (): void => {
    stopWaiting()
    if (blocker === undefined) return
    const id = blocker
    blocker = undefined
    d.stop(id)
    d.onChange(false)
  }
  /** Whether it could. The caller has alerts to send or a save to finish, so a failure must not reach it. */
  const start = (): boolean => {
    try {
      blocker = d.start()
      failed = false
      return true
    } catch (err) {
      if (!failed) (d.onError ?? console.error)(err)
      failed = true
      return false
    }
  }
  const update = (): void => {
    if (!enabled) release()
    else if (working.size === 0) {
      if (blocker !== undefined) cancelRelease ??= d.setTimer(release, d.graceMs ?? GRACE_MS)
    } else {
      stopWaiting()
      if (blocker !== undefined) return
      if (start()) d.onChange(true)
    }
  }

  return {
    onStatus(ticketId, s, e) {
      if (!running.has(ticketId)) return
      if (e && saysIdle(e)) idle.add(ticketId)
      else if (e && setsGoing(e)) idle.delete(ticketId)
      if ((s === 'working' || s === 'helpers-running') && !idle.has(ticketId)) working.add(ticketId)
      else working.delete(ticketId)
      update()
    },
    onRunning(ids) {
      running = new Set(ids)
      running.delete(WATCHER_TICKET_ID)
      // What a ticket did is over with its process, and says nothing about the next one.
      for (const set of [working, idle]) for (const id of set) if (!running.has(id)) set.delete(id)
      update()
    },
    setEnabled(on) {
      enabled = on && !ended
      update()
    },
    active: () => blocker !== undefined,
    stop() {
      ended = true
      enabled = false
      release()
    }
  }
}

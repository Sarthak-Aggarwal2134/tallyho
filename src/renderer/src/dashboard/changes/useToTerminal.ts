// A press that puts a draft into the ticket's terminal: the comments on lines, or a situation of "What people get". Nothing is sent there: the user presses Enter.
import { useState, type RefObject } from 'react'
import { errorMessage } from '../../api'
import { selectResumable, selectRunning, useUi } from '../../store'
import { openTerminalOf } from '../../terminal/openTerminal'
import { resumeTicket } from '../../tickets/startTicket'

export interface ToTerminal {
  press(): void
  isBusy: boolean
  /** What came of the last press. */
  said: { ok: boolean; words: string } | null
  /** Its session runs, or can be resumed. */
  canAsk: boolean
  isRunning: boolean
  isStarting: boolean
}

/** `its`: where the button stands. `done`: what is said once the draft is there. */
export function useToTerminal(ticketId: string, its: RefObject<HTMLElement | null>, send: () => Promise<{ ok: true } | { ok: false; reason: string }>, done: string): ToTerminal {
  const isRunning = useUi((s) => selectRunning(s, ticketId)) === true
  const isResumable = useUi((s) => selectResumable(s, ticketId))
  const isStarting = useUi((s) => ticketId in s.startingSince)
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState<ToTerminal['said']>(null)
  const go = async (): Promise<void> => {
    if (isBusy) return
    setBusy(true)
    setSaid(null)
    try {
      // Why a Resume failed stands in the terminal's place, and nothing is typed later.
      if (!isRunning && !(await resumeTicket(ticketId, { keepsPage: true }))) return
      const r = await send()
      // After a Resume that took a while: who writes a comment by now must not send the draft with the next Enter.
      const at = document.activeElement
      const isHere = at === null || at === document.body || its.current?.contains(at) === true
      if (!r.ok) return setSaid({ ok: false, words: r.reason })
      setSaid({ ok: true, words: done })
      if (isHere) openTerminalOf(ticketId)
    } catch (err) {
      setSaid({ ok: false, words: errorMessage(err) })
    } finally {
      setBusy(false)
    }
  }
  return { press: () => void go(), isBusy, said, canAsk: isRunning || isResumable, isRunning, isStarting }
}

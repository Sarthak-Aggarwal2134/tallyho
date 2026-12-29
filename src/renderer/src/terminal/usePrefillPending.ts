// Whether something that the app wants to type into a ticket's terminal still waits. A second request must not queue behind the first.
import { useEffect, useState } from 'react'
import { getApi } from '../api'
import { useUi } from '../store'

/** What to do once the app has a request for Claude to type: the Enter that sends it is the user's, in the window where the terminal is now. */
export const useQueuedWords = (ticketId: string): string =>
  `Queued. It will be typed into the terminal when Claude Code is ready. Press Enter ${useUi((s) => s.out.includes(ticketId)) ? 'in its own window ' : ''}to send it.`

/** Checked on mount, after `recheck()` and with each new `askedAt`, and rechecked each second only while something waits. */
export function usePrefillPending(ticketId: string, running: boolean, askedAt = 0): { pending: boolean; recheck(): void } {
  const [pending, setPending] = useState(false)
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    if (!running) {
      setPending(false)
      return
    }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = (): void => {
      getApi()
        .terminal.prefillPending(ticketId)
        .then((p) => {
          if (cancelled) return
          setPending(p)
          if (p) timer = setTimeout(check, 1000)
        })
        .catch(() => {
          if (!cancelled) setPending(false)
        })
    }
    check()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [ticketId, running, asked, askedAt])
  return {
    pending,
    recheck: () => {
      // It waits until the answer says otherwise.
      setPending(true)
      setAsked((n) => n + 1)
    }
  }
}

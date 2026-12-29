// The port of a ticket in its header (docs/architecture/ports.md): words while nothing listens there, and a button that opens it in the
// browser while something does. The window names the ticket alone; which address that is, main knows.
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { selectRunning, useUi } from '../store'
import { useWindowVisible } from '../util/useWindowVisible'
import type { HeadLine } from './HeadLines'

/** A little more than main waits between two looks (`LOOK_MS` of main/sessions/ports.ts), so that each of these is one. */
const ASK_MS = 10_500

/** Whether something listens there, as far as is known. Only while the page is on screen. */
function useOpen({ id, port }: Ticket): boolean {
  const [seen, setSeen] = useState<{ port: number; isOpen: boolean }>()
  const isVisible = useWindowVisible()
  useEffect(() => {
    if (port === undefined || !isVisible) return
    let isLive = true
    const ask = (): void =>
      void getApi()
        .tickets.portOpen(id)
        .catch(() => false)
        .then((isOpen) => isLive && setSeen({ port, isOpen }))
    ask()
    const timer = setInterval(ask, ASK_MS)
    return () => {
      isLive = false
      clearInterval(timer)
    }
  }, [id, port, isVisible])
  return seen !== undefined && seen.port === port && seen.isOpen
}

export function PortChip({ ticket }: { ticket: Ticket }) {
  const isStarted = ticket.sessionId !== undefined && ticket.port !== undefined
  return isStarted ? <Chip key={ticket.id} ticket={ticket} /> : null
}

function Chip({ ticket }: { ticket: Ticket }) {
  const isOpen = useOpen(ticket)
  const [error, setError] = useState<string | null>(null)
  const words = `Port ${ticket.port}`
  const press = (): void => {
    setError(null)
    getApi()
      .tickets.openPort(ticket.id)
      .catch((err: unknown) => setError(errorMessage(err)))
  }
  return (
    <span className="port" data-tour="port">
      {isOpen ? (
        <button type="button" className="port-chip" aria-label={`${words}: open localhost:${ticket.port} in the browser`} title={`Something listens there. Open localhost:${ticket.port} in the browser`} onClick={press}>
          <i className="port-dot" aria-hidden="true" />
          {words}
        </button>
      ) : (
        <span className="port-chip" title="Nothing listens there now. A server that Claude starts for this ticket uses it">
          {words}
        </span>
      )}
      {error && (
        <span className="inline-error" role="alert">
          {error}
        </span>
      )}
    </span>
  )
}

/** By ticket, the number of which it was said that it is another one. */
const useTold = create<Record<string, number>>(() => ({}))
/** For tests: as after a start of the app. */
export const resetPortNotes = (): void => useTold.setState({}, true)

/** Under the header, once: main has given the ticket another number at this launch. */
export function usePortLine({ id, port, portWas, wasShared }: Ticket): HeadLine | undefined {
  const isTold = useTold((s) => s[id] === port)
  const isRunning = useUi((s) => selectRunning(s, id)) === true
  if (port === undefined || portWas === undefined || isTold || !isRunning) return undefined
  return {
    id: 'port',
    kind: 'port',
    about: String(port),
    words: wasShared ? `Another ticket had port ${portWas} too, so this ticket has ${port} now.` : `Something else listens on port ${portWas}, so this ticket has ${port} now. The app did not stop it.`,
    onPutAway: () => useTold.setState({ [id]: port })
  }
}

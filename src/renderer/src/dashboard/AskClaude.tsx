// The one way to ask Claude for words that are not there yet: the story of a change, the other ways, the ideas behind it, a plan.
import { useEffect, useRef, type JSX } from 'react'
import { selectResumable, useUi } from '../store'
import { openTerminalOf } from '../terminal/openTerminal'
import { noRepeat } from '../terminal/presses'
import { useQueuedWords } from '../terminal/usePrefillPending'
import { terminalHidesPage } from '../tickets/startTicket'
import { AskAgain } from './AskAgain'
import type { Asker } from './claudeAsk'
import { summaryAsker } from './summaryAsk'

export const RESUMING = 'Resuming. The request is typed into the terminal once Claude Code is ready, and you send it.'

/**
 * The button that has the request typed into the terminal, after a Resume when no session runs, and then what became of it. `then`: what
 * comes of it, behind "Once". `by`: which request it is. All buttons of one say the same, whichever was pressed.
 */
export function AskClaude({ ticketId: id, name, then, isPlain = false, isQuiet = false, by = summaryAsker, why = null }: { ticketId: string; name: string; then: string; /** Not the main thing on its page. */ isPlain?: boolean; /** Why it failed is said elsewhere on the page. */ isQuiet?: boolean; by?: Asker; /** Why it cannot be asked at all, which then stands beside the button. */ why?: string | null }): JSX.Element | null {
  const { ask, isRunning, pending } = by.useAsk(id)
  const isResumable = useUi((s) => selectResumable(s, id))
  const isStarting = useUi((s) => id in s.startingSince)
  const claudeProblem = useUi((s) => s.claudeProblem)
  const isOut = useUi((s) => s.out.includes(id))
  const queued = useQueuedWords(id)

  // The button is gone, and the next key is the Enter that sends the request.
  const note = useRef<HTMLParagraphElement>(null)
  const isQueued = ask?.is === 'queued'
  useEffect(() => {
    if (isQueued && (document.activeElement === null || document.activeElement === document.body)) note.current?.focus()
  }, [isQueued])

  const press = async (isAgain = false): Promise<void> => {
    await by.ask(id, { isAgain, resumes: true })
    // A Resume has done so already. Where the terminal would hide the page and its words, the button beside them leads there.
    const ui = useUi.getState()
    if (isRunning && by.asks.getState()[id]?.is === 'queued' && ui.selectedId === id && !terminalHidesPage()) ui.showTerminal()
  }
  if (ask?.is === 'queued') {
    return (
      <div className="story-ask">
        <p ref={note} tabIndex={-1}>
          {queued}
        </p>
        <button type="button" className="btn" onKeyDown={noRepeat} onClick={() => openTerminalOf(id)}>
          {isOut ? 'Show its window' : 'Go to the terminal'}
        </button>
        <AskAgain pending={pending} refused={ask.refused} onAsk={() => void press(true)} />
      </div>
    )
  }
  if (ask?.is === 'sent' && !ask.isWorking) {
    return (
      <div className="story-ask">
        <p role="status">Claude has the request. Once {then}.</p>
        <AskAgain pending={pending} refused={ask.refused} onAsk={() => void press(true)} />
      </div>
    )
  }
  if (ask?.is === 'resuming' || ask?.is === 'sent') {
    return (
      <p className="story-ask" role="status">
        {ask.is === 'sent' ? `Claude is working. Once ${then}.` : RESUMING}
      </p>
    )
  }
  if (!isRunning && !isResumable) return null
  return (
    <>
      <button
        type="button"
        className={`btn${isPlain ? '' : ' btn-primary'}`}
        // As Resume is, and as Refresh is.
        disabled={why !== null || isStarting || pending || ask?.is === 'asking' || (!isRunning && claudeProblem !== null)}
        title={!isRunning && claudeProblem !== null ? claudeProblem : pending ? 'Waiting for the terminal to accept the earlier paste' : undefined}
        onKeyDown={noRepeat}
        onClick={() => void press()}
      >
        {isRunning ? name : 'Resume and ask Claude'}
      </button>
      {why !== null && <p className="ask-why">{why}</p>}
      {why === null && isRunning && !isQuiet && ask?.is === 'failed' && (
        <p className="why-error" role="alert">
          Couldn&apos;t ask Claude: {ask.why}
        </p>
      )}
    </>
  )
}

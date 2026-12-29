// In the place of the question field, when nothing can be asked: why, and what to do.
import { useEffect, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import type { ClaudeInfo } from '@shared/ipc'
import type { NoSide } from '@shared/sideChat'
import { getApi } from '../../api'
import { useLeadsToApp } from '../../popout/onlyReads'
import { selectRunning, useUi } from '../../store'
import { openTerminalOf } from '../../terminal/openTerminal'
import { noRepeat } from '../../terminal/presses'
import { StartDialog } from '../../tickets/StartDialog'
import { askAboutFolder, resumeTicket } from '../../tickets/startTicket'
import { shortDate } from '../../util/time'
import { useHandsOn } from './useHandsOn'

/** Main says "no-claude" for both: it is not there, or it is and gave no version. */
function noClaude(info: ClaudeInfo | undefined): string {
  if (info?.binary === null) return 'Claude Code was not found on this Mac. Install it, then look again.'
  if (info?.version === null) return 'Claude Code could not be asked for its version. Look again.'
  return 'Claude Code could not be found, or not be asked for its version. Look again.'
}

/** `toChat`: takes the keyboard when something can be asked again. */
export function SideCannot({ ticketId, why, onLook, toChat }: { ticketId: string; why: NoSide; onLook(): Promise<void>; toChat(): void }): JSX.Element {
  const ticket = useUi((s) => s.tickets[ticketId])
  const isRunning = useUi((s) => selectRunning(s, ticketId)) === true
  const isStarting = useUi((s) => ticketId in s.startingSince)
  const claudeProblem = useUi((s) => s.claudeProblem)
  const [isAsking, setAsking] = useState(false)
  const [info, setInfo] = useState<ClaudeInfo>()
  const [look, setLook] = useState<{ why: NoSide; at?: number }>()
  const root = useHandsOn<HTMLDivElement>(toChat)
  useEffect(() => {
    if (why !== 'no-claude') return
    let isOver = false
    getApi()
      .system.claudeInfo()
      .then((i) => isOver || setInfo(i))
      .catch(() => undefined)
    return () => {
      isOver = true
    }
  }, [why, claudeProblem, look])
  const lookAgain = async (): Promise<void> => {
    if (look && look.at === undefined) return
    setLook({ why })
    await onLook()
    setLook({ why, at: Date.now() })
  }
  const isSame = look?.why === why
  const button = (words: string, press: () => void, needsClaude = false): JSX.Element => (
    <button type="button" className="btn" disabled={needsClaude && (isStarting || claudeProblem !== null)} title={(needsClaude && claudeProblem) || undefined} onKeyDown={noRepeat} onClick={press}>
      {words}
    </button>
  )
  // Nothing starts, and no terminal opens, in a window of its own.
  const leadsToApp = useLeadsToApp()
  const main = (words: string, press: () => void, needsClaude = false): JSX.Element => (leadsToApp ? button('Open the page in the app', () => leadsToApp('why')) : button(words, press, needsClaude))
  const [words, action] = ((): [string, JSX.Element] => {
    switch (why) {
      case 'no-conversation':
        if (ticket?.sessionId === undefined) return ['This ticket has not been started, so there is no session to ask. Start it, and ask here once Claude has worked on it.', main('Start', () => setAsking(true), true)]
        return isRunning
          ? ['Nothing has been said in the main session yet. Send it something first, then ask here.', main('Go to the terminal', () => openTerminalOf(ticketId))]
          : ['Nothing has been said in the main session yet. Resume it and send it something first, then ask here.', main('Resume', () => void resumeTicket(ticketId), true)]
      case 'no-folder':
        return ["The ticket's folder is gone, and the answers come from the code in it. Restore it, then ask here.", main('See how to restore it', () => void askAboutFolder(ticketId).then(() => openTerminalOf(ticketId)))]
      case 'no-claude':
        return [noClaude(info), button('Look again', () => void lookAgain())]
      case 'old-claude':
        return ['Your Claude Code is too old for this. Type "claude update" in a terminal, then look again.', button('Look again', () => void lookAgain())]
      case 'unreadable':
        return ['What was said here cannot be read. The file is kept as it is.', button('Look again', () => void lookAgain())]
    }
  })()
  return (
    <div ref={root} className="talk-cannot">
      <p>{words}</p>
      {action}
      <p className="talk-look" role="status">
        {look && isSame && (look.at === undefined ? 'Looking.' : `Looked again at ${shortDate(look.at, Date.now())}. It is still so.`)}
      </p>
      {isAsking && ticket && createPortal(<StartDialog ticket={ticket} onClose={() => setAsking(false)} />, document.body)}
    </div>
  )
}

// All of a ticket in its own window: the page that the app shows of one, with this window's own switches, and what main says of the ticket. The
// terminal below it is that of the small window (SmallWindow.tsx).
import { useEffect, useMemo, useState, type RefObject } from 'react'
import type { Appearance } from '@shared/settings'
import type { AppPart, LeadsTo } from '@shared/ipc'
import { getApi } from '../api'
import { askForTab } from '../dashboard/askTab'
import { Dashboard } from '../dashboard/Dashboard'
import { onJiraNews } from '../dashboard/JiraStatus'
import { showPlan } from '../dashboard/planStore'
import { OwnPresets } from '../dashboard/PresetSwitch'
import { listenForReplies } from '../dashboard/replyStore'
import { keepInMain, leadToWords, listenForChats } from '../dashboard/why/sideStore'
import { listenForMemory } from '../memory/memoryStore'
import { listenForSame } from '../same/sameStore'
import { listenForDoneFolders } from '../worktrees/doneFolders'
import { useDialogOpen } from '../notices/noticeStore'
import { NoticeVoice } from '../notices/NoticeVoice'
import { noteOf, withNote, type Note } from '../shell/noteList'
import { Toast } from '../shell/Toast'
import { useUi } from '../store'
import { askAboutFolder } from '../tickets/startTicket'

/** A press elsewhere wants this of the page. Nobody is in the terminal by it: main has said so before. */
export function showOnPage(ticketId: string, { part, turn }: LeadsTo): void {
  const ways: Partial<Record<AppPart, () => void>> = {
    plan: () => showPlan(ticketId),
    graph: () => askForTab(ticketId, 'graph', 'graph'),
    board: () => askForTab(ticketId, 'graph', 'board'),
    why: () => askForTab(ticketId, 'why'),
    folder: () => void askAboutFolder(ticketId),
    // Before the start they are the first tab. After it they are folded in the header, which glows for what is new.
    messages: () => useUi.getState().tickets[ticketId]?.sessionId === undefined && askForTab(ticketId, 'agents')
  }
  if (part) ways[part]?.()
  if (turn !== undefined) leadToWords(ticketId, turn)
}

/** What was chosen on the tabs. It outlives a look at the terminal alone, and is saved nowhere. */
export interface OwnSwitches {
  own: Partial<Appearance>
  set(next: Partial<Appearance>): void
}
export function useOwnSwitches(): OwnSwitches {
  const [own, setOwn] = useState<Partial<Appearance>>({})
  return useMemo(() => ({ own, set: (next) => setOwn((was) => ({ ...was, ...next })) }), [own])
}

/** `led`: a press that led here before the page was there. It is taken once. */
export function TicketPage({ ticketId, switches, led }: { ticketId: string; switches: OwnSwitches; led: RefObject<LeadsTo | undefined> }) {
  const [notes, setNotes] = useState<Note[]>([])
  const isCovered = useDialogOpen()
  useEffect(() => {
    const api = getApi()
    const add = (text: string, isError = false): void => setNotes((list) => withNote(list, noteOf(text, { isError })))
    const offs = [
      listenForReplies(api),
      // Its chat can be in a window of its own beside this one.
      listenForChats(api, ticketId),
      keepInMain(ticketId),
      listenForMemory(api),
      listenForSame(api),
      listenForDoneFolders(api, ticketId),
      api.watcher.onStatus((s) => useUi.getState().setWatcher(s)),
      api.watcher.onRuns((runs) => useUi.getState().setWatcherRuns(runs)),
      api.settings.jira.onStatus((s) => useUi.getState().setJira(s)),
      api.system.onNotice((id, text) => id === ticketId && add(text)),
      onJiraNews((text) => add(text, true)),
      api.system.onSelectTicket((id, opts) => id === ticketId && opts && showOnPage(id, opts))
    ]
    api.watcher.status().then((s) => useUi.getState().setWatcher(s), () => undefined)
    return () => offs.forEach((off) => off())
  }, [ticketId])
  useEffect(() => {
    const to = led.current
    led.current = undefined
    if (to) showOnPage(ticketId, to)
  }, [ticketId, led])
  const [note] = notes
  return (
    <OwnPresets value={switches}>
      <div className="own-page">
        <Dashboard />
      </div>
      {note && !isCovered && <Toast key={note.id} text={note.text} urgent={false} onDismiss={() => setNotes((list) => list.filter((n) => n.id !== note.id))} />}
      <NoticeVoice />
    </OwnPresets>
  )
}

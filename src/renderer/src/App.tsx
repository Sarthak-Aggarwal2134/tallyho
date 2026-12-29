import { useEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { isFileNotice, TICKET_NOT_SHOWN } from '@shared/ipc'
import type { TeamsStatus } from '@shared/teamsStatus'
import { WATCHER_TICKET_ID } from '@shared/ticket'
import { errorMessage, getApi } from './api'
import { Dashboard } from './dashboard/Dashboard'
import { onJiraNews } from './dashboard/JiraStatus'
import { askForTab, openPageOf } from './dashboard/askTab'
import { listenForPlans, showPlan } from './dashboard/planStore'
import { forgetWhenOut } from './dashboard/readAnew'
import { listenForReplies } from './dashboard/replyStore'
import { listenForQuestions } from './questions/questionsStore'
import { MatchQuestion } from './matches/MatchQuestion'
import { listenForMatches, useMatchQuestion } from './matches/matchStore'
import { GroupQuestion } from './slackGroups/GroupQuestion'
import { listenForGroups } from './slackGroups/groupStore'
import { QuestionsView } from './questions/QuestionsView'
import { leadToWords, listenForChats } from './dashboard/why/sideStore'
import { listenForNotices, seenElsewhere, useDialogOpen } from './notices/noticeStore'
import { NoticeVoice } from './notices/NoticeVoice'
import { useAppKeys } from './shell/appKeys'
import { handleNextNeedsYouKey } from './shell/nextNeedsYouKey'
import { IconRail } from './shell/IconRail'
import { Side, Sidebar } from './shell/Sidebar'
import { closePeek, keepKeyboard } from './shell/sidebarPlace'
import { StatusBar } from './shell/StatusBar'
import { TitleBar } from './shell/TitleBar'
import { FileNote } from './shell/FileNote'
import { noteOf, teamsStopNote, withNote, type Note } from './shell/noteList'
import { Toast } from './shell/Toast'
import { readTold, writeTold } from './shell/toldNotices'
import { useFocusCorners } from './shell/useFocusCorners'
import { usePhone } from './shell/usePhone'
import { FirstRun } from './onboarding/FirstRun'
import { Guide } from './onboarding/Guide'
import { NewsCard } from './onboarding/NewsCard'
import { isSetupInSight, openSetupCheck } from './onboarding/setupStore'
import { Tour } from './onboarding/Tour'
import { OutLine } from './popout/OutLine'
import { askForThread } from './popout/TicketOut'
import { tourStore, useTourAutoStart, useTourIsNext } from './onboarding/useTour'
import { queueEvent, selectColumnsWait, selectFlipFace, selectFolded, selectHasNone, selectIsOut, selectIsSplit, selectIsWhole, selectLayout, selectTerminalInSight, ticketWith, useUi } from './store'
import { saveAtLast } from './settings/saveField'
import { settingsTold } from './settings/saveSettings'
import { openSettingsNotices, SettingsView } from './settings/SettingsView'
import { FlipSwitch } from './terminal/FlipSwitch'
import { problemNotice } from './terminal/StartProblemView'
import { showOwnWindow } from './terminal/openTerminal'
import { rest } from './terminal/rest'
import { TerminalHost } from './terminal/TerminalHost'
import { ColumnsBack } from './terminal/TicketColumn'
import { SlackQuestionDialog } from './watcher/SlackQuestionDialog'
import { useSlackQuestion } from './watcher/slackQuestion'
import { openWatcher } from './watcher/openWatcher'
import { olderNotice } from './watcher/watcherText'
import { onTodoNews } from './tickets/AddTodo'
import { NewTicketDialog } from './tickets/NewTicketDialog'
import { onLeaveOutNews } from './tickets/leaveOut'
import { JiraFirstDialogs } from './tickets/JiraFirstDialogs'
import { onNewTicketNews } from './tickets/newTicketStore'
import { DropBeside } from './tickets/DropBeside'
import { FolderPage } from './tickets/FolderPage'
import { listenForFolders } from './tickets/moveTicket'
import { listenForStarts } from './tickets/starts'
import { askAboutFolder } from './tickets/startTicket'
import { TicketList } from './tickets/TicketList'
import { listenForMemory } from './memory/memoryStore'
import { listenForSame, loadSame } from './same/sameStore'
import { listenForUsage } from './usage/usageStore'
import { MeetingStrip } from './meetings/MeetingStrip'
import { listenForMeetings, onMeetingNews } from './meetings/meetingsStore'
import { DoneNotes } from './worktrees/DoneLine'
import { listenForDoneFolders } from './worktrees/doneFolders'
import { WorktreesView } from './worktrees/WorktreesView'

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)

/**
 * The notes: under a dialog or the tour they wait, so none lies over it, nor takes a press meant for it. By itself, as the whole window
 * need not be drawn again for each dialog.
 */
function Uncovered({ children }: { children: ReactNode }) {
  const tourOpen = tourStore((s) => s.open)
  return useDialogOpen() || tourOpen ? null : children
}

/**
 * The shell (spec §5.0): title bar; icon rail, sidebar on the window backdrop and a floating panel; status bar.
 * Below 900 px it is the stacked v1 layout instead: a header with the places, the ticket strip, then the panel.
 *
 * The layout preset (spec §5.2) is a class on the root, which places the panel's children with grid areas: `main` and
 * the terminal's slot are always the same two elements in the same order, so the terminal is never moved or
 * re-created. Below 900 px no preset class is set, whatever the preset.
 */
export default function App() {
  const view = useUi((s) => s.view)
  const claudeProblem = useUi((s) => s.claudeProblem)
  const firstRun = useUi((s) => s.settings !== null && s.settings.repos.length === 0 && !Object.values(s.tickets).some((t) => t.id !== WATCHER_TICKET_ID))
  const phone = usePhone()
  const sidebarHidden = useUi((s) => s.sidebarHidden) && !phone
  // Without a ticket there is no terminal to give a place to.
  const hasNone = useUi(selectHasNone)
  const chosenLayout = useUi(selectLayout)
  const layout = hasNone ? 'dashboard-first' : chosenLayout
  const flipView = useUi(selectFlipFace)
  const folded = useUi(selectFolded)
  // Tickets beside each other have the work area, whatever the layout is.
  const split = useUi(selectIsSplit)
  const waitsBehind = useUi(selectColumnsWait)
  // The place of one that is out as a whole says so itself.
  const outTicket = useUi((s) => (selectIsOut(s) && !selectIsWhole(s) ? s.tickets[s.selectedId!] : undefined))
  const isWhole = useUi(selectIsWhole)
  useFocusCorners()
  const [creating, setCreating] = useState(false)
  /** The folder that "New ticket" was opened from. */
  const [newIn, setNewIn] = useState<{ id: string; name: string } | null>(null)
  /** What had the keyboard when "New ticket" was opened, and how often the user had opened a ticket by then. */
  const askedFrom = useRef<{ el: Element | null; choices: number }>({ el: null, choices: 0 })
  const openNewIn = (folder: { id: string; name: string } | null): void => {
    askedFrom.current = { el: document.activeElement, choices: useUi.getState().choices }
    setNewIn(folder)
    setCreating(true)
  }
  const openNew = (): void => openNewIn(null)
  const closeNew = (): void => {
    const { el, choices } = askedFrom.current
    flushSync(() => setCreating(false))
    const isOther = useUi.getState().choices !== choices
    if (isOther) closePeek()
    // Made on the page of its folder: the new ticket opens, as from the list.
    if (isOther) flushSync(() => useUi.getState().closeFolderPage())
    // The dialog has given it back to where it was, unless that is gone, as with a ticket that has taken its place.
    if (isOther || (el !== null && el !== document.body)) keepKeyboard()
  }
  useAppKeys(openNew)
  // Closed or quit in the middle of a field of Settings. The browser waits for the page then.
  useEffect(() => {
    window.addEventListener('beforeunload', saveAtLast)
    return () => window.removeEventListener('beforeunload', saveAtLast)
  }, [])
  // What happened: one after the other, each until it is dismissed.
  const [notes, setNotes] = useState<Note[]>([])
  const [note] = notes
  const dismiss = (): void => setNotes((list) => list.filter((n) => n.id !== note?.id))
  // What main says about files it could not read: once per sentence, after whatever is in `notes`, and gone when it is solved.
  const fileNotices = useUi((s) => s.notices)
  const [told, setTold] = useState(readTold)
  const fileNotice = fileNotices.find((n) => isFileNotice(n) && !told.includes(n))
  // Main keeps it until it was dismissed or answered, for it can be there before the window is.
  const newOlderDays = useUi((s) => (s.watcher.older?.isNew ? s.watcher.older.days : 0))
  const tell = (notices: string[]): void => {
    const next = [...told, ...notices]
    writeTold(next)
    setTold(next)
  }
  const claudeVersion = useUi((s) => s.claudeVersion)
  // The tour starts by itself on the main view, never over the welcome or a dialog App has open (spec §5.12).
  useTourAutoStart(view === 'dashboard' && !firstRun && !creating)
  const tourIsNext = useTourIsNext()
  // Nor does the question about Slack: the welcome, a repo, the tour, and then it.
  useSlackQuestion(!creating && !tourIsNext && !firstRun)
  // And last of all what can wait for days.
  useMatchQuestion(!creating && !tourIsNext && !firstRun)

  useEffect(() => {
    const api = getApi()
    const add = (note: Note): void => setNotes((list) => withNote(list, note))
    const setTeams = (s: TeamsStatus): void => {
      const was = useUi.getState().teams.state
      useUi.getState().setTeams(s)
      if (s.state === was) return
      if (s.state === 'stopped') add(teamsStopNote())
      else if (was === 'stopped') setNotes((list) => list.filter((n) => !n.isTeamsStop))
    }
    /** Tickets whose events were asked for: from then on they come one by one. */
    const known = new Set<string>()
    const loadTickets = async (): Promise<void> => {
      const list = await api.tickets.list()
      useUi.getState().setTickets(list)
      for (const { id } of list) {
        if (known.has(id)) continue
        known.add(id)
        api.events
          .read(id)
          .then((events) => useUi.getState().setEvents(id, events))
          .catch(() => undefined)
      }
    }
    /** The keyboard is not left in a place that is gone, and in no terminal that nobody has chosen. */
    const setOut = (out: string[], whole: string[]): void => {
      flushSync(() => useUi.getState().setOut(out, whole))
      rest()
    }
    const loadNotices = async (): Promise<void> => useUi.getState().setNotices(await api.settings.notices())
    /** A ticket that was left out, because its file could not be read, may be readable by now. */
    const onFocus = async (): Promise<void> => {
      if ((await api.settings.notices()).some((n) => n.endsWith(TICKET_NOT_SHOWN))) await loadTickets()
      await loadNotices()
    }
    void loadSame(api)
    const lookAgain = (): void => void onFocus().catch(() => undefined)
    window.addEventListener('focus', lookAgain)
    const offs = [
      () => window.removeEventListener('focus', lookAgain),
      api.tickets.onChanged((t) => useUi.getState().upsertTicket(t)),
      // Where all of a ticket is in its own window, that says it, with what can be done.
      api.tickets.onStartFailed((id, problem) => !useUi.getState().whole.includes(id) && useUi.getState().setStartProblem(id, problem)),
      api.events.onEvent((id, e) => queueEvent(id, e)),
      api.terminal.onBegun((id) => useUi.getState().clearStarting(id)),
      api.settings.onSaved(settingsTold),
      api.popouts.onChanged(setOut),
      api.popouts.onSeen(seenElsewhere),
      api.terminal.onRunningChanged((ids) => useUi.getState().setRunning(ids)),
      // An empty id is the app itself.
      api.system.onNotice((id, text) => add(noteOf(id === '' ? text : `${ticketWith(useUi.getState(), id)?.key ?? id}: ${text}`))),
      onJiraNews((text) => add(noteOf(text, { isError: true }))),
      onTodoNews((text) => add(noteOf(text, { isError: true }))),
      onLeaveOutNews((text, isError) => add(noteOf(text, { isError }))),
      onNewTicketNews((text, isError) => add(noteOf(text, { isError }))),
      api.system.onSelectTicket((id, opts) => {
        // A needs-you alert's click also shows the terminal, where the question is; the watcher's new-ticket alert does not.
        if (opts?.part === 'settings' || opts?.part === 'worktrees') {
          useUi.getState().setView(opts.part)
          useUi.getState().rest()
          return
        }
        if (opts?.terminal) {
          useUi.getState().showTerminal(id)
          showOwnWindow(id)
        }
        // From a window of the ticket, to read something on its page. That press was for no terminal.
        else if (opts?.part !== undefined && opts.part !== 'folder') {
          openPageOf(id)
          useUi.getState().rest()
        } else {
          useUi.getState().setView('dashboard')
          useUi.getState().select(id)
        }
        if (opts?.part === 'plan') showPlan(id)
        if (opts?.part === 'thread') askForThread(id)
        if (opts?.part === 'why') askForTab(id, 'why')
        if (opts?.part === 'graph' || opts?.part === 'board') askForTab(id, 'graph', opts.part)
        if (opts?.turn !== undefined) leadToWords(id, opts.turn)
        if (opts?.part === 'folder') void askAboutFolder(id)
      }),
      listenForFolders(api),
      listenForNotices(api),
      listenForPlans(api),
      listenForQuestions(api),
      listenForMatches(api),
      listenForGroups(api),
      listenForChats(api),
      listenForReplies(api),
      forgetWhenOut(),
      listenForStarts(api),
      listenForUsage(api),
      listenForMemory(api),
      listenForSame(api),
      listenForDoneFolders(api),
      listenForMeetings(api),
      onMeetingNews((text, isError) => add(noteOf(text, { isError }))),
      api.watcher.onStatus((s) => {
        const was = useUi.getState().watcher.state
        useUi.getState().setWatcher(s)
        // It may have stopped itself over a damaged settings.json, and the status does not say so.
        if (s.state === 'off' && was !== 'off') void loadNotices().catch(() => undefined)
      }),
      api.system.onKeepingAwake((active) => useUi.getState().setKeepingAwake(active)),
      api.teams.onStatus(setTeams),
      api.watcher.onRuns((runs) => useUi.getState().setWatcherRuns(runs)),
      api.settings.jira.onStatus((s) => useUi.getState().setJira(s))
    ]
    const ticketsRead = loadTickets().catch((err: unknown) => add(noteOf(errorMessage(err), { isError: true })))
    api.watcher
      .status()
      .then((s) => useUi.getState().setWatcher(s))
      .catch(() => undefined)
    api.teams
      .status()
      .then(setTeams)
      .catch(() => undefined)
    api.system
      .keepingAwake()
      .then((active) => useUi.getState().setKeepingAwake(active))
      .catch(() => undefined)
    api.settings.jira
      .status()
      .then((s) => useUi.getState().setJira(s))
      .catch(() => undefined)
    api.watcher
      .runs()
      .then((runs) => useUi.getState().setWatcherRuns(runs))
      .catch(() => undefined)
    api.popouts
      .list()
      .then(({ out, whole }) => useUi.getState().setOut(out, whole))
      .catch(() => undefined)
    api.terminal
      .running()
      .then((ids) => useUi.getState().setRunning(ids))
      .catch(() => undefined)
    api.system
      .claudeInfo()
      .then((info) => {
        useUi.getState().setClaude(info)
        // Shown, never forced (spec §5.10): main noticed a new Claude Code version in this launch.
        if (info.versionChange) add(noteOf(`${info.versionChange}.`))
      })
      .catch((err: unknown) => useUi.getState().setClaudeProblem(errorMessage(err)))
    const settingsRead = api.settings
      .read()
      .then((s) => useUi.getState().setSettings(s))
      .catch(() => undefined)
    // Reading them is what main's notices are about.
    Promise.all([ticketsRead, settingsRead])
      .then(loadNotices)
      .catch(() => undefined)
    return () => offs.forEach((off) => off())
  }, [])

  // A Start or Resume that failed out of sight: its reason waits in the ticket's terminal area, and a notice says so here,
  // for as long as the problem lasts.
  useEffect(
    () =>
      useUi.subscribe((s, prev) => {
        if (s.startProblem === prev.startProblem) return
        setNotes((list) => list.filter((n) => !n.about || s.startProblem[n.about.ticketId] === n.about.problem))
        for (const [id, problem] of Object.entries(s.startProblem)) {
          if (problem === prev.startProblem[id] || selectTerminalInSight(s, id, phone)) continue
          const failed = noteOf(problemNotice(ticketWith(s, id)?.key ?? id, problem), { isError: true, about: { ticketId: id, problem } })
          setNotes((list) => withNote(list, failed))
        }
      }),
    [phone]
  )

  // Claude Code is missing or too old: the person installs it somewhere else, so look again when they come back.
  const claudeMissing = claudeProblem !== null
  useEffect(() => {
    if (!claudeMissing) return
    const lookAgain = (): void => {
      // The set-up check looks for it by itself, where it is on the page.
      if (isSetupInSight()) return
      getApi()
        .system.claudeInfo(true)
        .then(useUi.getState().setClaude)
        .catch((err: unknown) => useUi.getState().setClaudeProblem(errorMessage(err)))
    }
    window.addEventListener('focus', lookAgain)
    return () => window.removeEventListener('focus', lookAgain)
  }, [claudeMissing])

  // ⌘⇧N: on to the next ticket that needs you (rules in nextNeedsYouKey).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => void handleNextNeedsYouKey(e, isMac)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Flip's hidden face is also inert: React Flow marks its measured nodes `visibility: visible`, which would otherwise
  // let them show, take clicks and take focus behind the terminal.
  const dashboardAway = split || (!phone && layout === 'flip' && flipView === 'terminal')
  const preset = phone
    ? ' is-phone'
    : split
      ? ' layout-split'
      : ` layout-${layout}${layout === 'flip' ? ` flip-${flipView}` : ''}${layout === 'side-by-side' && folded ? ' term-folded' : ''}`

  return (
    <div className={`layout${preset}${sidebarHidden ? ' has-no-sidebar' : ''}`}>
      <TitleBar phone={phone} onNew={openNew} />
      {/* On the welcome the set-up check stands in the middle of the page and says it. */}
      {claudeProblem && !(firstRun && view === 'dashboard') && (
        <div className="banner" role="alert">
          {`${claudeProblem.replace(/\.$/, '')}. Starting tickets is turned off until this is fixed.`}
          <button type="button" className="btn btn-small" onClick={openSetupCheck}>
            See what is missing
          </button>
        </div>
      )}
      <div className="body">
        <Side>
          {!phone && <IconRail />}
          <Sidebar>
            <TicketList onNew={(folder) => openNewIn(folder ?? null)} />
            {/* What is new comes last of all: after the welcome, the tour and the question about Slack. */}
            {!phone && <NewsCard ready={!creating && !tourIsNext && !firstRun} />}
          </Sidebar>
        </Side>
        {!firstRun && <MeetingStrip />}
        <div className={`workspace panel${waitsBehind ? ' has-back' : ''}`}>
          {waitsBehind && <ColumnsBack />}
          {/* Only the tickets view has two faces; Settings and Worktrees fill the panel. */}
          {!phone && !split && layout === 'flip' && view === 'dashboard' && !isWhole && (outTicket ? <div className="flip-bar"><OutLine ticket={outTicket} /></div> : <FlipSwitch />)}
          <main className="main" inert={dashboardAway}>
            {view === 'dashboard' && (firstRun ? <FirstRun onNew={openNew} /> : <Dashboard onNew={openNew} />)}
            {view === 'folder' && <FolderPage onNew={openNewIn} />}
            {view === 'questions' && <QuestionsView />}
            {view === 'worktrees' && <WorktreesView />}
            {view === 'settings' && <SettingsView />}
          </main>
          <TerminalHost />
          {!phone && <DropBeside />}
        </div>
      </div>
      {!phone && <StatusBar claudeVersion={claudeVersion} />}
      <Uncovered>
        {/* First, as it answers what was pressed just now, and Undo costs nothing for ten seconds. */}
        <DoneNotes isCovered={dashboardAway}>
          {/* Keyed, so that the next one is announced too. */}
          {note ? (
            <Toast key={note.id} text={note.text} urgent={note.about !== undefined} onDismiss={dismiss} {...(note.isTeamsStop && { onOpenWatcher: () => (dismiss(), openWatcher()) })} />
          ) : fileNotice !== undefined ? (
            <FileNote
              key={fileNotice}
              notice={fileNotice}
              onDismiss={() => tell([fileNotice])}
              onOpenSettings={() => {
                // Settings lists them all.
                tell(fileNotices)
                openSettingsNotices()
              }}
            />
          ) : newOlderDays > 0 ? (
            <Toast key={olderNotice(newOlderDays)} text={olderNotice(newOlderDays)} urgent={false} onDismiss={() => getApi().watcher.olderDays('told')} />
          ) : null}
        </DoneNotes>
      </Uncovered>
      <NoticeVoice />
      {creating && <NewTicketDialog folder={newIn} onClose={closeNew} />}
      <JiraFirstDialogs />
      <SlackQuestionDialog />
      <MatchQuestion />
      <GroupQuestion />
      <Guide />
      <Tour />
    </div>
  )
}

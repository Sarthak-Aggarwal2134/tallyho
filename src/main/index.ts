import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { access, constants, stat } from 'node:fs/promises'
import { homedir, release, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, Notification, powerMonitor, powerSaveBlocker, screen, session, shell, webContents } from 'electron'
import { visibleTickets } from '@shared/sameWork'
import { createJoinDesk, registerJoined } from './joined/joinDesk'
import { createBesideDesk, registerBesides } from './joined/besideDesk'
import { createWorkDesk } from './joined/workDesk'
import { createMatchDesk, type MatchDesk } from './matches/matchDesk'
import { openMatchFile } from './matches/matchFile'
import { registerMatches } from './matches/matchIpc'
import { createMatchRunner } from './matches/matchRun'
import { createRowBook, rowIn } from './joined/rowBook'
import { defaultSettings, type NotificationSettings } from '@shared/settings'
import { IPC, type Face } from '@shared/ipc'
import type { TdEvent } from '@shared/events'
import type { OwnPull } from '@shared/saw'
import { openQuestions } from '@shared/status'
import { createAlertFeed, createAlertService, createAlertTap, createNotificationHolder, createNotifier, isInFront, slackAsk, whoLooks } from './alerts/alertService'
import { findBinary, programEnv } from './binaries'
import { findClaudeBinary, getClaudeVersion } from './claude/binary'
import { detectCapabilities, type Capabilities } from './claude/capabilities'
import { createClaudeInfo } from './claude/info'
import { createSetupCheck, registerSetupIpc } from './setupCheck'
import { createSessionLister } from './claude/sessionList'
import { readSessionPlugins } from './claude/sessionPlugins'
import { claudeConfigDir, claudeProjectsDir } from './claude/transcript'
import { endCommands } from './command'
import { createGh } from './diff/gh'
import { createGhHosts } from './diff/ghHosts'
import { openFolderDesk } from './folders/folderDesk'
import { registerFolders } from './folders/foldersIpc'
import { createGraphService } from './graph/service'
import { APP_NAME, chooseDataFolder, identity } from './identity'
import { createEventHandler, createToolHandlers, registerIpc, withEventBroadcast } from './ipc'
import { e2eProbe } from './dev/e2eProbe'
import { launchGates, TEST_RUN_WATCHER_OFF } from './launchGates'
import { createCalendarHelper } from './meetings/calendarHelper'
import { createClaudeCalendar } from './meetings/claudeCalendar'
import { createMeetingDesk, type MeetingDesk } from './meetings/desk'
import { createMacCalendar } from './meetings/macCalendar'
import { registerMeetingsIpc } from './meetings/meetingsIpc'
import { createIsOwnFile, createOpenFile, runEditor } from './openFile'
import { createOpenLink, createOpenPort, isOwnPage } from './openLink'
import { createQuit, createQuitGate, isHeldClose, isMinimize, onAppWindow } from './quitGuard'
import { createMemoryDesk } from './memory/memoryDesk'
import { registerMemoryIpc } from './memory/memoryIpc'
import { createPairReader } from './same/readPairs'
import { createSameDesk, type SameDesk } from './same/sameDesk'
import { registerSame } from './same/sameIpc'
import { organisationOf } from './memory/otherSettings'
import { appDataRoot } from './paths'
import { allowFontsAlone } from './permissions'
import { createDoneDesk, type DoneDesk } from './git/doneDesk'
import { createRemover } from './git/removeFolder'
import { roomOf } from './git/roomOf'
import { createKeepAwake } from './power/keepAwake'
import { startEventServer } from './server/eventServer'
import { createIndexClient } from './codeIndex/client'
import { createIndexProvider } from './codeIndex/provider'
import { createCodeCounts } from './codeTool/codeCounts'
import { createCodeDesk } from './codeTool/codeDesk'
import { createCodeLender } from './codeTool/codeLoan'
import { takeSingleInstanceLock } from './singleInstance'
import { createClaudeSearch } from './search/claudeSearch'
import { createOutsideSearch, type OutsideSearch } from './search/outsideSearch'
import { createCodeWatch } from './testing/codeWatch'
import { createSaw, type SawDesk } from './testing/saw'
import { removeOldLooks } from './testing/fingerprint'
import { cleanPastedImages } from './sessions/pastedImages'
import { nodePtyFactory } from './sessions/pty'
import { createOpenElsewhere } from './sessions/openElsewhere'
import { createWhoIsIn } from './sessions/whoIsIn'
import { createPortLook, createPorts, isListening, worksIn } from './sessions/ports'
import { createTakeOver } from './sessions/takeOver'
import { createSessionManager, type SessionManager } from './sessions/sessionManager'
import { applyJiraToStore } from './jira/applySync'
import { createClaudeMoves } from './jira/claudeMoves'
import { clearJiraToken, defaultVault, loadJiraToken, saveJiraToken } from './jira/jiraCloud'
import { createIssueFor } from './jira/issueFor'
import { createIssueStore } from './jira/issueStore'
import { createConnectorWay } from './jira/issueWays'
import { createJiraMoves } from './jira/jiraMoves'
import { createNewIssues, type NewIssueService } from './jira/newIssues'
import { createOneCallRunner } from './claude/oneCall'
import { createNotes, type NoteService } from './slack/notes'
import { createReplies } from './slack/replies'
import { createReplyCalls } from './slack/replyCall'
import { fillJiraDescription } from './jira/fillDescription'
import { createJiraService, type JiraService } from './jira/jiraService'
import { mergeDuplicates } from './store/mergeDuplicates'
import { createTicketMaker } from './store/newTicket'
import { createSettingsWriter } from './store/settingsWriter'
import type { Ticket } from '@shared/ticket'
import type { Busy } from '@shared/whoLeads'
import { AWAY_NOTE, createTicketStore, UnreadableFileError } from './store/ticketStore'
import { createThemeStore } from './themes/themeStore'
import { createPlanDesk } from './plans/planDesk'
import { registerPlanIpc } from './plans/planIpc'
import { createBoardDesk, type BoardDesk } from './board/boardDesk'
import { registerBoardIpc } from './board/boardIpc'
import { createBoardPictures } from './board/boardPicture'
import { boardModel } from './board/boardModel'
import { createPeopleDesk, type PeopleDesk } from './people/peopleDesk'
import { registerPeopleIpc } from './people/peopleIpc'
import type { TerminalWay } from './diff/typist'
import { createSideDesk, type SideDesk } from './side/sideDesk'
import { registerSideIpc } from './side/sideIpc'
import { createSideMoves } from './side/sideMoves'
import { notKept, openUnsentFile } from './side/unsentFile'
import { claudePlansDir } from './plans/planOnDisk'
import { createQuestionDesk } from './questions/questionDesk'
import { registerQuestionIpc } from './questions/questionIpc'
import { createPromptPackStore } from './prompts/promptPackStore'
import { createAppRuns } from './usage/appRuns'
import { onClaudeUsage } from './usage/claude'
import { createCodexReader } from './usage/codex'
import { createUsageDesk } from './usage/desk'
import { createGoogleReader } from './usage/google'
import { createBranchDesk, type BranchDesk } from './git/branchNames'
import { registerBranchIpc } from './git/branchIpc'
import { onAppRun } from './usage/meter'
import { registerUsageIpc } from './usage/usageIpc'
import { trackedThreads } from './watcher/checkPrompt'
import { withFoundIssues } from './watcher/jiraFound'
import { createLeftAside } from './watcher/leftAside'
import { createGroupDesk, openGroupFile, type GroupDesk } from './watcher/slackGroupFinds'
import { registerSlackGroups } from './watcher/slackGroupIpc'
import { electronPresence } from './watcher/presence'
import { createOlderDays } from './watcher/olderDays'
import { createRunLog } from './watcher/runLog'
import { createCheckRunner, type CheckRunner } from './watcher/runner'
import { afterTeams, createTeamsCheck, type TeamsCheck } from './watcher/teamsCheck'
import { createTeamsReport } from './watcher/teamsReport'
import { createTeamsRunner, type TeamsRunner } from './watcher/teamsRun'
import { createKnownTools, createTeamsState } from './watcher/teamsState'
import { createTeamsView } from './watcher/teamsView'
import { createWatcher, type Watcher } from './watcher/watcher'
import { createWatcherState } from './watcher/watcherState'
import { createWatcherSwitch } from './watcher/watcherSwitch'
import { gated } from './windows/gate'
import { openPopoutFile } from './windows/popoutFile'
import { boundsFor } from './windows/bounds'
import { createOfTicket } from './windows/ofTicket'
import { createOwnPages } from './windows/ownPages'
import { createPopouts, type SmallWindow, type TicketWindow } from './windows/popouts'
import { createWindows, type AppWindow } from './windows/registry'
import { createStarts } from './windows/starts'
import { registerWindowIpc } from './windows/windowIpc'
import { createClaudeVersionWatch, withVersionChange } from './trust/claudeVersionWatch'

// Smoke, screenshot and end-to-end runs (never in a packaged app), and whether the watcher and the Jira poll may run.
const gates = launchGates(process.env, app.isPackaged)
const { smoke, devChecks } = gates
const id = identity(APP_NAME)

const rowBook = createRowBook()
const windows = createWindows(rowBook.rowOf)
const { sendAll } = windows
const showWindow = (): void => windows.app()?.show()

/** A window as the registry knows it. */
function asAppWindow(win: BrowserWindow): AppWindow {
  // Asked now: a window that is gone has no page to ask.
  const { id } = win.webContents
  return {
    id,
    isDestroyed: () => win.isDestroyed(),
    isFocused: () => win.isFocused(),
    canBeSeen: () => win.isVisible() && !win.isMinimized(),
    send: (channel, ...args) => win.webContents.send(channel, ...args),
    show() {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    },
    onMinimize(cb) {
      win.on('minimize', cb)
      // That comes only once the window lies in the Dock, and by the keyboard the next key can be faster.
      win.webContents.on('before-input-event', (_event, input) => isMinimize(input) && cb())
    }
  }
}

const devUrl = process.env['ELECTRON_RENDERER_URL']
const appUrl = devUrl ?? pathToFileURL(join(__dirname, '../renderer/index.html')).href

/** A window with the app's page. Electron opens it where it was, by its name, and brings it back from a screen that is gone. */
function openWindow(options: { name: string; title: string; width: number; height: number; minWidth?: number; minHeight?: number; x?: number; y?: number; show?: boolean }): BrowserWindow {
  const win = new BrowserWindow({
    ...options,
    windowStatePersistence: true,
    // macOS: the app draws its own title bar (styles/shell.css) with the traffic lights inset in it.
    ...(process.platform === 'darwin' && { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 12, y: 12 } }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // On Linux and Windows the spellchecker downloads its dictionaries from a Google CDN, so it is off there: the app
      // makes no network connections of its own by default (Settings → About). macOS uses its own spellchecker.
      spellcheck: process.platform === 'darwin'
    }
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // Only the app's own page may load; links and redirects go nowhere.
  const blockForeign = (event: { preventDefault(): void }, url: string): void => {
    if (!isOwnPage(url, appUrl, devUrl)) event.preventDefault()
  }
  win.webContents.on('will-navigate', blockForeign)
  win.webContents.on('will-redirect', blockForeign)
  win.webContents.on('before-input-event', (event, input) => isHeldClose(input) && event.preventDefault())
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  return win
}

/** The sizes at first. A small window is as wide as a column wants to be, and never narrower than one can be (60 characters of the default font); a page is as wide as in the app. */
const SIZES = { ticket: { width: 1100, height: 800, minWidth: 760, minHeight: 480 }, chat: { width: 560, height: 640, minWidth: 501, minHeight: 240 }, graph: { width: 1100, height: 780, minWidth: 900, minHeight: 420 }, board: { width: 1280, height: 820, minWidth: 420, minHeight: 420 }, side: { width: 560, height: 720, minWidth: 380, minHeight: 360 } }

function openTicketWindow({ kind, place, title, isBehind }: { kind: keyof typeof SIZES; place: number; title: string; isBehind: boolean }, made?: (win: BrowserWindow) => void): SmallWindow {
  const size = SIZES[kind]
  // The first time in this place: on the screen where the user is, one step from the next, or three would look like one.
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const step = (place - 1) * 36
  const [x, y] = [Math.round(workArea.x + (workArea.width - size.width) / 2) + step, Math.round(workArea.y + Math.max(0, workArea.height - size.height) / 2) + step]
  const win = openWindow({ name: `${kind}-${place}`, title, ...size, x, y, show: !isBehind })
  made?.(win)
  if (isBehind) win.showInactive()
  // Its page has the title of the app.
  win.on('page-title-updated', (event) => event.preventDefault())
  return {
    ...asAppWindow(win),
    close: () => win.close(),
    destroy: () => win.destroy(),
    setOnTop: (isOnTop) => win.setAlwaysOnTop(isOnTop),
    onClose: (cb) => void win.on('close', cb),
    onLost(cb) {
      win.webContents.on('render-process-gone', cb)
      // -3: one load that another one took the place of.
      win.webContents.on('did-fail-load', (_event, code, _what, _url, isMainFrame) => isMainFrame && code !== -3 && cb())
      win.on('closed', cb)
    }
  }
}

/** One that holds a ticket: it shows its terminal alone or all of it, each with a size of its own. Electron keeps one size, by the name, which goes by the place. */
function openHolder({ face, ...o }: { face: Face; place: number; title: string; isBehind: boolean }): TicketWindow {
  let win!: BrowserWindow
  const small = openTicketWindow({ kind: 'chat', ...o }, (w) => void (win = w))
  const its = (f: Face): (typeof SIZES)['ticket'] => SIZES[f === 'ticket' ? 'ticket' : 'chat']
  win.setMinimumSize(its(face).minWidth, its(face).minHeight)
  return {
    ...small,
    size: () => win.getNormalBounds(),
    reshape(next, size) {
      const { width, height, minWidth, minHeight } = its(next)
      win.setMinimumSize(minWidth, minHeight)
      // One that fills the screen has all the room there is.
      if (win.isFullScreen()) return
      const now = win.getNormalBounds()
      const min = { width: minWidth, height: minHeight }
      win.setBounds(boundsFor(now, size === 'first' ? { width, height } : (size ?? now), min, screen.getDisplayMatching(now).workArea))
    }
  }
}

async function main(): Promise<void> {
  // First of all, and before anything that waits: Electron names the data folder and the Keychain item after the app before it is ready.
  // Smoke runs have a throwaway folder, for Chromium's caches too.
  chooseDataFolder(app, smoke || devChecks ? mkdtempSync(join(tmpdir(), 'td-smoke-')) : undefined)
  // A second copy on the same data folder stops here, before it opens the store or the watcher.
  if (!takeSingleInstanceLock(app, showWindow)) return
  await app.whenReady()
  // Only after ready, as the item in the Keychain can have the old name (identity.ts): with another one a saved Jira token is unreadable.
  app.setName(id.name)
  // Packaged builds carry the icon in the bundle; in development the Dock would show Electron's.
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(nativeImage.createFromPath(join(__dirname, '../../resources/icon.png')))

  allowFontsAlone(session.defaultSession, (url) => isOwnPage(url, appUrl, devUrl))

  const root = await appDataRoot()
  const rawStore = createTicketStore(root)
  // The folders that the user has made. First, as of two tickets that become one the folder counts that is still there.
  const folders = await openFolderDesk({
    file: join(root, 'folders.json'),
    now: () => Date.now(),
    newId: () => `own-${randomUUID()}`,
    tickets: async () => {
      const { tickets, unread } = await rawStore.listWithUnread()
      return unread.length > 0 ? undefined : visibleTickets(tickets)
    },
    onChanged: (all) => windows.app()?.send(IPC.foldersOnChanged, all),
    onError: (err) => {
      if (err instanceof UnreadableFileError) rawStore.note(`${err.message} Your own folders are not shown.`)
      else console.error('Folders', err)
    }
  })
  // Before the window, the server, the watcher and the Jira poll: nothing else may write a ticket while the folder is copied.
  await mergeDuplicates(rawStore, Date.now(), { isFolderThere: folders.isThere }).catch((err: unknown) => console.error('Duplicate tickets were not merged', err))
  rowBook.load(await rawStore.listAll())
  const hasRow = (id: string): boolean => rowBook.rowOf(id) === id

  // Needs-you alerts (spec §5.8). Every broadcast below also feeds them, so events, ticket changes and the running list all reach them.
  // A settings.json that cannot be read never stops the app: these defaults stand in, the watcher stays off below, and
  // the store's notice says so in Settings.
  const savedSettings = await rawStore.readSettings().catch(() => undefined)
  let notifications: NotificationSettings = (savedSettings ?? defaultSettings).notifications
  const holder = createNotificationHolder()
  const presence = electronPresence()
  let isQuitting = (): boolean => false
  const popoutFile = await openPopoutFile(root, (err) => {
    if (err instanceof UnreadableFileError) rawStore.note(err.message)
    else console.error('The small windows were not kept', err)
  })
  const unsentFile = await openUnsentFile(root, (err) => {
    if (err instanceof UnreadableFileError) rawStore.note(notKept(err))
    else console.error('What was typed in a small window was not kept', err)
  })
  // Whose something is that a small window names. By ticket the pull request that it was given last (diffDesk.ts).
  const pullsShown = new Map<string, string>()
  const ownPulls = new Map<string, OwnPull>()
  const ofTicket = createOfTicket({ ticket: async (id) => rowIn(await rawStore.listAll(), id), isOwnFile: createIsOwnFile(() => rawStore.list()), shownBy: pullsShown })
  // What was typed and not sent goes along when a page changes windows. Before the windows, which take what was kept of the last time.
  const sideMoves = createSideMoves({
    tell: (ticketId, pageId) => windows.page(pageId)?.send(IPC.sideOnWaiting, ticketId),
    wasAsked: async (ticketId, id) => (await late.side?.wasAsked(ticketId, id)) === true,
    isOwnPlace: ofTicket.isOwnPlace,
    kept: unsentFile.kept,
    onReplies: unsentFile.save
  })
  const popouts = createPopouts({
    windows,
    openWindow: openHolder,
    sizes: popoutFile.sizes,
    moves: {
      opened: (ticketId, pageId) => sideMoves.opened(pageId, ticketId, 'ticket'),
      began: (pageId) => void sideMoves.began(pageId),
      left: sideMoves.left,
      gone: (pageId) => void sideMoves.gone(pageId)
    },
    ticket: (id) => rawStore.get(id),
    hasRow,
    isRunning: (id) => late.sessions?.isRunning(id) ?? false,
    isQuitting: () => isQuitting(),
    save: popoutFile.save,
    tell: windows.tellPage
  })
  const ownPages = createOwnPages({
    windows,
    openWindow: ({ page, ...o }) => openTicketWindow({ kind: page, isBehind: false, ...o }),
    ticket: (id) => rawStore.get(id),
    hasRow,
    isQuitting: () => isQuitting(),
    wentAway: popouts.wentAway,
    moves: {
      opened: ({ ticketId, page }, pageId) => page === 'side' && sideMoves.opened(pageId, ticketId),
      began: (pageId) => void sideMoves.began(pageId),
      left: sideMoves.left,
      gone: (pageId) => void sideMoves.gone(pageId)
    },
    tell: windows.tellPage
  })
  const alerts = createAlertService({
    notify: createNotifier({
      isSupported: () => Notification.isSupported(),
      holder,
      create: (o) => {
        const n = new Notification(o)
        return {
          on: (event, cb) => {
            if (event === 'click') n.on('click', cb)
            else n.on('close', cb)
          },
          show: () => n.show()
        }
      },
      showWindow,
      // A message stands on the page of its ticket, and what Claude does in its terminal.
      showOwn: (ticketId, kind) => (kind === 'new' ? popouts.showPage(ticketId, { part: 'messages' }) : popouts.show(ticketId)),
      send: (channel, ...args) => windows.app()?.send(channel, ...args)
    }),
    glow: windows.notices,
    front: () => windows.notices([], true),
    beep: () => shell.beep(),
    // app.setBadgeCount: the Dock on macOS, launchers that support it on Linux. Windows has no such API, so it does nothing there.
    setBadge: (n) => {
      if (process.platform !== 'darwin' && process.platform !== 'linux') return
      try {
        app.setBadgeCount(n)
      } catch {
        // A badge is a nicety: never let it break event handling.
      }
    },
    rowOf: rowBook.rowOf,
    isInFront: (ticketId, kind) => isInFront(BrowserWindow.getAllWindows(), presence) && (ticketId === undefined || windows.isShown(ticketId, kind)),
    settings: () => notifications
  })
  // A window can get the focus while the screen is locked, and unlocking gives it no new one. The service looks at both.
  app.on('browser-window-focus', () => alerts.onFront())
  presence.onResume(() => alerts.onFront())
  // The window keeps the focus behind a locked screen, and nothing else would tell it that nobody looks any more.
  powerMonitor.on('lock-screen', () => sendAll(IPC.systemOnNotices, [], false))
  // Main hears of the work from the hooks and the processes themselves, so what the window does is no part of it.
  const keepAwake = createKeepAwake({
    // Not 'prevent-display-sleep': the screen may turn off.
    start: () => powerSaveBlocker.start('prevent-app-suspension'),
    stop: (id) => powerSaveBlocker.stop(id),
    setTimer: (fn, ms) => {
      const t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    },
    onChange: (active) => sendAll(IPC.systemOnKeepingAwake, active),
    onError: (err) => console.error('The Mac could not be kept awake', err)
  })
  keepAwake.setEnabled((savedSettings ?? defaultSettings).keepAwake)
  const alertFeedRef: { feed?: ReturnType<typeof createAlertFeed> } = {}
  const alertTap = createAlertTap({ onEvent: (id, e) => alertFeedRef.feed?.onEvent(id, e) ?? Promise.resolve() }, alerts)
  // The parts that others need before they exist: the server and the session manager have the port, the settings the watcher, a quit the window.
  const late: { matches?: MatchDesk; groups?: GroupDesk; sessions?: SessionManager; runner?: CheckRunner; watcher?: Watcher; teamsRunner?: TeamsRunner; teams?: TeamsCheck; search?: OutsideSearch; newIssues?: NewIssueService; jira?: JiraService; notes?: NoteService; side?: SideDesk; board?: BoardDesk; people?: PeopleDesk; done?: DoneDesk; same?: SameDesk; saw?: SawDesk; meetings?: MeetingDesk; window?: BrowserWindow; branches?: BranchDesk } = {}
  const broadcast = (channel: string, ...args: unknown[]): void => {
    // A check can note something on it meanwhile. It is told of once its issue or its note is there, or in doubt.
    if (channel === IPC.ticketsOnChanged && [late.newIssues, late.notes].some((made) => made?.isMaking((args[0] as Ticket).id))) return
    if (channel === IPC.terminalOnData) return windows.output(...(args as [string, string, number]))
    if (channel === IPC.terminalOnRunningChanged) windows.running(args[0] as string[])
    if (channel === IPC.ticketsOnChanged) {
      rowBook.heard(args[0] as Ticket)
      for (const w of [popouts, ownPages]) w.onTicket(args[0] as Ticket)
      late.side?.onTicket(args[0] as Ticket)
      late.board?.onTicket(args[0] as Ticket)
      late.people?.onTicket(args[0] as Ticket)
      late.same?.onTicket(args[0] as Ticket)
      late.matches?.onTicket()
      late.groups?.onTicket()
      late.done?.onTicket(args[0] as Ticket)
    }
    if (channel === IPC.eventsOnEvent) late.same?.onEvent(...(args as [string, TdEvent]))
    sendAll(channel, ...args)
    alertTap(channel, args)
  }
  // Every event appended through this store, including the session manager's, is also broadcast.
  const store = withEventBroadcast(rawStore, broadcast)
  /** The app ends, and all that it runs has been stopped. */
  let isStopped = false
  // The one writer of settings.json (final review I2): the window's patches, the watcher switch and the pack turn-off.
  const settings = createSettingsWriter({
    store: rawStore,
    onSaved: (saved) => {
      // The last word of a window that is gone: nothing listens any more, and nothing is to begin.
      if (isStopped) return
      notifications = saved.notifications
      alerts.refresh()
      keepAwake.setEnabled(saved.keepAwake)
      late.watcher?.settingsSaved(saved)
      late.teams?.settingsSaved(saved)
      late.search?.settingsSaved(saved)
      late.meetings?.settingsSaved(saved)
      late.matches?.settingsSaved()
      void late.branches?.added(saved.repos.map((r) => r.path))
      void late.groups?.settingsSaved(saved).catch((err: unknown) => console.error('Slack groups', err))
      sendAll(IPC.settingsOnSaved, saved)
    }
  })
  alertFeedRef.feed = createAlertFeed({ store: rawStore, service: alerts, onStatus: keepAwake.onStatus })
  const now = (): number => Date.now()
  // Only at launch, and only the old ones: Claude Code may still read an image after a quit and a Resume.
  const pastedDir = join(root, 'pasted')
  void cleanPastedImages(pastedDir, now())
  void removeOldLooks()

  const tools = createToolHandlers({
    store,
    // Each watcher check is its own `claude -p` run with its own token; only those may report.
    isWatcherSession: (id) => late.runner?.isRunSession(id) ?? false,
    now,
    isRunning: (id) => late.sessions?.isRunning(id) ?? false,
    isFolderThere: folders.isThere,
    onTicketChanged: (t) => broadcast(IPC.ticketsOnChanged, t),
    mentionIds: (id) => late.runner?.mentionIds(id) ?? { users: [], groups: [] },
    apps: (id) => late.runner?.apps(id),
    aside: createLeftAside({ file: join(root, 'left-out.json'), onError: (err) => (err instanceof UnreadableFileError ? rawStore.note(err.message) : console.error('What was left out', err)) }),
    // Only a check of Teams has it, and only while it runs: that is what lets it report, and it can report nothing else.
    teamsFound: (id) => late.teamsRunner?.found(id),
    onReopened: (t, issue) => alerts.onReopened(t.id, issue.id === t.id ? undefined : issue.key),
    codeNow: async (id) => late.saw?.codeNow(id),
    onSlackAsk: (t, _change, thread, of) => alerts.onSlackAsk(slackAsk(t, thread, of)),
    onGroupAsk: (t) => alerts.onGroupAsk(t.id)
  })
  const hasQuestion = async (id: string): Promise<boolean> => openQuestions(await rawStore.readEvents(id)).length > 0
  const plans = createPlanDesk({
    root,
    claudePlans: claudePlansDir(),
    ticket: (id) => rawStore.get(id),
    onChanged: (plan) => sendAll(IPC.plansOnChanged, plan),
    paste: (id, text) => late.sessions?.paste(id, text) ?? 'not-running',
    hasQuestion,
    now,
    onError: (err) => {
      if (err instanceof UnreadableFileError) rawStore.note(err.message)
      else console.error('Plans', err)
    }
  })
  const starts = createStarts({ windows, now, lookAtFolder: async (id) => late.sessions?.lookAtFolder(id) })
  const ipc = starts.through(gated(ipcMain, windows, { ...(!app.isPackaged && { debug: (m: string) => console.warn(m) }), ...ofTicket }))
  ipc.handle(IPC.ticketsStarting, () => starts.all())
  registerWindowIpc({ ipcMain, windows, popouts, ownPages })
  registerPlanIpc({ ipcMain: ipc, desk: plans, store: rawStore })
  // What is left of the limits. A test run looks for no other provider, or it would start the user's own Codex.
  const isFile = (p: string): Promise<boolean> => stat(p).then((s) => s.isFile(), () => false)
  const findProvider = async (name: string): Promise<string | null> => (smoke || devChecks ? null : findBinary(name, { pathVar: process.env['PATH'], home: homedir(), exists: isFile }))
  const usage = createUsageDesk({
    file: join(root, 'usage.json'),
    readers: [createCodexReader({ find: () => findProvider('codex'), cwd: join(root, 'usage-runs'), env: programEnv(), version: app.getVersion(), now }), createGoogleReader({ find: () => findProvider('agy') })],
    whoLooks: () => whoLooks(BrowserWindow.getAllWindows(), presence),
    now,
    setTimer: (fn, ms) => {
      const t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    },
    onChanged: (all) => windows.app()?.send(IPC.usageOnChanged, all),
    onError: (err) => {
      if (err instanceof UnreadableFileError) rawStore.note(err.message)
      else console.error('Usage', err)
    }
  })
  const appRuns = createAppRuns({ file: join(root, 'app-usage.jsonl'), now, onError: (err) => console.error('Usage of the app', err) })
  registerUsageIpc({ ipcMain: ipc, desk: usage, appRuns })
  // How each repo's branches are named: local reads of git only, behind whoever asks.
  const branchNames = createBranchDesk({
    file: join(root, 'branch-forms.json'),
    now,
    tickets: () => rawStore.listAll(),
    repos: async () => [...(await rawStore.readSettings()).repos.map((r) => r.path), ...(await rawStore.listAll()).flatMap((t) => (t.repoPath ? [t.repoPath] : []))],
    onChanged: (all) => windows.app()?.send(IPC.branchOnChanged, all)
  })
  registerBranchIpc({ ipcMain: ipc, desk: branchNames })
  late.branches = branchNames
  onClaudeUsage(usage.heard)
  onAppRun(appRuns.add)
  // An unlock gives a window that had the focus no new one.
  app.on('browser-window-focus', usage.front)
  presence.onResume(usage.front)
  const codeWatch = createCodeWatch({
    ticket: (id) => store.get(id),
    append: (id, e) => store.appendEvent(id, e),
    now,
    tellsFailures: async () => (await claude.info()).caps?.extendedHookEvents === true
  })
  // What stands behind "done", as the app sees it itself. A pull request is that which the user has read: nothing is asked for this alone.
  const saw = createSaw({ ticket: (id) => rawStore.get(id), summary: (id) => rawStore.readSummary(id), look: codeWatch.look, pull: (id) => ownPulls.get(id), wantsNotes: tools.wantsNotes, now })
  late.saw = saw
  // How full Claude's memory is, and what it knew before it was shortened. It reads Claude Code's files and writes only in the ticket's folder.
  const memory = createMemoryDesk({
    projects: claudeProjectsDir(),
    claudeDir: claudeConfigDir(),
    env: process.env,
    organisation: organisationOf(process.env['USER'] ?? ''),
    ticket: (id) => rawStore.get(id),
    store: rawStore,
    onChanged: (m) => windows.sendTicket(m.ticketId, IPC.memoryOnChanged, m),
    tell: (id, message) => windows.sendTicket(id, IPC.systemOnNotice, id, message),
    onError: (err) => {
      if (err instanceof UnreadableFileError) rawStore.note(err.message)
      else console.error("Claude's memory", err)
    },
    now
  })
  registerMemoryIpc({ ipcMain: ipc, desk: memory })
  // Other tickets at work that change a file of this one. It only reads, and a look leaves nothing in the repo.
  const same = createSameDesk({
    ticket: (id) => rawStore.get(id),
    tickets: () => rawStore.list(),
    readPairs: createPairReader({ onError: (err) => console.error('Tickets in one file', err) }),
    readAway: async (id) => (await rawStore.readNote(id, AWAY_NOTE))?.away ?? [],
    saveAway: async (id, add) => void (await rawStore.updateNote(id, AWAY_NOTE, (before) => ({ ...before, away: add(before?.away ?? []) }))),
    onChanged: (known) => windows.sendTicket(known.ticketId, IPC.sameFileOnChanged, known),
    onError: (err) => console.error('Tickets in one file', err)
  })
  late.same = same
  registerSame({ ipcMain: ipc, desk: same, openInApp: popouts.openOther })
  // A join ends only a session that runs, and an answer beside Why / Impact with it.
  const busy = (id: string): readonly Busy[] => [...(late.sessions?.busy(id) ?? []), ...(late.sessions?.isRunning(id) && late.side?.isAnswering(id) ? (['side'] as const) : [])]
  const work = createWorkDesk({ root, store: rawStore, busy })
  const joinDesk = createJoinDesk({
    store,
    isRunning: (id) => late.sessions?.isRunning(id) ?? false,
    onTicketChanged: (t) => broadcast(IPC.ticketsOnChanged, t),
    now,
    sessions: {
      inTheWay: (id) => late.sessions?.inTheWay(id),
      paste: (id, text) => late.sessions?.paste(id, text) ?? 'not-running',
      busy,
      // As "Mark done" does it. The folder, the branch and the conversation stay.
      end: (id) => {
        late.sessions?.stop(id)
        void late.side?.leave(id)
      }
    },
    work,
    describe: (id) => fillJiraDescription({ store, jira: late.jira }, id),
    keepFolders: (ids) => ids.forEach((id) => late.done?.keep(id)),
    onApart: (ids) => void late.matches?.takenApart(ids)
  })
  registerJoined({ ipcMain: ipc, desk: joinDesk })
  registerBesides({
    ipcMain: ipc,
    desk: createBesideDesk({
      store,
      isRunning: (id) => late.sessions?.isRunning(id) ?? false,
      onTicketChanged: (t) => broadcast(IPC.ticketsOnChanged, t),
      now,
      sessions: { inTheWay: (id) => late.sessions?.inTheWay(id), paste: (id, text) => late.sessions?.paste(id, text) ?? 'not-running' },
      work,
      onApart: (ids) => void late.matches?.takenApart(ids)
    })
  })
  registerFolders({ ipcMain: ipc, desk: folders, store, onTicketChanged: (t) => broadcast(IPC.ticketsOnChanged, t) })
  const recordEvent = createEventHandler({
    store,
    codeWatch,
    sessions: {
      followSession: (id, e) => late.sessions?.followSession(id, e) ?? Promise.resolve(),
      noteWork: (id) => late.sessions?.noteWork(id) ?? Promise.resolve()
    }
  })
  const questions = createQuestionDesk({
    ticket: (id) => rawStore.get(id),
    onChanged: (id, held) => windows.app()?.send(IPC.questionsOnChanged, id, held),
    onAnswered: (id, e) => void recordEvent(e, id),
    onRanAnyway: (id, words) => windows.sendTicket(id, IPC.systemOnNotice, id, words),
    now,
    onError: (err) => console.error('Questions', err)
  })
  registerQuestionIpc({ ipcMain: ipc, desk: questions })
  // Its process starts with the first question, never before one.
  const codeIndex = createIndexClient({ processFile: join(__dirname, 'codeIndex.js'), grammars: [join(__dirname, 'grammars')] })
  const code = createCodeDesk({
    tell: (ask) => codeIndex.ask('tell', ask),
    isOn: () => store.readSettings().then((s) => s.codeTool),
    onError: (err) => console.error('Code index', err)
  })
  const codeCounts = createCodeCounts((line) => console.log(line))
  const server = await startEventServer({
    onEvent: (e, id, body) => {
      const looked = recordEvent(e, id, body)
      plans.onEvent(id, e)
      late.side?.onEvent(id, e)
      late.board?.onEvent(id, e)
      late.people?.onEvent(id, e)
      questions.onEvent(id, e)
      memory.onEvent(id, e, body)
      if (e.kind === 'tool-end') codeCounts.onCall(id, body)
      else if (e.kind === 'turn-stop') codeCounts.onTurn(id)
      return looked
    },
    contextFor: (e, id) => late.sessions?.contextFor(id, e),
    onPlan: plans.present,
    onQuestion: questions.hold,
    tools: { ...withFoundIssues(tools, (id) => late.runner?.found(id)), askCode: (of, ask) => code.ask(of.folder, ask, of.repo) }
  })
  // For the runs beside the sessions, which have neither the plugin nor a token of a ticket.
  const lendCode = createCodeLender({ dir: join(root, 'code-tool'), server, isOffered: code.isOffered, onError: (err) => console.error('Code index', err) })
  // The session manager rewrites it before every launch, so each one posts to this launch's port.
  const pluginDir = join(root, 'plugin')

  // A Claude Code update is noticed (state.json keeps the last version) and shown after the window loads, never forced.
  const claudeInfo = createClaudeInfo({
    findBinary: async () =>
      findClaudeBinary({
        // Without settings it looks in the usual places; "not installed" would be the wrong problem to show.
        override: await store.readSettings().then((s) => s.claudeBinary, () => undefined),
        env: process.env,
        home: homedir(),
        exists: isFile
      }),
    getVersion: (binary) => getClaudeVersion(binary),
    detect: detectCapabilities,
    now
  })
  const claude = withVersionChange(
    claudeInfo,
    createClaudeVersionWatch({ file: join(root, 'state.json') }),
    // An app-wide notice (no ticket id): the window shows it as a toast. Before the window loads, it pulls it instead.
    (message) => sendAll(IPC.systemOnNotice, '', `${message}.`)
  )

  const caps = async (): Promise<Capabilities> => {
    const { caps: found } = await claude.info()
    if (!found) throw new Error('Claude Code is not usable')
    return found
  }

  // Prompt packs (spec §5.9): checked again each time a session starts, as well as in Settings.
  const promptPacks = createPromptPackStore(join(root, 'prompt-packs'))

  // Claude Code's own list of its sessions: read before each Resume, and for "New ticket" when the user asks for it.
  const listSessions = createSessionLister({ claude: () => claude.info(), cwd: join(root, 'session-list') })
  // Git, Claude Code and the sign-in, for the first screen and Settings. It only looks.
  registerSetupIpc({ ipcMain: ipc, look: createSetupCheck({ claude, platform: process.platform, home: homedir(), cwd: join(root, 'session-list'), isHeld: smoke || devChecks }), copy: (text) => clipboard.writeText(text) })
  const manager = createSessionManager({
    store,
    handover: work.handover,
    pty: nodePtyFactory,
    claudeBinary: async () => (await claude.info()).binary,
    caps,
    server: { port: server.port, registerSession: server.registerSession, revokeSession: server.revokeSession },
    pluginDir,
    promptsDir: join(root, 'prompts'),
    promptPacks,
    openElsewhere: createOpenElsewhere({ list: listSessions }),
    offersCode: code.isOffered,
    branchesOf: (repo) => branchNames.of(repo),
    ports: createPorts({ store, isListening, worksIn }),
    now,
    debug: app.isPackaged ? undefined : (m) => console.warn(m)
  })
  late.sessions = manager
  manager.onRunningChanged(keepAwake.onRunning)
  manager.onRunningChanged(plans.onRunning)
  manager.onRunningChanged(questions.onRunning)
  manager.onTyped(questions.onTyped)
  manager.onRunningChanged(memory.onRunning)
  manager.onRunningChanged(codeCounts.onRunning)

  // Beside Why / Impact: it branches off a ticket's session, reads and answers. Its token opens the tool `code` alone, so no event of it is ever heard.
  const side = createSideDesk({
    root,
    promptFile: join(root, 'side-prompt.md'),
    lendCode,
    projects: claudeProjectsDir(),
    claude: () => claude.info(true),
    ticket: (id) => rawStore.get(id),
    events: (id) => rawStore.readEvents(id),
    inTheWay: manager.inTheWay,
    paste: manager.paste,
    onChanged: (chat) => windows.sendPart('side', chat.ticketId, IPC.sideOnChanged, chat),
    onWords: (words) => windows.sendPart('side', words.ticketId, IPC.sideOnWords, words),
    tell: (id, message) => windows.sendTicket(id, IPC.systemOnNotice, id, message),
    onError: (err) => {
      if (err instanceof UnreadableFileError) rawStore.note(err.message)
      else console.error('Side conversation', err)
    },
    log: (message) => console.log(message),
    now
  })
  late.side = side
  registerSideIpc({ ipcMain: ipc, direct: ipcMain, desk: side, moves: sideMoves, show: (ticketId) => ownPages.show(ticketId, 'side') })
  // The service board: a run of its own, which knows nothing of the session, reads in the ticket's folder and gives one answer. Its token is as that one.
  const board = createBoardDesk({
    root,
    promptFile: join(root, 'board-prompt.md'),
    lendCode,
    claude: () => claude.info(true),
    ticket: (id) => rawStore.get(id),
    summary: (id) => rawStore.readSummary(id),
    look: codeWatch.look,
    // Of the folder as it is, as the board reads its lines there.
    graph: (folder) => codeIndex.ask('graph', { dir: folder }),
    model: boardModel(process.env, app.isPackaged),
    onChanged: (id, state) => windows.sendPart('board', id, IPC.boardOnChanged, id, state),
    tell: (id, message) => windows.sendTicket(id, IPC.systemOnNotice, id, message),
    onError: (err) => {
      if (err instanceof UnreadableFileError) rawStore.note(err.message)
      else console.error('Service board', err)
    },
    log: (message) => console.log(message),
    now
  })
  late.board = board
  const pictures = createBoardPictures({
    pageOf: (id) => webContents.fromId(id),
    readPicture: (bytes) => {
      const image = nativeImage.createFromBuffer(bytes)
      return image.isEmpty() ? undefined : image.toPNG()
    },
    write: (png) => clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
  })
  registerBoardIpc({ ipcMain: ipc, desk: board, pictures })
  // "What people get", in the Changes tab: the same kind of run, and its drafts go the way of the comments there.
  const terminal: TerminalWay = { isRunning: (id) => late.sessions?.isRunning(id) ?? false, paste: (id, text) => late.sessions?.paste(id, text) ?? 'not-running', hasQuestion }
  const people = createPeopleDesk({
    root,
    promptFile: join(root, 'people-prompt.md'),
    claude: () => claude.info(true),
    ticket: (id) => rawStore.get(id),
    summary: (id) => rawStore.readSummary(id),
    look: codeWatch.look,
    terminal,
    onChanged: (id, state) => windows.sendTicket(id, IPC.peopleOnChanged, id, state),
    tell: (id, message) => windows.sendTicket(id, IPC.systemOnNotice, id, message),
    onError: (err) => {
      if (err instanceof UnreadableFileError) rawStore.note(err.message)
      else console.error('What people get', err)
    },
    log: (message) => console.log(message),
    now
  })
  late.people = people
  registerPeopleIpc({ ipcMain: ipc, desk: people })

  const watcherState = createWatcherState(join(root, 'watcher-state.json'))
  const runner = createCheckRunner({
    claudeBinary: async () => (await claude.info()).binary,
    caps,
    server: { port: server.port, registerSession: server.registerSession, registerGuard: server.registerGuard, revokeSession: server.revokeSession },
    pluginDir: join(root, 'watcher-plugin'),
    promptFile: join(root, 'watcher-prompt.md'),
    cwd: join(root, 'watcher'),
    state: watcherState,
    putIn: {
      report: (item, run) => tools.addToInbox(item, { sessionId: run }, true),
      // Not over `withFoundIssues`: the app has read this list from Jira's own answers.
      list: (list, run) => tools.syncJira(list, { sessionId: run }, true)
    },
    finishReports: tools.finishReports,
    appVersion: app.getVersion(),
    toGroups: async (work, news) => late.groups?.heard(work, news),
    now
  })
  late.runner = runner
  const runLog = createRunLog({ file: join(root, 'watcher-log.jsonl'), onError: (err) => console.error('Watcher log', err) })
  await runLog.load()
  const { beganAt, older } = await watcherState.read()
  const lastFinished = runLog.lastSuccessAt()
  const lastJiraSyncAt = runLog.lastJiraSyncAt()
  const lastBeganAt = runLog.lastBeganAt(beganAt, now())
  // Without what a failed write was to keep, a start of the app only makes a check too soon, or offers no older days.
  const onStateError = (err: unknown): void => console.error('Watcher state', err)
  // Optional direct Jira: with a token saved it polls Jira itself and the watcher's check skips Jira.
  const jira = createJiraService({
    storage: {
      load: async () => loadJiraToken(await defaultVault()),
      save: async (c) => saveJiraToken(c, await defaultVault()),
      clear: async () => clearJiraToken(await defaultVault())
    },
    settings: () => store.readSettings(),
    presence,
    apply: async (input) => {
      const site = (await jira.credentials())?.site
      return applyJiraToStore(store, input, {
        now,
        isRunning: (id) => late.sessions?.isRunning(id) ?? false,
        isFolderThere: folders.isThere,
        onTicketChanged: (t) => broadcast(IPC.ticketsOnChanged, t),
        onReopened: (t, issue) => alerts.onReopened(t.id, issue.id === t.id ? undefined : issue.key),
        ...(site !== undefined && { site })
      })
    },
    now,
    setTimer: (fn, ms) => {
      const t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    }
  })
  late.jira = jira
  const jiraMoves = createJiraMoves({
    store,
    credentials: jira.credentials,
    // Without a token: a background run with the user's own Jira connector. Its token opens the guard and nothing else.
    claude: createClaudeMoves({
      claudeBinary: async () => (await claude.info()).binary,
      caps,
      server: { port: server.port, registerGuard: server.registerGuard, revokeSession: server.revokeSession },
      pluginDir: join(root, 'jira-plugin'),
      cwd: join(root, 'jira-runs'),
      knownTools: async () => (await watcherState.read()).tools,
      settings: () => store.readSettings(),
      now
    }),
    isOnline: presence.isOnline,
    now,
    onTicketChanged: (t) => broadcast(IPC.ticketsOnChanged, t)
  })
  // An answer in Slack or a note to oneself, on the user's click: a run of its own that can make that one call.
  const slackCalls = createReplyCalls({
    runner: createOneCallRunner({
      claudeBinary: async () => (await claude.info()).binary,
      caps,
      server: { port: server.port, registerGuard: server.registerGuard, revokeSession: server.revokeSession },
      kind: 'reply',
      pluginDir: join(root, 'reply-plugin'),
      cwd: join(root, 'reply-runs'),
      now
    }),
    settings: () => store.readSettings(),
    knownTools: async () => (await watcherState.read()).tools,
    seen: async () => (await watcherState.read()).replyTools,
    saw: watcherState.setReplyTools,
    self: async () => (await watcherState.read()).self,
    keepSelf: watcherState.setSelf,
    now
  })
  const makeTicket = createTicketMaker({ store, now })
  const notes = createNotes({ store, makeTicket, calls: slackCalls, isOnline: presence.isOnline, now, onTicketChanged: (t) => broadcast(IPC.ticketsOnChanged, t) })
  late.notes = notes
  const takeOver = createTakeOver({ list: listSessions, store, makeTicket, appPids: manager.pids, now })
  // A new issue in Jira, on the user's click: with his token, or a run of its own for each call of his connector.
  const newIssues = createNewIssues({
    store,
    makeTicket,
    kept: createIssueStore(join(root, 'new-issue.json'), now),
    credentials: jira.credentials,
    connector: createConnectorWay({
      runner: createOneCallRunner({
        claudeBinary: async () => (await claude.info()).binary,
        caps,
        server: { port: server.port, registerGuard: server.registerGuard, revokeSession: server.revokeSession },
        kind: 'issue',
        pluginDir: join(root, 'issue-plugin'),
        cwd: join(root, 'issue-runs'),
        now,
        // A field can have hundreds of options. The run ends with that answer, so no model reads it.
        env: { ...process.env, MAX_MCP_OUTPUT_TOKENS: '60000' }
      }),
      settings: () => store.readSettings(),
      knownTools: async () => (await watcherState.read()).tools
    }),
    hooks: { now, isRunning: (id) => late.sessions?.isRunning(id) ?? false, isFolderThere: folders.isThere, onTicketChanged: (t) => broadcast(IPC.ticketsOnChanged, t) },
    isOnline: presence.isOnline,
    now
  })
  late.newIssues = newIssues
  const issueFor = createIssueFor({ store, issues: newIssues, join: joinDesk.join })
  // The only place where the real one is looked for.
  const gh = createGh(() => findBinary('gh', { pathVar: process.env['PATH'], home: homedir(), exists: (p) => stat(p).then((s) => s.isFile(), () => false) }))
  const ghHosts = createGhHosts(gh)
  /** Pull requests to which a review is on its way. */
  const sendingReviews = new Set<string>()
  const replies = createReplies({
    store,
    calls: slackCalls,
    isOnline: presence.isOnline,
    now,
    onTicketChanged: (t) => broadcast(IPC.ticketsOnChanged, t),
    onGoing: (all) => sendAll(IPC.slackReplyOnGoing, all),
    onOver: (over) => {
      if (over.isSent) sideMoves.sent(over)
      sendAll(IPC.slackReplyOnOver, over)
    },
    // The way of every report, in turn with them. That the user wrote it is said by its mark, so nobody has to be looked for.
    addOwn: (item) => tools.addFound(item, { users: [], groups: [] })
  })
  const search = createOutsideSearch({
    settings: () => store.readSettings(),
    state: watcherState.read,
    credentials: jira.credentials,
    tickets: () => store.listAll(),
    isOnline: presence.isOnline,
    now,
    claude: createClaudeSearch({
      claudeBinary: async () => (await claude.info()).binary,
      known: claudeInfo.known,
      caps,
      server: { port: server.port, registerGuard: server.registerGuard, revokeSession: server.revokeSession },
      pluginDir: join(root, 'search-plugin'),
      cwd: join(root, 'search-runs'),
      now
    }),
    addFound: tools.addFound,
    applyJira: (input) =>
      applyJiraToStore(store, input, { now, isRunning: (id) => late.sessions?.isRunning(id) ?? false, isFolderThere: folders.isThere, onTicketChanged: (t) => broadcast(IPC.ticketsOnChanged, t) })
  })
  late.search = search
  // The meetings above the tickets, from the Mac's calendar or through the user's connector. A test run reads neither, near misses too.
  const reminders = new Set<Notification>()
  const meetings = createMeetingDesk({
    file: join(root, 'meetings.json'),
    readers: {
      mac: createMacCalendar(createCalendarHelper({ dir: join(root, 'calendar'), platform: process.platform, release: release(), env: programEnv() })),
      claude: createClaudeCalendar({
        runner: createOneCallRunner({
          claudeBinary: async () => (await claude.info()).binary,
          caps,
          server: { port: server.port, registerGuard: server.registerGuard, revokeSession: server.revokeSession },
          kind: 'calendar',
          pluginDir: join(root, 'calendar-plugin'),
          cwd: join(root, 'calendar-runs'),
          now,
          // Each event brings its guests. The run ends with that answer, so no model reads it.
          env: { ...process.env, MAX_MCP_OUTPUT_TOKENS: '60000' }
        }),
        knownTools: async () => (await watcherState.read()).tools,
        settings: () => store.readSettings(),
        zone: () => Intl.DateTimeFormat().resolvedOptions().timeZone
      })
    },
    settings: () => store.readSettings(),
    saveFrom: (meetingsFrom) => settings.update((s) => ({ ...s, meetingsFrom })),
    presence: {
      isOnline: presence.isOnline,
      isAtMac: () => presence.idleState(300) === 'active',
      isLocked: () => presence.idleState(300) === 'locked',
      isInFront: () => whoLooks(BrowserWindow.getAllWindows(), presence) !== 'nobody'
    },
    now,
    setTimer: (fn, ms) => {
      const t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    },
    // The desk has checked it: a call at a known place, or the event's page in Google Calendar.
    openLink: (url) => shell.openExternal(url),
    openCalendarApp: async () => {
      const failure = await shell.openPath('/System/Applications/Calendar.app')
      if (failure) throw new Error(failure)
    },
    remind: (title) => {
      if (!Notification.isSupported()) return
      const n = new Notification({ title, body: 'Begins in a minute.' })
      reminders.add(n)
      n.on('click', popouts.showApp)
      n.on('close', () => reminders.delete(n))
      n.show()
    },
    onChanged: (view) => windows.app()?.send(IPC.meetingsOnChanged, view),
    onError: (err) => {
      if (err instanceof UnreadableFileError) rawStore.note(err.message)
      else console.error('Meetings', err)
    },
    ...(gates.watcherOff === TEST_RUN_WATCHER_OFF && { isHeld: true })
  })
  late.meetings = meetings
  registerMeetingsIpc({ ipcMain: ipc, desk: meetings, openSettings: (url) => (process.platform === 'darwin' ? shell.openExternal(url) : Promise.resolve()) })
  // An unlock gives a window that had the focus no new one.
  app.on('browser-window-focus', meetings.front)
  presence.onResume(meetings.front)
  const groups = createGroupDesk({
    file: await openGroupFile(root, (err) => {
      if (err instanceof UnreadableFileError) rawStore.note(err.message)
      else console.error('Slack groups', err)
    }),
    tickets: () => store.listAll(),
    update: async (id, change) => broadcast(IPC.ticketsOnChanged, await store.update(id, change)),
    settings: () => store.readSettings(),
    saveSettings: (change) => settings.update(change),
    onChanged: (view) => windows.app()?.send(IPC.slackGroupsOnChanged, view),
    now,
    onError: (err) => console.error('Slack groups', err)
  })
  // It hears what they are, so that a change marks the tickets that are there.
  await groups.settingsSaved(await store.readSettings())
  late.groups = groups
  const watcher = createWatcher({
    presence,
    settings: () => store.readSettings(),
    jiraApiEnabled: () => jira.enabled(),
    tracked: async () => trackedThreads(await store.list()),
    state: watcherState,
    now,
    setTimer: (fn, ms) => {
      const t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    },
    // One check at a time: a due one waits for a search to end, and none begins beside it; one of Teams that still runs is stopped first.
    runner: search.beside(afterTeams(runner, () => late.teams)),
    record: (run) => runLog.record(run),
    copies: (at) => runLog.copies(at),
    // After a restart the first check goes on where the last one that read Slack stopped, not 24 hours ago (M12).
    ...(lastFinished !== undefined && { lastCheckAt: lastFinished }),
    ...(lastJiraSyncAt !== undefined && { lastJiraSyncAt }),
    ...(lastBeganAt !== undefined && { lastBeganAt }),
    began: (at) => void watcherState.setBegan(at).catch(onStateError),
    groups,
    older: createOlderDays({ ...(older && { kept: older }), save: (kept) => void watcherState.setOlder(kept).catch(onStateError) }),
    ...(savedSettings?.slackScope !== undefined && { slackScope: savedSettings.slackScope }),
    ...(gates.watcherOff !== undefined && { offReason: gates.watcherOff })
  })
  late.watcher = watcher
  // Microsoft Teams, when the user has turned it on: checks of their own, whose state and folders are apart from the watcher's. Its
  // runs are not in the watcher's log, which says from where Slack is read on.
  const teamsState = createTeamsState(join(root, 'teams-state.json'))
  // What somebody who tries Teams can send: it hears each check, and keeps nothing of what was read.
  const teamsReport = createTeamsReport({
    about: async () => ({ app: app.getVersion(), claude: (await claude.info()).version ?? '', system: `macOS ${process.getSystemVersion()}` }),
    now
  })
  const teamsRunner = createTeamsRunner({
    claudeBinary: async () => (await claude.info()).binary,
    caps,
    server: { port: server.port, registerSession: server.registerSession, registerGuard: (token, permits) => server.registerGuard(token, teamsReport.guarded(permits)), revokeSession: server.revokeSession },
    pluginDir: join(root, 'teams-plugin'),
    promptFile: join(root, 'teams-prompt.md'),
    cwd: join(root, 'teams'),
    tools: createKnownTools(watcherState, teamsState),
    finishReports: tools.finishReports,
    onLine: teamsReport.onLine,
    now
  })
  late.teamsRunner = teamsRunner
  const teamsView = createTeamsView(teamsReport.watch(teamsRunner))
  const teams = createTeamsCheck({
    presence,
    settings: () => store.readSettings(),
    watcher,
    state: teamsState,
    runner: teamsView.runner,
    now,
    setTimer: (fn, ms) => {
      const t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    },
    onError: (err) => console.error('Teams check', err)
  })
  late.teams = teams
  // Tickets that look like the same work: fixed rules, and at most once an hour a run of a small model that has no tools. It only proposes.
  const matches = createMatchDesk({
    file: await openMatchFile(root, (err) => {
      if (err instanceof UnreadableFileError) rawStore.note(err.message)
      else console.error('Matches', err)
    }),
    tickets: () => rawStore.listAll(),
    runner: createMatchRunner({ claude: () => claude.info(true), cwd: join(root, 'match-runs'), log: (message) => console.log(message) }),
    settings: () => store.readSettings(),
    publicChannels: async () => (await watcherState.read()).publicChannels ?? [],
    presence,
    isChecking: () => watcher.status().state === 'checking' || teams.status().state === 'checking',
    onChanged: (view) => windows.app()?.send(IPC.matchesOnChanged, view),
    onError: (err) => console.error('Matches', err),
    now,
    setTimer: (fn, ms) => {
      const t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    },
    ...(gates.watcherOff !== undefined && { offReason: gates.watcherOff })
  })
  late.matches = matches
  registerMatches({ ipcMain: ipc, desk: matches })
  registerSlackGroups({ ipcMain: ipc, desk: groups })
  // On by default, in development runs too (Ruling P27); the switches and Pause/Resume all go through this (P28).
  const watcherSwitch = createWatcherSwitch({ settings, watcher, ...(gates.watcherOff !== undefined && { heldReason: gates.watcherOff }) })

  // While a folder goes, no side conversation and no other run of the app reads in it.
  const away = <T>(ids: string[], work: () => Promise<T>): Promise<T> => side.away(ids, () => board.away(ids, () => people.away(ids, work)))
  const onTicket = (t: Ticket): void => broadcast(IPC.ticketsOnChanged, t)
  const remover = createRemover({ store, sessions: manager, withoutSide: away, whoIsIn: createWhoIsIn({ list: listSessions }), changed: onTicket, now })
  // The folder of a ticket that the user has marked done. A quit keeps it: nothing of this is on the disk.
  const doneDesk = createDoneDesk({
    choice: async () => (await rawStore.readSettings({ fresh: true })).doneFolder,
    remover,
    makeAgain: manager.makeAgain,
    onTicket,
    onChanged: (id, state) => windows.sendTicket(id, IPC.doneFolderOnChanged, id, state),
    setTimer: (fn, ms) => {
      const t = setTimeout(fn, ms)
      return () => clearTimeout(t)
    },
    onError: (err) => console.error('The folder of a done ticket', err)
  })
  late.done = doneDesk
  registerIpc({
    sessionPlugins: () => readSessionPlugins(claudeConfigDir(), organisationOf(process.env['USER'] ?? '').folder),
    ipcMain: ipc,
    graph: createGraphService({ provider: createIndexProvider(codeIndex), now }),
    remover,
    doneDesk,
    roomOf,
    onApart: (ids) => void late.matches?.takenApart(ids),
    broadcast,
    store,
    codeWatch,
    saw,
    settings,
    side: {
      leave: async (id) => void (await Promise.all([side.leave(id), board.leave(id), people.leave(id)])),
      away
    },
    sessions: manager,
    watcher: {
      status: watcher.status,
      checkNow: watcher.checkNow,
      onStatus: watcher.onStatus,
      setEnabled: watcherSwitch.setEnabled,
      olderDays: watcher.olderDays,
      runs: runLog.list,
      onRuns: runLog.onChange
    },
    teams: {
      ...teamsView.over(teams),
      copyReport: async () => {
        const text = await teamsReport.text()
        await clipboard.writeText(text)
        return text
      }
    },
    claude,
    jira,
    jiraMoves,
    replies,
    review: {
      root,
      sending: sendingReviews,
      shownBy: pullsShown,
      ownPulls,
      gh,
      hosts: ghHosts,
      ...terminal,
      copy: (text) => clipboard.writeText(text)
    },
    notes,
    newIssues,
    issueFor,
    makeTicket,
    takeOver,
    search,
    now,
    pastedDir,
    debug: app.isPackaged ? undefined : (m) => console.warn(m),
    // The onboarding tour never starts by itself in a smoke, end-to-end or screenshot run (spec §5.12).
    testRun: smoke || devChecks,
    hasCodex: async () => (await findProvider('codex')) !== null,
    keepingAwake: keepAwake.active,
    pickRepo: async () => {
      const r = await dialog.showOpenDialog({ properties: ['openDirectory'] })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    openFile: createOpenFile({
      store,
      execFile: runEditor,
      openPath: (p) => shell.openPath(p),
      platform: process.platform,
      isExecutable: (p) => access(p, constants.X_OK).then(() => true, () => false)
    }),
    isPortOpen: createPortLook({ isListening, now }).isOpen,
    openPort: createOpenPort((url) => shell.openExternal(url), (id) => store.get(id)),
    // Ticket links (M10): checked again in createOpenLink, against the store for those of Slack messages, then the system browser.
    openLink: createOpenLink((url) => shell.openExternal(url), () => store.list(), async (host) => (await ghHosts.isSignedIn(host)) === true),
    themes: createThemeStore(join(root, 'themes')),
    pickThemeFile: async () => {
      // An unpackaged TD_E2E run picks the file its checks prepared; it never opens a dialog.
      if (devChecks && process.env['TD_E2E'] === '1') return e2eProbe.themeFile
      const r = await dialog.showOpenDialog({ title: 'Import theme', properties: ['openFile'], filters: [{ name: 'Theme file', extensions: ['json'] }] })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    // Only ever the themes folder, which createThemeStore has just made and checked is a plain folder.
    openFolder: async (path) => {
      // An unpackaged TD_E2E run records the folder instead of opening Finder.
      if (devChecks && process.env['TD_E2E'] === '1') {
        e2eProbe.openedFolder = path
        return
      }
      const failure = await shell.openPath(path)
      if (failure) throw new Error(failure)
    },
    promptPacks,
    pickPromptPackFile: async () => {
      const r = await dialog.showOpenDialog({ title: 'Import prompt pack', properties: ['openFile'], filters: [{ name: 'Prompt pack', extensions: ['json'] }] })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    }
  })

  // After the windows have closed (a cancelled close keeps everything running): a quit stops every session and the watcher.
  /** While an answer of a side conversation, or a board, is saved. */
  let readersEnding: Array<Promise<unknown> | undefined> = []
  app.on(
    'will-quit',
    createQuit({
      stop() {
        isStopped = true
        // First: no folder goes any more.
        doneDesk.stop()
        keepAwake.stop()
        // Kills a running check's whole process group: detached children would outlive the app.
        watcher.stop()
        teams.stop()
        usage.stop()
        memory.stop()
        meetings.stop()
        search.close()
        jira.stop()
        jiraMoves.stop()
        newIssues.stop()
        notes.stop()
        replies.stop()
        manager.stopAll()
        readersEnding = [side.stopAll(), board.stopAll(), people.stopAll(), matches.stop()]
        void server.close().catch(() => undefined)
        void codeIndex.close()
      },
      // Setup commands: a second one beside the first, in the same folder, would break both. Codex's server too.
      // And the settings that the window sent as it went.
      ending: () => {
        // The first letters of an answer are looked at before they are saved.
        const words = sideMoves.looking()?.then(() => unsentFile.saved()) ?? unsentFile.saved()
        const all = [endCommands(), doneDesk.ending(), ...readersEnding, words, settings.saving()].filter((e) => e !== undefined)
        return all.length === 0 ? undefined : Promise.all(all)
      },
      quit: () => app.quit()
    })
  )
  app.on('window-all-closed', () => app.quit())

  // Closing the app's window quits the app, so ask first while sessions start or run (M9, canRestartNow). Test runs quit by
  // themselves and never ask.
  const quitGate = createQuitGate({
    // Not within the event that asks for it.
    quit: () => void setImmediate(() => app.quit()),
    running: () => manager.active(),
    isChanging: () => jiraMoves.isChanging() || newIssues.isCreating(),
    isAnswering: () => replies.isSending() || notes.isSending(),
    isReviewing: () => sendingReviews.size > 0,
    skip: smoke || devChecks,
    confirm: onAppWindow({
      window: () => late.window,
      bringForward() {
        const own = windows.app()
        if (!own) return
        // Nobody has chosen a terminal in it: after "Cancel" the next key must not go there.
        windows.rest(own)
        own.show()
      },
      ask: async (win, message) => {
        const options = { type: 'question' as const, buttons: ['Quit', 'Cancel'], defaultId: 1, cancelId: 1, message }
        const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
        return response === 0
      }
    })
  })
  isQuitting = quitGate.isQuitting
  app.on('before-quit', quitGate.onQuit)

  // Not after a failed read at launch, even when a second one works: the notice says that the watcher is off.
  if (savedSettings) await watcherSwitch.startAtLaunch()
  // It does nothing while the watcher is off, whatever keeps that off: a Pause, this launch, or settings that cannot be read.
  teams.start()
  meetings.start()
  void matches.start()
  // Only test runs skip it; deliberately not tied to the watcher's gate or its Pause (the Settings page says so).
  if (gates.jiraPoll) jira.start()
  // A change whose end the last launch did not see: the issue is read again. That can start Claude Code, so it is held off with the
  // watcher, near misses of a test run too; the ticket's own chip reads it then, when somebody looks at it.
  if (gates.watcherOff === undefined) void jiraMoves.checkOpen().then(newIssues.lookOpen)

  const dev = devChecks ? (await import('./dev/devHooks')).createDevHooks({ store: rawStore, settings, now }) : null
  await dev?.prepare()

  // Before the app's own window, which then stands in front of them and has the keyboard.
  await popouts.restore(popoutFile.kept)
  // The first size.
  const win = openWindow({ name: 'main', title: id.title, width: 1280, height: 800 })
  late.window = win
  const own = asAppWindow(win)
  windows.setApp(own)
  own.onMinimize(() => popouts.wentAway(own))
  win.on('close', quitGate.onAppClose)
  win.webContents.once('did-finish-load', () => {
    if (dev) {
      dev.onLoaded(win)
      return
    }
    if (!smoke) return
    void win.webContents
      .executeJavaScript(`typeof window.td?.tickets?.list === 'function' && typeof window.require === 'undefined'`)
      .then((ok: boolean) => {
        console.log(`TD_READY port=${server.port} bridge=${ok ? 'ok' : 'missing'}`)
        app.quit()
      })
  })
}

main().catch((err: unknown) => {
  console.error(err)
  app.exit(1)
})

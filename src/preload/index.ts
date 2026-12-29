import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { IPC, type TdApi } from '@shared/ipc'

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>

/** Never hands the IpcRendererEvent to the page; returns an unsubscribe function. */
function subscribe<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as A))
  ipcRenderer.on(channel, listener)
  return () => void ipcRenderer.removeListener(channel, listener)
}

/** Where a file is on disk, for main only. Empty for one that is not on disk, or that is no file: main refuses it. */
function pathOf(file: File): string {
  try {
    return webUtils.getPathForFile(file)
  } catch {
    return ''
  }
}

/** Of a real array only: on anything else, `map` would be the page's own function, called across the bridge with ours. */
const pathsOf = (files: File[]): string[] => (Array.isArray(files) ? Array.from(files, (f) => pathOf(f)) : [])

const td: TdApi = {
  tickets: {
    list: () => invoke(IPC.ticketsList),
    create: (i) => invoke(IPC.ticketsCreate, i),
    start: (id, o) => invoke(IPC.ticketsStart, id, o),
    resume: (id) => invoke(IPC.ticketsResume, id),
    portOpen: (id) => invoke(IPC.ticketsPortOpen, id),
    openPort: (id) => invoke(IPC.ticketsOpenPort, id),
    lookAtFolder: (id) => invoke(IPC.ticketsLookAtFolder, id),
    restore: (id, seal) => invoke(IPC.ticketsRestore, id, seal),
    choose: (id, change) => invoke(IPC.ticketsChoose, id, change),
    markDone: (id, leavesFolder) => invoke(IPC.ticketsMarkDone, id, leavesFolder),
    reopen: (id) => invoke(IPC.ticketsReopen, id),
    setTodo: (id, on, messageTs) => invoke(IPC.ticketsSetTodo, id, on, messageTs),
    notForMe: (id) => invoke(IPC.ticketsNotForMe, id),
    addTodo: (title) => invoke(IPC.ticketsAddTodo, title),
    splitThread: (id, channelId, threadTs) => invoke(IPC.ticketsSplitThread, id, channelId, threadTs),
    onChanged: (cb) => subscribe(IPC.ticketsOnChanged, cb),
    starting: () => invoke(IPC.ticketsStarting),
    onStarting: (cb) => subscribe(IPC.ticketsOnStarting, cb),
    onStartFailed: (cb) => subscribe(IPC.ticketsOnStartFailed, cb)
  },
  terminal: {
    write: (id, d) => ipcRenderer.send(IPC.terminalWrite, id, d),
    resize: (id, c, r) => ipcRenderer.send(IPC.terminalResize, id, c, r),
    scrollback: (id) => invoke(IPC.terminalScrollback, id),
    lastScreen: (id, lines) => ipcRenderer.send(IPC.terminalLastScreen, id, lines),
    onData: (cb) => subscribe(IPC.terminalOnData, cb),
    onBegun: (cb) => subscribe(IPC.terminalOnBegun, cb),
    running: () => invoke(IPC.terminalRunning),
    prefillPending: (id) => invoke(IPC.terminalPrefillPending, id),
    whenUp: (id) => invoke(IPC.terminalWhenUp, id),
    pasteImage: (id, ...images) => invoke(IPC.terminalPasteImage, id, ...images),
    onDisk: (files) => {
      const paths = pathsOf(files)
      return paths.length > 0 && !paths.includes('')
    },
    dropFiles: (id, files) => invoke(IPC.terminalDropFiles, id, pathsOf(files)),
    onRunningChanged: (cb) => subscribe(IPC.terminalOnRunningChanged, cb)
  },
  events: {
    read: (id) => invoke(IPC.eventsRead, id),
    onEvent: (cb) => subscribe(IPC.eventsOnEvent, cb)
  },
  summary: {
    read: (id) => invoke(IPC.summaryRead, id),
    requestRefresh: (id) => invoke(IPC.summaryRequestRefresh, id)
  },
  plans: {
    list: () => invoke(IPC.plansList),
    onChanged: (cb) => subscribe(IPC.plansOnChanged, cb),
    comment: (ticketId, c) => invoke(IPC.plansComment, ticketId, c),
    unsend: (ticketId, commentId) => invoke(IPC.plansUnsend, ticketId, commentId),
    earlier: (ticketId) => invoke(IPC.plansEarlier, ticketId),
    ask: (ticketId) => invoke(IPC.plansAsk, ticketId),
    whyNotAsk: (ticketId) => invoke(IPC.plansWhyNotAsk, ticketId),
    approve: (ticketId, planId, how) => invoke(IPC.plansApprove, ticketId, planId, how),
    sendBack: (ticketId, planId) => invoke(IPC.plansSendBack, ticketId, planId),
    toTerminal: (ticketId, planId) => invoke(IPC.plansToTerminal, ticketId, planId)
  },
  questions: {
    list: () => invoke(IPC.questionsList),
    onChanged: (cb) => subscribe(IPC.questionsOnChanged, cb),
    allowOnce: (ticketId, id) => invoke(IPC.questionsAllow, ticketId, id),
    sayNo: (ticketId, id, why) => invoke(IPC.questionsSayNo, ticketId, id, why)
  },
  side: {
    read: (ticketId) => invoke(IPC.sideRead, ticketId),
    onChanged: (cb) => subscribe(IPC.sideOnChanged, cb),
    onWords: (cb) => subscribe(IPC.sideOnWords, cb),
    ask: (ticketId, q) => invoke(IPC.sideAsk, ticketId, q),
    stop: (ticketId) => invoke(IPC.sideStop, ticketId),
    renew: (ticketId) => invoke(IPC.sideRenew, ticketId),
    clear: (ticketId) => invoke(IPC.sideClear, ticketId),
    handOver: (ticketId, turnId) => invoke(IPC.sideHandOver, ticketId, turnId),
    take: (ticketId) => invoke(IPC.sideTake, ticketId),
    onWaiting: (cb) => subscribe(IPC.sideOnWaiting, cb),
    waiting: () => invoke(IPC.sideWaiting),
    give: (ticketId, what) => invoke(IPC.sideGive, ticketId, what),
    keep: (kept) => ipcRenderer.send(IPC.sideKeep, kept)
  },
  testing: {
    look: (id) => invoke(IPC.testingLook, id),
    read: (id) => invoke(IPC.testingRead, id),
    tick: (id, stepKey, on) => invoke(IPC.testingTick, id, stepKey, on),
    askRuns: (id) => invoke(IPC.testingAskRuns, id),
    askTestPlan: (id) => invoke(IPC.testingAskPlan, id),
    copyCommand: (id, runId) => invoke(IPC.testingCopyCommand, id, runId),
    saw: (id) => invoke(IPC.testingSaw, id)
  },
  jira: {
    route: (id) => invoke(IPC.jiraRoute, id),
    moves: (id) => invoke(IPC.jiraMoves, id),
    move: (id, moveId) => invoke(IPC.jiraMove, id, moveId),
    check: (id) => invoke(IPC.jiraCheck, id)
  },
  slackReply: {
    way: () => invoke(IPC.slackReplyWay),
    sendReply: (id, r) => invoke(IPC.slackReplySend, id, r),
    forget: (place) => invoke(IPC.slackReplyForget, place),
    going: () => invoke(IPC.slackReplyGoing),
    onGoing: (cb) => subscribe(IPC.slackReplyOnGoing, cb),
    onOver: (cb) => subscribe(IPC.slackReplyOnOver, cb)
  },
  newTicket: {
    noteWay: () => invoke(IPC.newTicketNoteWay),
    prepareNote: () => invoke(IPC.newTicketPrepareNote),
    createWithNote: (r) => invoke(IPC.newTicketWithNote, r),
    sessions: () => invoke(IPC.newTicketSessions),
    takeOver: (sessionId) => invoke(IPC.newTicketTakeOver, sessionId),
    noteRead: (id) => invoke(IPC.newTicketNoteRead, id),
    issueWay: () => invoke(IPC.newTicketIssueWay),
    issueTypes: (project, again) => invoke(IPC.newTicketIssueTypes, project, again),
    issueForm: (project, typeId, again) => invoke(IPC.newTicketIssueForm, project, typeId, again),
    createIssue: (r) => invoke(IPC.newTicketCreateIssue, r),
    createIssueFor: (r, it) => invoke(IPC.newTicketCreateIssueFor, r, it),
    lookForIssueFor: (it) => invoke(IPC.newTicketLookForIssueFor, it),
    lookForIssue: (id) => invoke(IPC.newTicketLookForIssue, id),
    takeIssue: (id, key) => invoke(IPC.newTicketTakeIssue, id, key),
    issueNotThere: (id) => invoke(IPC.newTicketIssueNotThere, id)
  },
  search: {
    ways: () => invoke(IPC.searchWays),
    run: (source, typed) => invoke(IPC.searchRun, source, typed),
    epicLook: (key, again) => invoke(IPC.searchEpicLook, key, again),
    askEpic: (key, via) => invoke(IPC.searchAskEpic, key, via),
    stop: () => ipcRenderer.send(IPC.searchStop),
    makeTicket: (hitId) => invoke(IPC.searchMakeTicket, hitId)
  },
  worktrees: {
    list: (repo) => invoke(IPC.worktreesList, repo),
    leftBehind: (repo) => invoke(IPC.worktreesLeftBehind, repo),
    removeOfDone: (id, told) => invoke(IPC.worktreesRemoveOfDone, id, told),
    roomOf: (id) => invoke(IPC.worktreesRoomOf, id),
    remove: (repo, path, said, withoutCleanup) => invoke(IPC.worktreesRemove, repo, path, said, withoutCleanup),
    adopt: (ticketId, repo, path) => invoke(IPC.worktreesAdopt, ticketId, repo, path)
  },
  graph: {
    impact: (ticketId, o) => invoke(IPC.graphImpact, ticketId, o),
    change: (ticketId) => invoke(IPC.graphChange, ticketId),
  },
  people: {
    read: (ticketId) => invoke(IPC.peopleRead, ticketId),
    follow: (ticketId) => invoke(IPC.peopleFollow, ticketId),
    again: (ticketId, list, isAll) => invoke(IPC.peopleAgain, ticketId, list, isAll),
    stop: (ticketId) => invoke(IPC.peopleStop, ticketId),
    mark: (ticketId, at, mark) => invoke(IPC.peopleMark, ticketId, at, mark),
    whose: (ticketId, list, surface, whose) => invoke(IPC.peopleWhose, ticketId, list, surface, whose),
    toClaude: (ticketId, at) => invoke(IPC.peopleToClaude, ticketId, at),
    onChanged: (cb) => subscribe(IPC.peopleOnChanged, cb)
  },
  board: {
    read: (ticketId) => invoke(IPC.boardRead, ticketId),
    draw: (ticketId) => invoke(IPC.boardDraw, ticketId),
    stop: (ticketId) => invoke(IPC.boardStop, ticketId),
    step: (ticketId, at) => invoke(IPC.boardStep, ticketId, at),
    picture: (ticketId, part) => invoke(IPC.boardPicture, ticketId, part),
    copyPicture: (ticketId, png) => invoke(IPC.boardCopyPicture, ticketId, png),
    onChanged: (cb) => subscribe(IPC.boardOnChanged, cb)
  },
  diff: {
    list: (ticketId) => invoke(IPC.diffList, ticketId),
    file: (ticketId, on, path, whole) => invoke(IPC.diffFile, ticketId, on, path, whole),
    view: (ticketId, on, path, isViewed, seal) => invoke(IPC.diffView, ticketId, on, path, isViewed, seal),
    pull: (ticketId, typed, byItself) => invoke(IPC.diffPull, ticketId, typed, byItself),
    after: (ticketId, on, path) => invoke(IPC.diffAfter, ticketId, on, path),
    notes: (ticketId) => invoke(IPC.diffNotes, ticketId),
    onNotes: (cb) => subscribe(IPC.diffOnNotes, cb),
    comment: (ticketId, c) => invoke(IPC.diffComment, ticketId, c),
    again: (ticketId, commentId) => invoke(IPC.diffAgain, ticketId, commentId),
    copy: (ticketId, commentId) => invoke(IPC.diffCopy, ticketId, commentId),
    toClaude: (ticketId, on) => invoke(IPC.diffToClaude, ticketId, on),
    text: (ticketId, on, text) => invoke(IPC.diffText, ticketId, on, text),
    sendReview: (ticketId, r) => invoke(IPC.diffSend, ticketId, r),
    settle: (ticketId, on, isThere) => invoke(IPC.diffSettle, ticketId, on, isThere)
  },
  doneFolder: {
    list: () => invoke(IPC.doneFolderList),
    read: (id) => invoke(IPC.doneFolderRead, id),
    onChanged: (cb) => subscribe(IPC.doneFolderOnChanged, cb),
    answer: (id, isYes) => invoke(IPC.doneFolderAnswer, id, isYes),
    undo: (id) => invoke(IPC.doneFolderUndo, id),
    putAway: (id) => invoke(IPC.doneFolderPutAway, id)
  },
  sameFile: {
    look: (id) => ipcRenderer.send(IPC.sameFileLook, id),
    list: () => invoke(IPC.sameFileList),
    onChanged: (cb) => subscribe(IPC.sameFileOnChanged, cb),
    putAway: (id, shown) => invoke(IPC.sameFilePutAway, id, shown),
    openOther: (id, other) => invoke(IPC.sameFileOpenOther, id, other)
  },
  folders: {
    list: () => invoke(IPC.foldersList),
    onChanged: (cb) => subscribe(IPC.foldersOnChanged, cb),
    put: (id, to, all) => invoke(IPC.foldersPut, id, to, all),
    rename: (id, name) => invoke(IPC.foldersRename, id, name),
    remove: (id) => invoke(IPC.foldersRemove, id),
    putBack: (id) => invoke(IPC.foldersPutBack, id)
  },
  joined: {
    join: (id, withId, leads, also = [], said) => invoke(IPC.joinedJoin, id, withId, leads, also, said),
    look: (ids) => invoke(IPC.joinedLook, ids),
    separate: (id) => invoke(IPC.joinedSeparate, id),
    undo: (n) => invoke(IPC.joinedUndo, n),
    tell: (id) => invoke(IPC.joinedTell, id),
    keepBoth: (ids) => invoke(IPC.joinedKeepBoth, ids),
    besides: (id) => invoke(IPC.joinedBesides, id),
    tellBeside: (id, otherId) => invoke(IPC.joinedTellBeside, id, otherId),
    notBeside: (id, otherId) => invoke(IPC.joinedNotBeside, id, otherId)
  },
  matches: {
    view: () => invoke(IPC.matchesView),
    onChanged: (cb) => subscribe(IPC.matchesOnChanged, cb),
    asked: (groups) => invoke(IPC.matchesAsked, groups),
    keepApart: (pairs) => invoke(IPC.matchesKeepApart, pairs),
    lookNow: () => invoke(IPC.matchesLookNow)
  },
  slackGroups: {
    view: () => invoke(IPC.slackGroupsView),
    onChanged: (cb) => subscribe(IPC.slackGroupsOnChanged, cb),
    answer: (said) => invoke(IPC.slackGroupsAnswer, said),
    lookAgain: () => invoke(IPC.slackGroupsLookAgain),
    addLink: (url) => invoke(IPC.slackGroupsAddLink, url)
  },
  watcher: {
    status: () => invoke(IPC.watcherStatus),
    checkNow: () => ipcRenderer.send(IPC.watcherCheckNow),
    onStatus: (cb) => subscribe(IPC.watcherOnStatus, cb),
    setEnabled: (enabled) => invoke(IPC.watcherSetEnabled, enabled),
    olderDays: (answer) => ipcRenderer.send(IPC.watcherOlderDays, answer),
    runs: () => invoke(IPC.watcherRuns),
    onRuns: (cb) => subscribe(IPC.watcherOnRuns, cb)
  },
  teams: {
    status: () => invoke(IPC.teamsStatus),
    checkNow: () => ipcRenderer.send(IPC.teamsCheckNow),
    onStatus: (cb) => subscribe(IPC.teamsOnStatus, cb),
    copyReport: () => invoke(IPC.teamsCopyReport)
  },
  branches: {
    forms: (use) => invoke(IPC.branchForms, use),
    onChanged: (cb) => subscribe(IPC.branchOnChanged, cb)
  },
  usage: {
    read: () => invoke(IPC.usageRead),
    look: () => ipcRenderer.send(IPC.usageLook),
    onChanged: (cb) => subscribe(IPC.usageOnChanged, cb),
    ofApp: () => invoke(IPC.usageOfApp)
  },
  memory: {
    read: (id) => invoke(IPC.memoryRead, id),
    look: (id) => ipcRenderer.send(IPC.memoryLook, id),
    onChanged: (cb) => subscribe(IPC.memoryOnChanged, cb),
    checkpoint: (id, checkpointId) => invoke(IPC.memoryCheckpoint, id, checkpointId),
    seen: (id, checkpointId) => ipcRenderer.send(IPC.memorySeen, id, checkpointId)
  },
  meetings: {
    read: () => invoke(IPC.meetingsRead),
    use: (from) => invoke(IPC.meetingsUse, from),
    again: () => invoke(IPC.meetingsAgain),
    open: (id) => invoke(IPC.meetingsOpen, id),
    goTo: (page) => invoke(IPC.meetingsGoTo, page),
    onChanged: (cb) => subscribe(IPC.meetingsOnChanged, cb)
  },
  settings: {
    read: () => invoke(IPC.settingsRead),
    patch: (p) => invoke(IPC.settingsPatch, p),
    sessionPlugins: () => invoke(IPC.settingsSessionPlugins),
    onSaved: (cb) => subscribe(IPC.settingsOnSaved, cb),
    pickRepo: () => invoke(IPC.settingsPickRepo),
    repoProblems: () => invoke(IPC.settingsRepoProblems),
    notices: () => invoke(IPC.settingsNotices),
    jira: {
      status: () => invoke(IPC.settingsJiraStatus),
      save: (c) => invoke(IPC.settingsJiraSave, c),
      clear: () => invoke(IPC.settingsJiraClear),
      test: () => invoke(IPC.settingsJiraTest),
      syncNow: () => invoke(IPC.settingsJiraSyncNow),
      onStatus: (cb) => subscribe(IPC.settingsJiraOnStatus, cb)
    }
  },
  themes: {
    list: () => invoke(IPC.themesList),
    import: () => invoke(IPC.themesImport),
    openFolder: () => invoke(IPC.themesOpenFolder)
  },
  prompts: {
    preview: (type) => invoke(IPC.promptsPreview, type),
    listPacks: () => invoke(IPC.promptsListPacks),
    importPack: () => invoke(IPC.promptsImportPack)
  },
  popouts: {
    self: () => invoke(IPC.popoutsSelf),
    list: () => invoke(IPC.popoutsList),
    onChanged: (cb) => subscribe(IPC.popoutsOnChanged, cb),
    openOwnPage: (ticketId, page, spot) => invoke(IPC.popoutsOpenOwnPage, ticketId, page, spot),
    onSpot: (cb) => subscribe(IPC.popoutsOnSpot, cb),
    open: (ticketId, later) => invoke(IPC.popoutsOpen, ticketId, later),
    openTicket: (ticketId) => invoke(IPC.popoutsOpenTicket, ticketId),
    setFace: (face) => invoke(IPC.popoutsSetFace, face),
    onFace: (cb) => subscribe(IPC.popoutsOnFace, cb),
    ownPages: () => invoke(IPC.popoutsOwnPages),
    onOwnPages: (cb) => subscribe(IPC.popoutsOnOwnPages, cb),
    closeOwnPage: (ticketId, page) => ipcRenderer.send(IPC.popoutsCloseOwnPage, ticketId, page),
    show: (id, to) => ipcRenderer.send(IPC.popoutsShow, id, to),
    bringBack: (id) => ipcRenderer.send(IPC.popoutsBringBack, id),
    openPage: (part, turn) => ipcRenderer.send(IPC.popoutsOpenPage, part, turn),
    setOnTop: (isOnTop) => ipcRenderer.send(IPC.popoutsSetOnTop, isOnTop),
    seen: () => ipcRenderer.send(IPC.popoutsSeen),
    onSeen: (cb) => subscribe(IPC.popoutsOnSeen, cb),
    onChoose: (cb) => subscribe(IPC.popoutsOnChoose, cb),
    onRest: (cb) => subscribe(IPC.popoutsOnRest, cb),
    rested: (n) => ipcRenderer.send(IPC.popoutsRested, n),
    covered: (isCovered) => ipcRenderer.send(IPC.popoutsCovered, isCovered)
  },
  system: {
    claudeInfo: (recheck) => invoke(IPC.systemClaudeInfo, recheck),
    openFile: (path, line) => invoke(IPC.systemOpenFile, path, line),
    openLink: (url) => invoke(IPC.systemOpenLink, url),
    networkList: () => invoke(IPC.systemNetworkList),
    onNotice: (cb) => subscribe(IPC.systemOnNotice, cb),
    onNotices: (cb) => subscribe(IPC.systemOnNotices, cb),
    onSelectTicket: (cb) => subscribe(IPC.systemOnSelectTicket, cb),
    testRun: () => invoke(IPC.systemTestRun),
    keepingAwake: () => invoke(IPC.systemKeepingAwake),
    onKeepingAwake: (cb) => subscribe(IPC.systemOnKeepingAwake, cb)
  },
  setup: {
    look: (again) => invoke(IPC.setupLook, again),
    copy: (command) => invoke(IPC.setupCopy, command)
  }
}

contextBridge.exposeInMainWorld('td', td)

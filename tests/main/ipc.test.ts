import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import { WHY_GITHUB } from '@shared/pulls'
import { IPC, MAX_IMAGE_BYTES, MAX_TERMINAL_WRITE, PASTE_REFUSED, START_CANCELLED, type ClaudeInfo, type ModelChoiceResult, type PromptPackInfo, type PromptPreview, type StartProblem, type WatcherRun, type WatcherStatus, type WatcherSwitchResult, type WorktreeHealth } from '@shared/ipc'
import type { JiraStatus } from '@shared/jira'
import { defaultSettings, type Settings } from '@shared/settings'
import { samePlace, slackRefs } from '@shared/sameWork'
import { isWaiting } from '@shared/slackThread'
import { ASK_PLAN_PROMPT, holdsPlanRequest, PLAN_REFUSED, spoilsPlanRequest, TEXT_IN_PROMPT } from '@shared/planRequest'
import { REFRESH_PROMPT } from '@shared/summaryRequest'
import { TICKET_ID_PATTERN, type SlackMessage, type Ticket } from '@shared/ticket'
import type { Capabilities } from '../../src/main/claude/capabilities'
import { SESSION_SKILLS } from '../../src/main/claude/sessionSkills'
import { createClaudeInfo, type ClaudeInfoSource } from '../../src/main/claude/info'
import { previewPrompt } from '../../src/main/claude/prompts'
import { git } from '../../src/main/git/git'
import {
  createEventHandler,
  createToolHandlers,
  registerIpc,
  withEventBroadcast,
  type IpcDeps,
  type IpcMainLike
} from '../../src/main/ipc'
import { slackAsk, type SlackAsk } from '../../src/main/alerts/alertService'
import { lookAtFolder } from '../../src/main/git/restore'
import { applyJiraToStore } from '../../src/main/jira/applySync'
import { createOpenFile, runEditor } from '../../src/main/openFile'
import { createOpenLink } from '../../src/main/openLink'
import { NO_PERMALINK, type InboxItemInput } from '../../src/main/server/mcpTools'
import { mergeDuplicates } from '../../src/main/store/mergeDuplicates'
import { createSettingsWriter } from '../../src/main/store/settingsWriter'
import type { JiraIssue } from '../../src/main/jira/jiraMoves'
import { createSessionManager, type CommandOutcome, type PasteOutcome, type SessionManager } from '../../src/main/sessions/sessionManager'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { createPromptPackStore } from '../../src/main/prompts/promptPackStore'
import { createThemeStore } from '../../src/main/themes/themeStore'
import { trackedThreads } from '../../src/main/watcher/checkPrompt'
import { markDone } from '../../src/main/watcher/slackTicket'
import { asks as asksInTeams, CHANNEL, teamsRef, tsOf } from '../shared/teams'

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']
const caps: Capabilities = {
  version: '2.1.352',
  supported: true,
  verified: true,
  floor: '2.1.259',
  sessionIdFlag: true,
  appendSystemPromptFile: true,
  pluginDir: true,
  permissionModeFlag: true,
  permissionModeDontAsk: true,
  httpHooks: true,
  toolsFlag: true,
  permissionRequestHook: true,
  extendedHookEvents: false,
  noSessionPersistence: false,
  outputStyleSetting: false,
  attributionSetting: false, loadSettings: false,
  planHook: false,
  sideChat: false,
  sessionList: false,
  memoryHooks: false
}
const okInfo: ClaudeInfo = { binary: '/bin/claude', version: caps.version, caps }

type Handler = (event: unknown, ...args: unknown[]) => unknown

let root: string
let store: TicketStore
let handlers: Map<string, Handler>
let listeners: Map<string, Handler>
let sent: Array<[string, unknown[]]>
let info: ClaudeInfo
let sessions: SessionManager & {
  startCalls: unknown[][]
  emitData(id: string, d: string, seq?: number): void
  emitRunning(ids: string[]): void
  emitNotice(id: string, m: string): void
  emitChanged(t: Ticket): void
  emitStartFailed(id: string, p: StartProblem): void
}
let ipcMain: IpcMainLike

const call = (channel: string, ...args: unknown[]): Promise<unknown> => {
  const fn = handlers.get(channel)
  if (!fn) throw new Error(`no handler for ${channel}`)
  return Promise.resolve().then(() => fn({}, ...args))
}
const sentOn = (channel: string): unknown[][] => sent.filter(([c]) => c === channel).map(([, a]) => a)

function fakeSessions(s: TicketStore): typeof sessions {
  const data = new Set<(id: string, d: string, seq: number) => void>()
  const running = new Set<(ids: string[]) => void>()
  const notices = new Set<(id: string, m: string) => void>()
  const changes = new Set<(t: Ticket) => void>()
  const failed = new Set<(id: string, p: StartProblem) => void>()
  const startCalls: unknown[][] = []
  const writes: unknown[][] = []
  const stops: string[] = []
  const fake = {
    startCalls,
    stops,
    writes,
    start: async (id: string, opts: unknown) => {
      startCalls.push([id, opts])
      const t = await s.get(id)
      if (!t) throw new Error('Unknown ticket')
      return { ...t, sessionId: '11111111-1111-4111-8111-111111111111' }
    },
    resume: async (id: string) => {
      const t = await s.get(id)
      if (!t) throw new Error('Unknown ticket')
      return t
    },
    lookAtFolder: async () => ({ is: 'there' }),
    restore: async () => ({ ok: false, folder: { is: 'there' } }),
    write: (...a: unknown[]) => void writes.push(['write', ...a]),
    resize: (...a: unknown[]) => void writes.push(['resize', ...a]),
    stop: (id: string) => void stops.push(id),
    snapshot: () => ({ text: 'scroll', seq: 7 }),
    keepLastScreen: vi.fn(),
    prefills: [] as unknown[][],
    asked: [] as unknown[][],
    planAnswer: 'ok' as ReturnType<SessionManager['askPlan']>,
    askPlan: (...a: unknown[]) => (fake.asked.push(a), fake.planAnswer),
    hearsPlans: () => fake.planAnswer !== 'no-hook',
    prefill: (...a: unknown[]): ReturnType<SessionManager['prefill']> => (fake.isBehindPlan ? 'text-in-prompt' : fake.takesText && fake.prefills.push(a) > 0 ? 'ok' : 'not-ready'),
    isBehindPlan: false,
    takesText: true,
    prefillPending: (id: string) => id === 'tk1' && fake.pending,
    pending: false,
    isRunning: (id: string) => id === 'tk1',
    running: () => ['tk1'],
    active: () => ['tk1'],
    onRunningChanged: (cb: (ids: string[]) => void) => (running.add(cb), () => void running.delete(cb)),
    emitRunning: (ids: string[]) => running.forEach((cb) => cb(ids)),
    onData: (cb: (id: string, d: string, seq: number) => void) => (data.add(cb), () => void data.delete(cb)),
    onNotice: (cb: (id: string, m: string) => void) => (notices.add(cb), () => void notices.delete(cb)),
    emitData: (id: string, d: string, seq = 1) => data.forEach((cb) => cb(id, d, seq)),
    emitNotice: (id: string, m: string) => notices.forEach((cb) => cb(id, m)),
    onTicketChanged: (cb: (t: Ticket) => void) => (changes.add(cb), () => void changes.delete(cb)),
    emitChanged: (t: Ticket) => changes.forEach((cb) => cb(t)),
    onStartFailed: (cb: (id: string, p: StartProblem) => void) => (failed.add(cb), () => void failed.delete(cb)),
    emitStartFailed: (id: string, p: StartProblem) => failed.forEach((cb) => cb(id, p)),
    folders: () => []
  }
  return fake as unknown as typeof sessions
}

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: 'tk1',
  source: 'jira',
  key: 'SHOP-1',
  title: 'Fix it',
  createdAt: 1,
  updatedAt: 1,
  done: false,
  ...over
})

function setup(extra: Partial<IpcDeps> = {}): void {
  const claude: ClaudeInfoSource = { info: async () => info, invalidate: vi.fn() }
  registerIpc({
    ipcMain,
    broadcast: (channel, ...args) => void sent.push([channel, args]),
    store,
    settings: createSettingsWriter({ store }),
    sessions,
    claude,
    pickRepo: async () => '/picked',
    openFile: async () => undefined,
    now: () => 1000,
    ...extra
  })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-ipc-'))
  handlers = new Map()
  listeners = new Map()
  sent = []
  info = okInfo
  ipcMain = {
    handle: (c, fn) => void handlers.set(c, fn),
    on: (c, fn) => void listeners.set(c, fn)
  }
  store = withEventBroadcast(createTicketStore(root), (channel, ...args) => void sent.push([channel, args]))
  sessions = fakeSessions(store)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

describe('what a ticket session loads', () => {
  const view = { plugins: [{ id: 'notes@team' }] }
  it('gives the plugins of the user’s Claude Code, and says when that is too old for the choice', async () => {
    info = { ...okInfo, caps: { ...okInfo.caps!, loadSettings: true } }
    setup({ sessionPlugins: async () => view })
    expect(await call(IPC.settingsSessionPlugins)).toEqual(view)
    info = { ...okInfo, caps: { ...okInfo.caps!, loadSettings: false } }
    expect(await call(IPC.settingsSessionPlugins)).toEqual({ plugins: [], tooOld: true })
  })
})

describe('a new ticket that is made somewhere else too', () => {
  const request = { project: { site: 'example.atlassian.net', key: 'SHOP' }, typeId: '3', readAt: 1, title: 'x', description: '', values: { components: ['100'], customfield_1: 'a' }, todo: false }

  it('hands on what the window has filled in, and nothing in another form', async () => {
    const createIssue = vi.fn(async () => ({ ok: false as const, reason: 'x' }))
    const createWithNote = vi.fn(async () => ({ ok: false as const, reason: 'x' }))
    setup({ newIssues: { createIssue, isMaking: () => false } as unknown as IpcDeps['newIssues'], notes: { createWithNote } as unknown as IpcDeps['notes'] })
    await call(IPC.newTicketCreateIssue, request)
    expect(createIssue).toHaveBeenCalledExactlyOnceWith(request)
    for (const bad of [{ ...request, project: { site: 'evil.example.com', key: 'SHOP' } }, { ...request, project: { ...request.project, key: 'SHOP" OR 1' } }, { ...request, typeId: '3/../x' }, { ...request, assignee: 'x' }, { ...request, values: { a: 7 } }]) {
      await expect(call(IPC.newTicketCreateIssue, bad)).rejects.toThrow(/^Invalid input/)
    }
    const note = { title: 'x', todo: true, how: 'draft' }
    await call(IPC.newTicketWithNote, note)
    expect(createWithNote).toHaveBeenCalledExactlyOnceWith(note)
    for (const bad of [{ ...note, how: 'schedule' }, { ...note, to: 'U0EXAMPLE9' }]) await expect(call(IPC.newTicketWithNote, bad)).rejects.toThrow(/^Invalid input/)
  })

  it('where there is no way each says so, and makes nothing', async () => {
    setup()
    for (const [channel, ...args] of [[IPC.newTicketIssueWay], [IPC.newTicketCreateIssue, request], [IPC.newTicketNoteWay], [IPC.newTicketWithNote, { title: 'x', todo: true, how: 'draft' }]] as const) {
      expect(await call(channel, ...args)).toMatchObject({ ok: false })
    }
    expect(await store.listAll()).toEqual([])
  })

  it('one whose issue is on its way is not in the list yet, and nothing starts in one of which nobody knows it', async () => {
    const jiraNew = { site: 'example.atlassian.net', key: 'SHOP', title: 'x', at: 1, isOpen: true as const }
    const t: Ticket = { id: 'a', source: 'manual', key: 'TD-1', title: 'x', createdAt: 1, updatedAt: 1, done: false, jiraNew }
    await store.upsert(t)
    let isMaking = true
    setup({ newIssues: { isMaking: () => isMaking } as unknown as IpcDeps['newIssues'] })
    expect(await call(IPC.ticketsList)).toEqual([])
    isMaking = false
    expect(await call(IPC.ticketsList)).toEqual([t])
    await expect(call(IPC.ticketsStart, 'a', { mode: 'no-copy' })).rejects.toThrow('Jira may have made an issue for TD-1.')
    expect(sessions.startCalls).toEqual([])
    await store.update('a', (cur) => ({ ...cur, jiraNew: { ...jiraNew, isOpen: undefined } }))
    await call(IPC.ticketsStart, 'a', { mode: 'no-copy' })
    expect(sessions.startCalls).toHaveLength(1)
  })
})

describe('a session that the user had begun himself', () => {
  const TALK = '55555555-5555-4555-8555-555555555555'
  it('is listed and taken over by its id alone, and the window hears of the ticket', async () => {
    const made = ticket({ id: 'n', key: 'TD-1' })
    const takeOver = { sessions: vi.fn(async () => ({ ok: true as const, sessions: [], isWhole: true })), takeOver: vi.fn(async () => ({ ok: true as const, ticket: made, says: 'x' })) }
    setup({ takeOver })
    expect(await call(IPC.newTicketSessions)).toEqual({ ok: true, sessions: [], isWhole: true })
    expect(await call(IPC.newTicketTakeOver, TALK)).toEqual({ ok: true, ticket: made, says: 'x' })
    expect(takeOver.takeOver.mock.calls).toEqual([[TALK]])
    expect(sentOn(IPC.ticketsOnChanged)).toEqual([[made]])
    for (const bad of ['--resume', '', { sessionId: TALK }, '/work/web-shop']) await expect(call(IPC.newTicketTakeOver, bad)).rejects.toThrow(/^Invalid input/)
    expect(takeOver.takeOver).toHaveBeenCalledTimes(1)
  })
  it('is refused with a reason where there is nobody to ask, and tells nobody of one that was not made', async () => {
    setup()
    expect(await call(IPC.newTicketSessions)).toEqual({ ok: false, reason: 'Claude Code cannot be asked here.' })
    setup({ takeOver: { sessions: vi.fn(), takeOver: async () => ({ ok: false, reason: 'no' }) } })
    expect(await call(IPC.newTicketTakeOver, TALK)).toEqual({ ok: false, reason: 'no' })
    expect(sentOn(IPC.ticketsOnChanged)).toEqual([])
  })
})

describe('images and files for Claude Code', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])
  const GIF = new Uint8Array([...Buffer.from('GIF89a'), 1])
  const LARGE = new Uint8Array(MAX_IMAGE_BYTES + 1)
  LARGE.set(PNG)
  let dir: string
  let pasted: Array<[id: string, text: string]>
  let answer: PasteOutcome
  let asking: boolean
  let checked: string[][]

  const start = (extra: Partial<IpcDeps> = {}): void =>
    setup({
      pastedDir: dir,
      sessions: { ...sessions, pasteWhenReady: async (id, text) => (pasted.push([id, text]), answer), asksTrust: () => asking },
      ...extra
    })
  beforeEach(() => {
    // As the real one: a space in "Application Support".
    dir = join(root, 'App Support', 'pasted')
    pasted = []
    answer = 'ok'
    asking = false
    checked = []
    start()
  })
  const saved = (): Promise<string[]> => readdir(dir).catch(() => [])
  const refused = (reason: string) => ({ ok: false, reason })

  it('saves the images of one paste and pastes their paths together, with a space after them', async () => {
    expect(await call(IPC.terminalPasteImage, 'tk1', PNG, GIF)).toEqual({ ok: true })
    const files = await saved()
    expect(files.map((f) => f.split('.').pop()).sort()).toEqual(['gif', 'png'])
    const at = (ext: string): string => join(dir, files.find((f) => f.endsWith(ext)) ?? '').replaceAll(' ', '\\ ')
    expect(pasted).toEqual([['tk1', `${at('png')} ${at('gif')} `]])
  })

  it('saves nothing when no session runs, or when one of them is no image or too large', async () => {
    expect(await call(IPC.terminalPasteImage, 'other', PNG)).toEqual(refused(PASTE_REFUSED.notRunning))
    expect(await call(IPC.terminalPasteImage, 'tk1', PNG, new Uint8Array([1, 2, 3]))).toEqual(refused(PASTE_REFUSED.notAnImage))
    expect(await call(IPC.terminalPasteImage, 'tk1', LARGE)).toEqual(refused('That image is over 20 MB'))
    expect(pasted).toEqual([])
    expect(await saved()).toEqual([])
  })

  it('takes 10 images at a time, and not one of 11', async () => {
    expect(await call(IPC.terminalPasteImage, 'tk1', ...new Array<Uint8Array>(10).fill(PNG))).toEqual({ ok: true })
    expect(await saved()).toHaveLength(10)
    expect(await call(IPC.terminalPasteImage, 'tk1', ...new Array<Uint8Array>(11).fill(PNG))).toEqual(refused('Paste at most 10 images at a time'))
    expect(await saved()).toHaveLength(10)
    expect(pasted).toHaveLength(1)
  })

  it('keeps an image only when its path went in', async () => {
    answer = 'not-ready'
    expect(await call(IPC.terminalPasteImage, 'tk1', PNG)).toEqual(refused(PASTE_REFUSED.notReady))
    answer = 'trust-question'
    expect(await call(IPC.terminalPasteImage, 'tk1', PNG)).toEqual(refused(PASTE_REFUSED.trustQuestion))
    expect(pasted).toHaveLength(2)
    expect(await saved()).toEqual([])
  })

  it('names the trust question first, whatever else is wrong, and touches nothing meanwhile', async () => {
    asking = true
    start({ checkFiles: async (paths) => (checked.push(paths), 'missing') })
    const TRUST = refused('Answer the trust question first')
    for (const images of [[PNG], [LARGE], [new Uint8Array([1])], new Array<Uint8Array>(11).fill(PNG)]) {
      expect(await call(IPC.terminalPasteImage, 'tk1', ...images)).toEqual(TRUST)
    }
    for (const paths of [['/a'], ['a'], [], new Array<string>(51).fill('/a')]) expect(await call(IPC.terminalDropFiles, 'tk1', paths)).toEqual(TRUST)
    expect(await saved()).toEqual([])
    expect(checked).toEqual([])
    expect(pasted).toEqual([])
  })

  it('says only that an image could not be saved, never where', async () => {
    await writeFile(join(root, 'App Support'), 'a file in the way')
    expect(await call(IPC.terminalPasteImage, 'tk1', PNG)).toEqual(refused(PASTE_REFUSED.notSaved))
  })

  it('takes nothing but bytes: no path to read, and no name to write to', async () => {
    for (const args of [['tk1'], ['tk1', '/etc/passwd'], ['tk1', PNG, '/tmp/x.png'], ['../x', PNG]]) {
      await expect(call(IPC.terminalPasteImage, ...args)).rejects.toThrow(/^Invalid input/)
    }
    expect(await saved()).toEqual([])
  })

  it('pastes the paths of dropped files and folders in one go, with a space after them, without reading or copying them', async () => {
    const [file, folder] = [join(root, 'notes (1).txt'), join(root, 'a folder')]
    await writeFile(file, 'x')
    await chmod(file, 0o000)
    await mkdir(folder)
    expect(await call(IPC.terminalDropFiles, 'tk1', [file, folder])).toEqual({ ok: true })
    expect(pasted).toEqual([['tk1', `${root}/notes\\ \\(1\\).txt ${root}/a\\ folder `]])
    expect(await saved()).toEqual([])
  })

  it('refuses a drop as a whole when one file is not on disk, is gone, or is no full path', async () => {
    const file = join(root, 'a.txt')
    await writeFile(file, 'x')
    for (const bad of ['', join(root, 'gone.txt'), 'a.txt', '~/a.txt', 'file:///etc/passwd', `${file}\0`]) {
      expect(await call(IPC.terminalDropFiles, 'tk1', [file, bad]), bad).toEqual(refused(PASTE_REFUSED.noPath))
    }
    expect(await call(IPC.terminalDropFiles, 'tk1', [])).toEqual(refused(PASTE_REFUSED.noPath))
    expect(pasted).toEqual([])
  })

  it('takes 50 files at a time, and looks at none of 51', async () => {
    start({ checkFiles: async (paths) => (checked.push(paths), 'there') })
    const files = Array.from({ length: 51 }, (_, i) => `/a/${i}`)
    expect(await call(IPC.terminalDropFiles, 'tk1', files)).toEqual(refused('Drop at most 50 files at a time'))
    expect(checked).toEqual([])
    expect(await call(IPC.terminalDropFiles, 'tk1', files.slice(1))).toEqual({ ok: true })
    expect(checked).toEqual([files.slice(1)])
  })

  it('says when a file cannot be reached', async () => {
    start({ checkFiles: async () => 'unreachable' })
    expect(await call(IPC.terminalDropFiles, 'tk1', ['/Volumes/away/a.txt'])).toEqual(refused("That file can't be reached"))
    expect(pasted).toEqual([])
  })

  it('refuses a name with a control character instead of pasting another one', async () => {
    const file = join(root, 'a\x1b[201~\rb.txt')
    await writeFile(file, 'x')
    expect(await call(IPC.terminalDropFiles, 'tk1', [file])).toEqual(refused(PASTE_REFUSED.oddName))
    expect(pasted).toEqual([])
  })

  it('does not say whether a file exists when no session runs', async () => {
    const file = join(root, 'a.txt')
    await writeFile(file, 'x')
    for (const path of [file, join(root, 'gone.txt')]) {
      expect(await call(IPC.terminalDropFiles, 'other', [path])).toEqual(refused(PASTE_REFUSED.notRunning))
    }
  })
})

describe('IPC channel names', () => {
  it('are unique', () => {
    const values = Object.values(IPC)
    expect(new Set(values).size).toBe(values.length)
  })
})

describe('tickets', () => {
  it('rejects a malformed create payload with a zod error and writes nothing', async () => {
    setup()
    await expect(call(IPC.ticketsCreate, { title: 42 })).rejects.toThrow(/^Invalid input/)
    await expect(call(IPC.ticketsCreate)).rejects.toThrow(/^Invalid input/)
    expect(await store.list()).toEqual([])
  })

  it('creates manual tickets with a valid id and sequential keys, then broadcasts', async () => {
    setup()
    const a = (await call(IPC.ticketsCreate, { title: 'First' })) as Ticket
    const b = (await call(IPC.ticketsCreate, { title: 'Second' })) as Ticket
    const c = (await call(IPC.ticketsCreate, { title: 'Third', key: 'CUSTOM-9' })) as Ticket
    expect(a.id).toMatch(TICKET_ID_PATTERN)
    expect([a.key, b.key, c.key]).toEqual(['TD-1', 'TD-2', 'CUSTOM-9'])
    expect(a).toMatchObject({ source: 'manual', done: false, createdAt: 1000 })
    expect((await store.list()).length).toBe(3)
    expect(sentOn(IPC.ticketsOnChanged).length).toBe(3)
  })

  it('marks done and broadcasts', async () => {
    await store.upsert(ticket())
    setup()
    const t = (await call(IPC.ticketsMarkDone, 'tk1')) as Ticket
    expect(t.done).toBe(true)
    expect((await store.get('tk1'))?.done).toBe(true)
    expect(sentOn(IPC.ticketsOnChanged)).toEqual([[t]])
  })

  it('rejects an invalid ticket id before touching the store', async () => {
    setup()
    await expect(call(IPC.ticketsMarkDone, '../x')).rejects.toThrow(/^Invalid input/)
  })

  it('start forwards to the session manager and broadcasts', async () => {
    const r = await realpath(await mkdtemp(join(tmpdir(), 'td-ipc-start-')))
    await store.writeSettings({ ...defaultSettings, repos: [{ path: r, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
    await store.upsert(ticket())
    setup()
    const t = (await call(IPC.ticketsStart, 'tk1', { mode: 'new-branch', repoPath: r })) as Ticket
    expect(t.sessionId).toBe('11111111-1111-4111-8111-111111111111')
    expect(sessions.startCalls).toEqual([['tk1', { mode: 'new-branch', repoPath: r }]])
    expect(sentOn(IPC.ticketsOnChanged).length).toBe(1)
    await rm(r, { recursive: true, force: true, maxRetries: 5 })
  })

  it('start and create reject repos that are not allow-listed, relative, or branches starting with -', async () => {
    const stranger = await realpath(await mkdtemp(join(tmpdir(), 'td-ipc-stranger-')))
    await store.upsert(ticket())
    setup()
    await expect(call(IPC.ticketsStart, 'tk1', { mode: 'new-branch', repoPath: stranger })).rejects.toThrow('Repository not allowed')
    await expect(call(IPC.ticketsCreate, { title: 'x', repoPath: stranger })).rejects.toThrow('Repository not allowed')
    await expect(call(IPC.ticketsCreate, { title: 'x', repoPath: 'rel/path' })).rejects.toThrow(/^Invalid input/)
    await expect(call(IPC.ticketsStart, 'tk1', { mode: 'existing-branch', branch: '--force' })).rejects.toThrow(/^Invalid input/)
    expect(sessions.startCalls).toEqual([])
    await rm(stranger, { recursive: true, force: true, maxRetries: 5 })
  })

  it('a picked folder that is no git repository is refused, and not allowed either', async () => {
    const plain = await realpath(await mkdtemp(join(tmpdir(), 'td-ipc-plain-')))
    setup({ pickRepo: async () => plain })
    await expect(call(IPC.settingsPickRepo)).rejects.toThrow(`${plain} is not a git repository. Pick the folder of one repository.`)
    await expect(call(IPC.ticketsCreate, { title: 'x', repoPath: plain })).rejects.toThrow('Repository not allowed')
    await rm(plain, { recursive: true, force: true, maxRetries: 5 })
  })

  it('names the saved repos in which nothing can start, and why', async () => {
    const plain = await realpath(await mkdtemp(join(tmpdir(), 'td-ipc-plain-')))
    const repo = await realpath(await mkdtemp(join(tmpdir(), 'td-ipc-good-')))
    await git(repo, ['init', '-q'])
    setup()
    const row = (path: string) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}' })
    await store.writeSettings({ ...defaultSettings, repos: [row(plain), row(repo), row('/gone/app')] })
    expect(await call(IPC.settingsRepoProblems)).toEqual({
      [plain]: `${plain} is not a git repository. Pick the folder of one repository.`,
      '/gone/app': '/gone/app is no longer there.'
    })
    await rm(repo, { recursive: true, force: true, maxRetries: 5 })
    await rm(plain, { recursive: true, force: true, maxRetries: 5 })
  })

  it('a repo returned by pickRepo is allowed for the rest of the run', async () => {
    const picked = await realpath(await mkdtemp(join(tmpdir(), 'td-ipc-picked-')))
    await git(picked, ['init', '-q'])
    setup({ pickRepo: async () => picked })
    await expect(call(IPC.ticketsCreate, { title: 'x', repoPath: picked })).rejects.toThrow('Repository not allowed')
    expect(await call(IPC.settingsPickRepo)).toBe(picked)
    const t = (await call(IPC.ticketsCreate, { title: 'x', repoPath: picked })) as Ticket
    expect(t.repoPath).toBe(picked)
    await rm(picked, { recursive: true, force: true, maxRetries: 5 })
  })

  it('rejects an invalid user-supplied key and numbers two concurrent creates differently', async () => {
    setup()
    await expect(call(IPC.ticketsCreate, { title: 'x', key: '../evil' })).rejects.toThrow('Invalid ticket key')
    const [a, b] = (await Promise.all([call(IPC.ticketsCreate, { title: 'a' }), call(IPC.ticketsCreate, { title: 'b' })])) as Ticket[]
    expect(new Set([a?.key, b?.key]).size).toBe(2)
  })

  describe('To do', () => {
    const [T1, T2] = ['1700000000.000100', '1700000010.000100']
    const thread = (over: Partial<Ticket> = {}): Ticket =>
      ticket({
        id: 'slack-1',
        source: 'slack',
        key: 'SLACK-1',
        slack: {
          channel: '#x',
          author: 'Jane Doe',
          channelId: 'C0123ABCD',
          permalink: 'https://x.slack.com/archives/C0123ABCD/p1700000000000100',
          threadTs: T1,
          messages: [{ ts: T1, author: 'Jane Doe', text: 'a', mentionsMe: true }, { ts: T2, author: 'Jane Doe', text: 'b' }]
        },
        ...over
      })

    it('tags a ticket and a message, tells the window, and it is there after a restart', async () => {
      await store.upsert(thread())
      setup()
      expect(await call(IPC.ticketsSetTodo, 'slack-1', true)).toMatchObject({ todo: { at: 1000 } })
      const t = (await call(IPC.ticketsSetTodo, 'slack-1', true, T2)) as Ticket
      expect(t.todo).toEqual({ at: 1000, messages: [T2], whole: true })
      expect(sentOn(IPC.ticketsOnChanged).at(-1)).toEqual([t])
      expect(await createTicketStore(root).get('slack-1')).toEqual(t)
      expect((await call(IPC.ticketsSetTodo, 'slack-1', false)) as Ticket).not.toHaveProperty('todo')
      expect(await createTicketStore(root).get('slack-1')).not.toHaveProperty('todo')
    })

    it('a tag is no news: the ticket is not newer for it; one that is done is open again', async () => {
      await store.upsert(thread({ updatedAt: 7 }))
      await store.upsert(ticket({ id: 'over', done: true, updatedAt: 7 }))
      setup()
      expect(await call(IPC.ticketsSetTodo, 'slack-1', true)).toMatchObject({ createdAt: 1, updatedAt: 7 })
      expect(await call(IPC.ticketsSetTodo, 'over', true)).toMatchObject({ done: false, updatedAt: 1000, todo: { at: 1000 } })
    })

    it('marked done and tagged again it is as it was', async () => {
      await store.upsert(thread({ todo: { at: 5, messages: [T1] } }))
      setup()
      expect(await call(IPC.ticketsMarkDone, 'slack-1')).toMatchObject({ done: true })
      expect(await call(IPC.ticketsSetTodo, 'slack-1', true)).toMatchObject({ done: false, todo: { at: 5, messages: [T1] } })
    })

    it('refuses a message that the ticket does not have, but takes the tag off one that is gone', async () => {
      await store.upsert(thread({ todo: { at: 5, messages: ['1600000000.000100', T1] } }))
      setup()
      await expect(call(IPC.ticketsSetTodo, 'slack-1', true, '1700000099.000100')).rejects.toThrow('That message is not in this ticket any more.')
      expect(await call(IPC.ticketsSetTodo, 'slack-1', false, '1600000000.000100')).toMatchObject({ todo: { at: 5, messages: [T1] } })
      // It has neither the message nor its tag now: that lives on in another ticket, or nowhere.
      await expect(call(IPC.ticketsSetTodo, 'slack-1', false, '1600000000.000100')).rejects.toThrow('That message is not in this ticket any more.')
      await expect(call(IPC.ticketsSetTodo, 'slack-1', true, 'x')).rejects.toThrow(/^Invalid input/)
      await expect(call(IPC.ticketsSetTodo, 'slack-1', 'yes')).rejects.toThrow(/^Invalid input/)
      await expect(call(IPC.ticketsSetTodo, 'nobody', true)).rejects.toThrow('Unknown ticket: nobody')
      await expect(call(IPC.ticketsSetTodo, 'watcher', true)).rejects.toThrow('managed by the app')
    })

    it('waits for a report that is being saved: neither of the two writes over the other', async () => {
      await store.upsert(thread())
      setup()
      const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => 1_700_100_000_000 })
      const item: InboxItemInput = { channel: '#x', author: 'Jane Doe', permalink: `https://x.slack.com/archives/C0123ABCD/p1700000020000100?thread_ts=${T1}&cid=C0123ABCD`, threadTs: T1, text: 'c', messages: [{ ts: '1700000020.000100', author: 'Jane Doe', text: 'c', threadTs: T1, mentionsMe: true }] }
      await Promise.all([tools.addToInbox(item, { sessionId: 'w' }), call(IPC.ticketsSetTodo, 'slack-1', true, T1)])
      expect(await store.get('slack-1')).toMatchObject({ todo: { messages: [T1] }, slack: { messages: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] } })
    })

    it('"Not for me" is kept on the thread of the ticket, and changes nothing else', async () => {
      await store.upsert(thread({}))
      setup()
      const was = (await store.get('slack-1'))!
      const said = (await call(IPC.ticketsNotForMe, 'slack-1')) as Ticket
      expect(said).toEqual({ ...was, slack: { ...was.slack!, notForMe: true } })
      expect(await store.get('slack-1')).toEqual(said)
    })

    it('opens a done ticket again without a tag: its asks wait, the window is told, and it is there after a restart', async () => {
      await store.upsert(thread({ todo: { at: 5, messages: [T1] } }))
      setup()
      const done = (await call(IPC.ticketsMarkDone, 'slack-1')) as Ticket
      expect(isWaiting(done)).toBe(false)
      const open = (await call(IPC.ticketsReopen, 'slack-1')) as Ticket
      expect([open.done, isWaiting(open), open.todo, open.updatedAt]).toEqual([false, true, undefined, 1000])
      expect(sentOn(IPC.ticketsOnChanged).at(-1)).toEqual([open])
      expect(await createTicketStore(root).get('slack-1')).toEqual(open)
      // A second click changes nothing, and To do gives back what was ticked.
      expect(await call(IPC.ticketsReopen, 'slack-1')).toEqual(open)
      expect(((await call(IPC.ticketsSetTodo, 'slack-1', true)) as Ticket).todo).toEqual({ at: 5, messages: [T1] })
    })

    it('opens none that is not there, nor the watcher', async () => {
      setup()
      await expect(call(IPC.ticketsReopen, 'nobody')).rejects.toThrow('Unknown ticket: nobody')
      await expect(call(IPC.ticketsReopen, 'watcher')).rejects.toThrow('The watcher is managed by the app')
      await expect(call(IPC.ticketsReopen, '../x')).rejects.toThrow(/^Invalid input/)
    })

    it('waits for a split: a tag never falls between its two writes', async () => {
      const { slack } = thread()
      const split = (): Promise<unknown> => call(IPC.ticketsSplitThread, 'ABC-1', 'C0123ABCD', T1)
      const tag = (): Promise<unknown> => call(IPC.ticketsSetTodo, 'ABC-1', true, T1)
      const host = ticket({ id: 'ABC-1', key: 'ABC-1', linked: [slack!] })
      setup()
      await store.upsert(host)
      // Tagged a moment too late, the user is told so: the message is in another ticket by now.
      const [own, late] = await Promise.allSettled([split(), tag()])
      expect(own.status).toBe('fulfilled')
      expect(late).toMatchObject({ status: 'rejected', reason: { message: 'That message is not in this ticket any more.' } })
      // And a moment before, it goes along.
      await rm(join(root, 'tickets'), { recursive: true })
      await store.upsert(host)
      await Promise.all([tag(), split()])
      expect((await store.list()).map((t) => [t.source, t.todo])).toEqual(expect.arrayContaining([['slack', { at: 1000, messages: [T1] }], ['jira', undefined]]))
    })

    it('a tag taken off a message that a split has just moved is refused, and is still there in the new ticket', async () => {
      const { slack } = thread()
      setup()
      await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1', linked: [slack!], todo: { at: 5, messages: [T1] } }))
      const [own, late] = await Promise.allSettled([call(IPC.ticketsSplitThread, 'ABC-1', 'C0123ABCD', T1), call(IPC.ticketsSetTodo, 'ABC-1', false, T1)])
      expect(late).toMatchObject({ status: 'rejected', reason: { message: 'That message is not in this ticket any more.' } })
      expect(await store.get((own as PromiseFulfilledResult<Ticket>).value.id)).toMatchObject({ todo: { at: 5, messages: [T1] } })
    })

    it('taken out by its row and put back by it, a thread has its tagged messages again; not after a report with news', async () => {
      const todo = { at: 5, messages: [T1, T2] }
      await store.upsert(thread({ todo }))
      setup()
      expect(await call(IPC.ticketsSetTodo, 'slack-1', false)).not.toHaveProperty('todo')
      const back = (await call(IPC.ticketsSetTodo, 'slack-1', true)) as Ticket
      expect(back.todo).toEqual(todo)
      expect(back).not.toHaveProperty('takenOut')
      await call(IPC.ticketsSetTodo, 'slack-1', false)
      const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => 1_700_100_000_000 })
      await tools.addToInbox({ channel: '#x', author: 'Jane Doe', permalink: `https://x.slack.com/archives/C0123ABCD/p1700000020000100?thread_ts=${T1}&cid=C0123ABCD`, threadTs: T1, text: 'c', messages: [{ ts: '1700000020.000100', author: 'Jane Doe', text: 'c', threadTs: T1, mentionsMe: true }] }, { sessionId: 'w' })
      expect(((await call(IPC.ticketsSetTodo, 'slack-1', true)) as Ticket).todo).toEqual({ at: 1000 })
    })

    it('a line becomes a manual ticket in one write, and two quick ones get two keys', async () => {
      setup()
      const [a, b] = (await Promise.all([call(IPC.ticketsAddTodo, ' Call the vet '), call(IPC.ticketsAddTodo, 'Water the plants')])) as Ticket[]
      expect(a).toMatchObject({ source: 'manual', key: 'TD-1', title: 'Call the vet', todo: { at: 1000 }, done: false })
      expect(a).not.toHaveProperty('description')
      expect(b?.key).toBe('TD-2')
      expect(sentOn(IPC.ticketsOnChanged).map(([t]) => (t as Ticket).todo)).toEqual([{ at: 1000 }, { at: 1000 }])
      const long = `${'word '.repeat(60)}end`
      expect(await call(IPC.ticketsAddTodo, long)).toMatchObject({ title: expect.stringMatching(/^word .{100,199}…$/) as string, description: long })
      await expect(call(IPC.ticketsAddTodo, '   ')).rejects.toThrow(/^Invalid input/)
      expect(await store.list()).toHaveLength(3)
    })

    it('the New ticket window can make one too, with all its fields', async () => {
      setup()
      expect(await call(IPC.ticketsCreate, { title: 'Look at the logs', key: 'LOGS-1', description: 'all of them', todo: true })).toMatchObject({ key: 'LOGS-1', description: 'all of them', todo: { at: 1000 } })
      expect(await call(IPC.ticketsCreate, { title: 'Now' })).not.toHaveProperty('todo')
    })
  })

  describe('a ticket that went into another one', () => {
    beforeEach(async () => {
      await store.upsert(ticket({ id: 'gone', key: 'SLACK-1', source: 'slack', mergedInto: 'host' }))
      setup()
    })

    it('is sent to the window, so that its id still leads to the other one', async () => {
      await store.upsert(ticket({ id: 'host', key: 'ABC-1' }))
      expect((await call(IPC.ticketsList) as Ticket[]).map((t) => [t.id, t.mergedInto])).toEqual(expect.arrayContaining([['gone', 'host'], ['host', undefined]]))
      expect((await store.list()).map((t) => t.id)).toEqual(['host'])
    })

    it.each([
      ['start', IPC.ticketsStart, [{ mode: 'new-branch' }]],
      ['resume', IPC.ticketsResume, []],
      ['look at the folder', IPC.ticketsLookAtFolder, []],
      ['restore', IPC.ticketsRestore, ['a'.repeat(64)]],
      ['mark done', IPC.ticketsMarkDone, []],
      ['reopen', IPC.ticketsReopen, []],
      ['tag', IPC.ticketsSetTodo, [true]]
    ])('a late click on %s says where it is, and changes nothing', async (_name, channel, args) => {
      await store.upsert(ticket({ id: 'host', key: 'ABC-1' }))
      const before = await store.listAll()
      await expect(call(channel, 'gone', ...args)).rejects.toThrow('SLACK-1 is part of ABC-1 now.')
      expect(await store.listAll()).toEqual(before)
      expect(sessions.startCalls).toEqual([])
    })

    it('is a normal ticket when the other one is not there', async () => {
      expect(await call(IPC.ticketsMarkDone, 'gone')).toMatchObject({ id: 'gone', done: true })
    })
  })

  /** Says when the side conversations are kept away, and until when. */
  const awayIn = (order: string[]): NonNullable<IpcDeps['side']> => ({
    leave: async () => undefined,
    async away(ids, work) {
      await new Promise((r) => setTimeout(r, 20))
      order.push(`left ${ids.join()}`)
      const result = await work()
      order.push(`back ${ids.join()}`)
      return result
    }
  })

  it('a restore begins only once the side conversation is over', async () => {
    const order: string[] = []
    setup({
      side: awayIn(order),
      sessions: { ...sessions, restore: async (id) => (order.push(`restore ${id}`), { ok: false as const, folder: { is: 'there' as const } }) }
    })
    await call(IPC.ticketsRestore, 'tk1', 'a'.repeat(64))
    expect(order).toEqual(['left tk1', 'restore tk1', 'back tk1'])
  })

  it('a restore sends the ticket to the window only when the folder was made; the rest is the answer', async () => {
    await store.upsert(ticket())
    setup()
    const seal = 'a'.repeat(64)
    const restore = vi.spyOn(sessions, 'restore').mockResolvedValueOnce({ ok: false, folder: { is: 'there' } })
    expect(await call(IPC.ticketsRestore, 'tk1', seal)).toEqual({ ok: false, folder: { is: 'there' } })
    expect(sentOn(IPC.ticketsOnChanged)).toEqual([])
    restore.mockResolvedValueOnce({ ok: true, ticket: ticket() })
    await call(IPC.ticketsRestore, 'tk1', seal)
    expect(restore.mock.calls).toEqual([['tk1', seal], ['tk1', seal]])
    expect(sentOn(IPC.ticketsOnChanged)).toEqual([[ticket()]])
    await expect(call(IPC.ticketsRestore, 'tk1', 'no seal')).rejects.toThrow('Invalid input')
  })

  it('markDone stops a running session first', async () => {
    await store.upsert(ticket())
    setup()
    await call(IPC.ticketsMarkDone, 'tk1')
    expect((sessions as unknown as { stops: string[] }).stops).toEqual(['tk1'])
  })

  describe('the folder after "Mark done"', () => {
    const desk = () => ({ marked: vi.fn(async () => undefined), list: vi.fn(() => [{ ticketId: 'tk1', state: { is: 'waits' as const } }]), answer: vi.fn(), keep: vi.fn(), undo: vi.fn((_id: string, reopen: () => Promise<Ticket>) => reopen()), putAway: vi.fn(), removeNow: vi.fn(async () => ({ ok: true as const })) })
    beforeEach(() => store.upsert(ticket()))

    it('is asked for by a press on "Mark done" alone, after the ticket is saved, and nobody waits for it', async () => {
      const doneDesk = desk()
      const saved: Array<boolean | undefined> = []
      doneDesk.marked.mockImplementation(async () => {
        saved.push((await store.get('tk1'))?.done)
        return new Promise(() => undefined)
      })
      setup({ doneDesk })
      expect(await call(IPC.ticketsMarkDone, 'tk1')).toMatchObject({ done: true })
      expect(doneDesk.marked.mock.calls).toEqual([['tk1']])
      await vi.waitFor(() => expect(saved).toEqual([true]))
      // As when a conversation is left out: that is no word about a folder.
      await call(IPC.ticketsMarkDone, 'tk1', true)
      expect(doneDesk.marked).toHaveBeenCalledTimes(1)
    })
    it('is not touched when the ticket could not be marked done', async () => {
      const doneDesk = desk()
      setup({ doneDesk })
      await expect(call(IPC.ticketsMarkDone, 'nobody')).rejects.toThrow('Unknown ticket')
      expect(doneDesk.marked).not.toHaveBeenCalled()
    })
    it('Undo opens the ticket as Reopen does, also when nothing is known of a folder', async () => {
      const doneDesk = desk()
      setup({ doneDesk })
      await call(IPC.ticketsMarkDone, 'tk1')
      expect(await call(IPC.doneFolderUndo, 'tk1')).toMatchObject({ done: false, updatedAt: 1000 })
      expect(sentOn(IPC.ticketsOnChanged).at(-1)).toMatchObject([{ id: 'tk1', done: false }])
      setup()
      await call(IPC.ticketsMarkDone, 'tk1')
      expect(await call(IPC.doneFolderUndo, 'tk1')).toMatchObject({ done: false })
    })
    it('Reopen takes the removal back as Undo does: both go to the desk', async () => {
      const doneDesk = desk()
      setup({ doneDesk })
      await call(IPC.ticketsMarkDone, 'tk1')
      expect(await call(IPC.ticketsReopen, 'tk1')).toMatchObject({ done: false, updatedAt: 1000 })
      expect(doneDesk.undo.mock.calls.map(([id]) => id)).toEqual(['tk1'])
    })
    it('the button in Worktrees tells main which clean-up command stood there', async () => {
      const doneDesk = desk()
      setup({ doneDesk })
      await call(IPC.worktreesRemoveOfDone, 'tk1', 'make clean')
      await call(IPC.worktreesRemoveOfDone, 'tk1')
      expect(doneDesk.removeNow.mock.calls).toEqual([['tk1', 'make clean'], ['tk1', undefined]])
    })
    it('is told to the page of the app, and to the window of its ticket', async () => {
      setup({ doneDesk: desk() })
      expect(await call(IPC.doneFolderList)).toEqual([{ ticketId: 'tk1', state: { is: 'waits' } }])
      expect([await call(IPC.doneFolderRead, 'tk1'), await call(IPC.doneFolderRead, 'tk2')]).toEqual([[{ ticketId: 'tk1', state: { is: 'waits' } }], []])
      await expect(call(IPC.doneFolderAnswer, 'tk1', 'yes')).rejects.toThrow('Invalid input')
    })
  })

  it('rejects an oversized terminal write and logs dropped payloads through the debug hook', () => {
    const log = vi.fn()
    setup({ debug: log })
    listeners.get(IPC.terminalWrite)?.({}, 'tk1', 'x'.repeat(65537))
    expect((sessions as unknown as { writes: unknown[][] }).writes).toEqual([])
    expect(log).toHaveBeenCalledOnce()
    // The largest piece the window sends of a long paste.
    listeners.get(IPC.terminalWrite)?.({}, 'tk1', 'x'.repeat(MAX_TERMINAL_WRITE))
    expect((sessions as unknown as { writes: unknown[][] }).writes).toHaveLength(1)
  })

  it('start and resume reject with the plain problem text when Claude Code is unusable', async () => {
    await store.upsert(ticket())
    setup()
    const problems: ClaudeInfo[] = [
      { binary: null, version: null, caps: null, problem: 'Claude Code is not installed' },
      { binary: '/b', version: null, caps: null, problem: "Couldn't read the Claude Code version" },
      { binary: '/b', version: '2.1.100', caps: { ...caps, supported: false }, problem: 'Update Claude Code to 2.1.259 or newer' }
    ]
    for (const p of problems) {
      info = p
      await expect(call(IPC.ticketsStart, 'tk1', { mode: 'new-branch' })).rejects.toThrow(p.problem)
      await expect(call(IPC.ticketsResume, 'tk1')).rejects.toThrow(p.problem)
      await expect(call(IPC.ticketsRestore, 'tk1', 'a'.repeat(64))).rejects.toThrow(p.problem)
    }
    expect(sessions.startCalls).toEqual([])
    expect(sentOn(IPC.ticketsOnChanged)).toEqual([])
  })

  it('ignores malformed terminal writes and forwards valid ones', () => {
    setup()
    listeners.get(IPC.terminalWrite)?.({}, 'tk1', 5)
    listeners.get(IPC.terminalWrite)?.({}, '../x', 'a')
    listeners.get(IPC.terminalWrite)?.({}, 'tk1', 'ls\r')
    expect((sessions as unknown as { writes: unknown[][] }).writes).toEqual([['write', 'tk1', 'ls\r']])
  })

  it('forwards terminal data and notices to every window', () => {
    setup()
    sessions.emitData('tk1', 'hi', 3)
    sessions.emitNotice('tk1', "Couldn't prefill the ticket")
    expect(sentOn(IPC.terminalOnData)).toEqual([['tk1', 'hi', 3]])
    expect(sentOn(IPC.systemOnNotice)).toEqual([['tk1', "Couldn't prefill the ticket"]])
  })
})

describe('Mark done while a Start or Resume is still being prepared', () => {
  const startWith = async (extra: Partial<IpcDeps>, channel: string, ...args: unknown[]): Promise<{ finish(): void; result: Promise<unknown> }> => {
    let finish: () => void = () => undefined
    const held = new Promise<void>((r) => (finish = r))
    await store.upsert(ticket())
    setup({ claude: { info: async () => (await held, info), invalidate: () => undefined }, ...extra })
    return { finish, result: call(channel, 'tk1', ...args) }
  }

  it.each([
    ['Start', () => IPC.ticketsStart, [{ mode: 'new-branch' }]],
    ['Resume', () => IPC.ticketsResume, []],
    ['Restore', () => IPC.ticketsRestore, ['a'.repeat(64)]]
  ])('%s: nothing starts, the ticket stays done, and it is no failure', async (_n, channel, args) => {
    const [resume, restore] = [vi.spyOn(sessions, 'resume'), vi.spyOn(sessions, 'restore')]
    const { finish, result } = await startWith({}, channel(), ...args)
    await call(IPC.ticketsMarkDone, 'tk1')
    finish()
    await expect(result).rejects.toThrow(START_CANCELLED)
    expect(sessions.startCalls).toEqual([])
    expect(resume).not.toHaveBeenCalled()
    expect(restore).not.toHaveBeenCalled()
    expect((await store.get('tk1'))?.done).toBe(true)
  })

  it('also at its very end, while it looks whether the ticket went into another one', async () => {
    await store.upsert(ticket())
    let open: () => void = () => undefined
    const held = new Promise<void>((r) => (open = r))
    let reads = 0
    setup({ store: { ...store, get: async (id) => (reads++ === 1 && (await held), store.get(id)) } })
    const result = call(IPC.ticketsStart, 'tk1', { mode: 'new-branch' })
    await vi.waitFor(() => expect(reads).toBe(2))
    await call(IPC.ticketsMarkDone, 'tk1')
    open()
    await expect(result).rejects.toThrow(START_CANCELLED)
    expect(sessions.startCalls).toEqual([])
  })

  it('also when the preparation then fails', async () => {
    const { finish, result } = await startWith({}, IPC.ticketsStart, { mode: 'new-branch' })
    await call(IPC.ticketsMarkDone, 'tk1')
    info = { binary: null, version: null, caps: null, problem: 'Claude Code is not installed' }
    finish()
    await expect(result).rejects.toThrow(START_CANCELLED)
  })

  it('a ticket marked done earlier starts as usual', async () => {
    await store.upsert(ticket())
    setup()
    await call(IPC.ticketsMarkDone, 'tk1')
    await call(IPC.ticketsStart, 'tk1', { mode: 'new-branch' })
    expect(sessions.startCalls).toHaveLength(1)
  })
})

describe('the model and the effort of a ticket', () => {
  const QUESTION: TdEvent = { kind: 'permission-request', at: 5, sessionId: 's', tool: 'Bash', input: { command: 'ls' } }
  let commands: Array<[id: string, command: string]>
  let answer: CommandOutcome
  const start = (extra: Partial<IpcDeps> = {}): void => setup({ sessions: { ...sessions, pasteCommand: (id, command) => (commands.push([id, command]), answer) }, ...extra })
  const choose = (id: string, change: unknown) => call(IPC.ticketsChoose, id, change) as Promise<ModelChoiceResult>

  beforeEach(async () => {
    commands = []
    answer = 'ok'
    // Only tk1 has a session that runs.
    await store.upsert(ticket())
    await store.upsert(ticket({ id: 'tk2', key: 'SHOP-2', model: 'opus', effort: 'low' }))
  })

  it('Start takes both along, and refuses what is no name', async () => {
    start()
    await call(IPC.ticketsStart, 'tk1', { mode: 'new-branch', model: 'claude-opus-5-6', effort: 'max' })
    expect(sessions.startCalls).toEqual([['tk1', { mode: 'new-branch', model: 'claude-opus-5-6', effort: 'max' }]])
    for (const bad of [{ model: '--bare' }, { model: '' }, { model: 'opus sonnet' }, { effort: 'ultracode' }, { effort: '--bare' }])
      await expect(call(IPC.ticketsStart, 'tk1', { mode: 'new-branch', ...bad })).rejects.toThrow(/^Invalid input/)
    expect(sessions.startCalls).toHaveLength(1)
  })

  it('without a session it is written to the ticket for the next one, each alone, and nothing is typed anywhere', async () => {
    start()
    const r = await choose('tk2', { model: 'sonnet' })
    expect(r).toEqual({ ok: true, ticket: ticket({ id: 'tk2', key: 'SHOP-2', model: 'sonnet', effort: 'low' }) })
    expect(sentOn(IPC.ticketsOnChanged).at(-1)).toEqual([r.ok && r.ticket])
    await choose('tk2', { effort: null })
    // Its time stays: the list is sorted by it, and this is no news.
    expect(await store.get('tk2')).toEqual(ticket({ id: 'tk2', key: 'SHOP-2', model: 'sonnet' }))
    expect(commands).toEqual([])
  })

  it('while one runs, its command goes in as a draft, and the choice is kept for the next Resume', async () => {
    start()
    expect(await choose('tk1', { model: 'sonnet' })).toEqual({ ok: true, draft: '/model sonnet', ticket: ticket({ model: 'sonnet' }) })
    expect(await choose('tk1', { effort: 'xhigh' })).toMatchObject({ draft: '/effort xhigh' })
    expect(commands).toEqual([['tk1', '/model sonnet'], ['tk1', '/effort xhigh']])
    expect(await store.get('tk1')).toMatchObject({ model: 'sonnet', effort: 'xhigh' })
    expect((sessions as unknown as { writes: unknown[][] }).writes).toEqual([])
  })

  it("back to Claude Code's own choice types nothing: its command would throw away what the user has saved there", async () => {
    await store.upsert(ticket({ model: 'opus', effort: 'max' }))
    start()
    expect(await choose('tk1', { model: null })).toEqual({ ok: true, ticket: ticket({ effort: 'max' }) })
    expect(await choose('tk1', { effort: null })).toEqual({ ok: true, ticket: ticket() })
    expect(commands).toEqual([])
  })

  it.each<[CommandOutcome, string]>([
    ['trust-question', 'Answer the trust question in the terminal first, then choose again.'],
    ['not-ready', "Claude Code isn't ready yet. Try again in a moment."],
    ['text-in-prompt', "There may be text in Claude Code's prompt, and the command needs an empty one. Press Ctrl+S in the terminal to put the text aside, then choose again. Ctrl+S also brings it back."]
  ])('%s: nothing is kept, and it says what to do', async (outcome, reason) => {
    start()
    answer = outcome
    expect(await choose('tk1', { model: 'sonnet' })).toEqual({ ok: false, reason })
    expect(await store.get('tk1')).toEqual(ticket())
  })

  it('a session that has just ended is none: the choice waits for the next', async () => {
    start()
    answer = 'not-running'
    expect(await choose('tk1', { model: 'sonnet' })).toEqual({ ok: true, ticket: ticket({ model: 'sonnet' }) })
  })

  it('never types into an open question', async () => {
    start()
    await store.appendEvent('tk1', { kind: 'prompt', at: 4, sessionId: 's', text: 'go', fromHelper: false })
    await store.appendEvent('tk1', QUESTION)
    expect(await choose('tk1', { model: 'sonnet' })).toEqual({ ok: false, reason: 'Claude Code may have a question open. Answer it in the terminal first, then choose again.' })
    expect(commands).toEqual([])
    expect(await store.get('tk1')).toEqual(ticket())
    // That types nothing, so no question is in its way.
    expect(await choose('tk1', { model: null })).toMatchObject({ ok: true })
    await store.appendEvent('tk1', { kind: 'turn-stop', at: 6, sessionId: 's', backgroundTasks: [] })
    expect(await choose('tk1', { model: 'sonnet' })).toMatchObject({ draft: '/model sonnet' })
  })

  it('takes one of the two, a name or a level, and a ticket that is shown', async () => {
    start()
    for (const bad of [{}, { model: 'opus', effort: 'low' }, { model: '--bare' }, { model: 'opus\n/clear' }, { model: 7 }, { effort: 'high ' }, { effort: 'ultracode' }, { command: '/clear' }, '/clear', null])
      await expect(choose('tk1', bad), JSON.stringify(bad)).rejects.toThrow(/^Invalid input/)
    await expect(choose('watcher', { model: 'opus' })).rejects.toThrow('managed by the app')
    await expect(choose('gone', { model: 'opus' })).rejects.toThrow('Unknown ticket')
    await store.upsert(ticket({ id: 'tk3', key: 'SHOP-3', mergedInto: 'tk2' }))
    await expect(choose('tk3', { model: 'opus' })).rejects.toThrow('SHOP-3 is part of SHOP-2 now.')
    expect(commands).toEqual([])
  })
})

describe('what a session changes after its Start or Resume was answered', () => {
  it('reaches the window: the ticket of a conversation started anew, and a start that failed after all', () => {
    setup()
    const t = ticket({ sessionId: '22222222-2222-4222-8222-222222222222' })
    sessions.emitChanged(t)
    expect(sentOn(IPC.ticketsOnChanged)).toEqual([[t]])
    const problem = { message: 'No conversation found', options: { mode: 'new-branch' as const } }
    sessions.emitStartFailed('tk1', problem)
    expect(sentOn(IPC.ticketsOnStartFailed)).toEqual([['tk1', problem]])
  })
})

describe('terminal snapshot and running set', () => {
  it('returns text with its seq, the running ids, and broadcasts running changes', async () => {
    setup()
    expect(await call(IPC.terminalScrollback, 'tk1')).toEqual({ text: 'scroll', seq: 7 })
    expect(await call(IPC.terminalRunning)).toEqual(['tk1'])
    sessions.emitRunning([])
    expect(sentOn(IPC.terminalOnRunningChanged)).toEqual([[[]]])
  })
})

describe('event pipeline', () => {
  const ev = (sessionId: string): TdEvent => ({ kind: 'summary-updated', at: 5, sessionId })

  it('appends to the ticket the token is bound to, and broadcasts', async () => {
    const followed: Array<[string, string]> = []
    const onEvent = createEventHandler({ store, sessions: { followSession: async (id, e) => void followed.push([id, e.sessionId]) } })
    onEvent(ev('s1'), 'tk1')
    await vi.waitFor(async () => expect(await store.readEvents('tk1')).toEqual([ev('s1')]))
    expect(sentOn(IPC.eventsOnEvent)).toEqual([['tk1', ev('s1')]])
    expect(followed).toEqual([['tk1', 's1']])
  })

  it('a new session id (/clear) moves the ticket first: its session-launched lands before the event (I3)', async () => {
    await store.upsert(ticket({ sessionId: '55555555-5555-4555-8555-555555555555' }))
    const at = 9
    const onEvent = createEventHandler({
      store,
      // Like the session manager: both writes are queued before it returns.
      sessions: {
        followSession: (id, { sessionId: sid }) =>
          Promise.all([
            store.update(id, (t) => ({ ...t, sessionId: sid })),
            store.appendEvent(id, { kind: 'session-launched', at, sessionId: sid, mode: 'clear' })
          ]).then(() => undefined)
      }
    })
    const prompt: TdEvent = { kind: 'prompt', at, sessionId: '66666666-6666-4666-8666-666666666666', text: 'hi', fromHelper: false }
    onEvent(prompt, 'tk1')
    await vi.waitFor(async () => expect(await store.readEvents('tk1')).toHaveLength(2))
    expect(await store.readEvents('tk1')).toEqual([{ kind: 'session-launched', at, sessionId: '66666666-6666-4666-8666-666666666666', mode: 'clear' }, prompt])
    expect((await store.get('tk1'))?.sessionId).toBe('66666666-6666-4666-8666-666666666666')
  })

  it('a long text in the input of a call is neither written down nor sent to the window; a question matches its call still', async () => {
    const onEvent = createEventHandler({ store, sessions: { followSession: async () => undefined } })
    const input = { file_path: '/r/a.ts', content: `${'a line of the file\n'.repeat(500)}THE END` }
    onEvent({ kind: 'tool-start', at: 1, sessionId: 's1', toolUseId: 'u1', tool: 'Write', input }, 'tk1')
    onEvent({ kind: 'permission-request', at: 2, sessionId: 's1', tool: 'Write', input }, 'tk1')
    await vi.waitFor(async () => expect(await store.readEvents('tk1')).toHaveLength(2))
    const kept = await store.readEvents('tk1')
    expect(JSON.stringify(kept)).not.toContain('THE END')
    expect(sentOn(IPC.eventsOnEvent)).toEqual(kept.map((e) => ['tk1', e]))
    const [call, question] = kept.map((e) => (e.kind === 'tool-start' || e.kind === 'permission-request' ? e.input : undefined))
    expect(question).toEqual(call)
    expect(call).toMatchObject({ file_path: '/r/a.ts', content: expect.stringMatching(/^a line of the file\n[^]*9507 characters/) as string })
  })

  it('a SessionEnd names the conversation that ended and never moves the ticket', async () => {
    const followed: string[] = []
    const onEvent = createEventHandler({ store, sessions: { followSession: async (_id, e) => void followed.push(e.sessionId) } })
    onEvent({ kind: 'session-end', at: 1, sessionId: 'old', reason: 'clear' }, 'tk1')
    await vi.waitFor(async () => expect(await store.readEvents('tk1')).toHaveLength(1))
    expect(followed).toEqual([])
  })

  it('after each turn the work is noted, however it ended, and at no other event', async () => {
    const noted: string[] = []
    const onEvent = createEventHandler({ store, sessions: { followSession: async () => undefined, noteWork: async (id) => void noted.push(id) } })
    onEvent({ kind: 'prompt', at: 1, sessionId: 's1', text: 'hi', fromHelper: false }, 'tk1')
    onEvent({ kind: 'tool-end', at: 1, sessionId: 's1', toolUseId: 'u', tool: 'Bash' }, 'tk1')
    onEvent({ kind: 'helper-stop', at: 1, sessionId: 's1', agentId: 'a', agentType: 'x' }, 'tk1')
    expect(noted).toEqual([])
    onEvent({ kind: 'turn-stop', at: 2, sessionId: 's1', backgroundTasks: [] }, 'tk1')
    onEvent({ kind: 'turn-failed', at: 3, sessionId: 's1' }, 'tk1')
    onEvent({ kind: 'interrupt', at: 4, sessionId: 's1' }, 'tk1')
    expect(noted).toEqual(['tk1', 'tk1', 'tk1'])
    await vi.waitFor(async () => expect(await store.readEvents('tk1')).toHaveLength(6))
  })

  it('broadcasts events the session manager appends through the store', async () => {
    const e: TdEvent = { kind: 'session-launched', at: 1, sessionId: 's1', mode: 'new' }
    await store.appendEvent('tk1', e)
    expect(sentOn(IPC.eventsOnEvent)).toEqual([['tk1', e]])
  })

  it('does not broadcast when the append fails', async () => {
    await expect(store.appendEvent('../bad', ev('s1'))).rejects.toThrow()
    expect(sentOn(IPC.eventsOnEvent)).toEqual([])
  })
})

describe('a request for a plan', () => {
  type Fake = { asked: unknown[][]; planAnswer: ReturnType<SessionManager['askPlan']> }
  const fake = (): Fake => sessions as unknown as Fake

  it("is Claude Code's own command in one line, with no change and numbered steps", async () => {
    setup()
    await call(IPC.plansAsk, 'tk1')
    expect(fake().asked).toEqual([['tk1', ASK_PLAN_PROMPT]])
    expect(ASK_PLAN_PROMPT).toBe('/plan Change nothing yet. Present your plan to me with numbered steps, so that I can comment on each of them.')
  })

  it('is known again in the prompt that was sent, with the command in front or without, and with words around it', () => {
    const words = ASK_PLAN_PROMPT.replace('/plan ', '')
    for (const sent of [ASK_PLAN_PROMPT, words, `${words}\nKeep it short.`, words.replace(' with ', '\nwith ')]) expect([holdsPlanRequest(sent), spoilsPlanRequest(sent)], sent).toEqual([true, false])
    // Behind other words it is no command.
    for (const sent of [`look at @a.ts ${ASK_PLAN_PROMPT}`, `go on\n${words}`]) expect([holdsPlanRequest(sent), spoilsPlanRequest(sent)], sent).toEqual([false, true])
    for (const sent of ['/plan', '/plan the login', 'Change nothing yet.']) expect(holdsPlanRequest(sent), sent).toBe(false)
  })

  it('is refused while Claude waits for an answer, and without a session', async () => {
    setup()
    await store.appendEvent('tk1', { kind: 'permission-request', at: 5, sessionId: 's', tool: 'ExitPlanMode', input: {} })
    await expect(call(IPC.plansAsk, 'tk1')).rejects.toThrow('Claude Code may have a question open.')
    await expect(call(IPC.plansAsk, 'tk2')).rejects.toThrow('Session not running')
    expect(fake().asked).toEqual([])
  })

  it.each([
    ['text-in-prompt', PLAN_REFUSED.textInPrompt],
    ['no-hook', PLAN_REFUSED.oldSession],
    ['not-ready', "Claude Code isn't ready yet, so nothing was typed. Try again in a moment."]
  ] as const)('that the session does not take (%s) says what helps', async (answer, words) => {
    setup()
    fake().planAnswer = answer
    await expect(call(IPC.plansAsk, 'tk1')).rejects.toThrow(words)
  })

  it('why it cannot be asked at all: by the process that runs, and by the version for one that does not', async () => {
    setup()
    info = { ...okInfo, caps: { ...caps, planHook: true } }
    expect(await call(IPC.plansWhyNotAsk, 'tk1')).toBeNull()
    expect(await call(IPC.plansWhyNotAsk, 'tk2')).toBeNull()
    fake().planAnswer = 'no-hook'
    expect(await call(IPC.plansWhyNotAsk, 'tk1')).toBe(PLAN_REFUSED.oldSession)
    expect(await call(IPC.plansWhyNotAsk, 'tk2')).toBeNull()
    info = okInfo
    expect(await call(IPC.plansWhyNotAsk, 'tk2')).toBe(PLAN_REFUSED.oldClaude)
  })
})

describe('summary refresh', () => {
  it('prefills the update request through the gated prefill, never a raw write', async () => {
    setup()
    await call(IPC.summaryRequestRefresh, 'tk1')
    expect((sessions as unknown as { prefills: unknown[][] }).prefills).toEqual([
      ['tk1', 'Use the trace-impact skill, then send the summary with the affected places, the story, the other ways and the ideas behind the change to the dashboard.', 'refresh']
    ])
    expect((sessions as unknown as { writes: unknown[][] }).writes).toEqual([])
  })

  it('asks for no story where there is no copy of the repo, as nothing is changed there', async () => {
    setup()
    await store.upsert(ticket({ id: 'tk1', startMode: 'no-copy' }))
    await call(IPC.summaryRequestRefresh, 'tk1')
    expect((sessions as unknown as { prefills: unknown[][] }).prefills).toEqual([['tk1', 'Please update the dashboard summary with update_summary.', 'refresh']])
  })

  it('names a skill that ticket sessions have, in one line', () => {
    expect(SESSION_SKILLS.map((s) => s.name)).toContain(/the (\S+) skill/.exec(REFRESH_PROMPT)?.[1])
    expect(REFRESH_PROMPT).not.toMatch(/[\r\n]/)
  })

  it.each<[string, TdEvent[]]>([
    ['a permission', [{ kind: 'permission-request', at: 5, sessionId: 's', tool: 'Bash', input: { command: 'ls' } }]],
    ['a permission that was given in the app, before Claude goes on', [{ kind: 'permission-request', at: 5, sessionId: 's', tool: 'Bash', input: {} }, { kind: 'question-answered', at: 6, sessionId: 's', question: '?main@5', said: 'yes' }]],
    ['a question', [{ kind: 'permission-request', at: 5, sessionId: 's', tool: 'AskUserQuestion', input: {} }]],
    ['a plan', [{ kind: 'permission-request', at: 5, sessionId: 's', tool: 'ExitPlanMode', input: { plan: 'Do it' } }]],
    ['a form of a connector', [{ kind: 'elicitation', at: 5, sessionId: 's' } as TdEvent]]
  ])('types nothing while Claude waits for an answer to %s, says what to do, and types it after the answer', async (_name, asked) => {
    setup()
    const refresh = (): Promise<unknown> => call(IPC.summaryRequestRefresh, 'tk1')
    await store.appendEvent('tk1', { kind: 'session-launched', at: 1, sessionId: 's', mode: 'new' })
    for (const e of asked) await store.appendEvent('tk1', e)
    await expect(refresh()).rejects.toThrow('Claude Code may have a question open. Answer it in the terminal first, then ask again.')
    expect((sessions as unknown as { prefills: unknown[][] }).prefills).toEqual([])
    await store.appendEvent('tk1', { kind: 'turn-stop', at: 9, sessionId: 's', backgroundTasks: [] })
    await refresh()
    expect((sessions as unknown as { prefills: unknown[][] }).prefills).toHaveLength(1)
  })

  it('a session that is over has no question: the log can still say so after a quit', async () => {
    setup()
    await store.appendEvent('tk2', { kind: 'permission-request', at: 5, sessionId: 's', tool: 'Bash', input: {} })
    await expect(call(IPC.summaryRequestRefresh, 'tk2')).rejects.toThrow('Session not running')
  })

  it('says that nothing was typed while a session is only on its way', async () => {
    setup()
    ;(sessions as unknown as { takesText: boolean }).takesText = false
    await expect(call(IPC.summaryRequestRefresh, 'tk1')).rejects.toThrow("Claude Code isn't ready yet, so nothing was typed. Try again in a moment.")
  })

  it('is refused behind a request for a plan that was not sent, in the words of that one', async () => {
    setup()
    ;(sessions as unknown as { isBehindPlan: boolean }).isBehindPlan = true
    await expect(call(IPC.summaryRequestRefresh, 'tk1')).rejects.toThrow(TEXT_IN_PROMPT)
    expect(TEXT_IN_PROMPT).toBe(PLAN_REFUSED.textInPrompt)
  })

  it('terminal:prefillPending answers from the session manager', async () => {
    setup()
    expect(await call(IPC.terminalPrefillPending, 'tk1')).toBe(false)
    ;(sessions as unknown as { pending: boolean }).pending = true
    expect(await call(IPC.terminalPrefillPending, 'tk1')).toBe(true)
    await expect(call(IPC.terminalPrefillPending, '../bad')).rejects.toThrow()
  })

  it('rejects with "Session not running" when the ticket has no live session', async () => {
    setup()
    await expect(call(IPC.summaryRequestRefresh, 'tk2')).rejects.toThrow('Session not running')
    expect((sessions as unknown as { prefills: unknown[][] }).prefills).toEqual([])
  })
})

describe('MCP tool handlers', () => {
  const summaryField = { short: 's' }
  const input = {
    why: summaryField,
    what: summaryField,
    sideEffects: summaryField,
    architecture: summaryField,
    impact: summaryField
  }

  it('updateSummary writes, appends summary-updated, broadcasts and answers', async () => {
    const tools = createToolHandlers({ store, isWatcherSession: () => false, now: () => 77 })
    expect(await tools.updateSummary({ sessionId: 's1', ticketId: 'tk1' }, input)).toBe('Summary updated.')
    expect(await store.readSummary('tk1')).toEqual({ ...input, updatedAt: 77 })
    expect(await store.readEvents('tk1')).toEqual([{ kind: 'summary-updated', at: 77, sessionId: 's1' }])
    expect(sentOn(IPC.eventsOnEvent).length).toBe(1)
  })

  it('throws "unknown session" for a token bound to no ticket', async () => {
    const tools = createToolHandlers({ store, isWatcherSession: () => false, now: () => 1 })
    await expect(tools.updateSummary({ sessionId: 'x' }, input)).rejects.toThrow('unknown session')
  })

  it('a summary after /clear is the same ticket, recorded under the current session (I3)', async () => {
    const tools = createToolHandlers({ store, isWatcherSession: () => false, now: () => 5 })
    await tools.updateSummary({ sessionId: 'after-clear', ticketId: 'tk1' }, input)
    expect(await store.readEvents('tk1')).toEqual([{ kind: 'summary-updated', at: 5, sessionId: 'after-clear' }])
  })

  describe('addToInbox', () => {
    const item = { channel: 'payments', author: 'maya', permalink: 'https://example.slack.com/archives/C0123ABCD/p1700000001000100', threadTs: '1.1', text: 'refunds fail' }
    const other = { ...item, permalink: 'https://example.slack.com/archives/C0123ABCD/p1700000002000100' }

    it('stores one plan-mode Slack ticket per thread, tells the app about new ones only, and survives two at once', async () => {
      const newOnes: string[] = []
      const changed: string[] = []
      const tools = createToolHandlers({
        store,
        isWatcherSession: (id) => id === 'w',
        now: () => 5,
        onSlackAsk: (t, change) => newOnes.push(`${change} ${t.key}`),
        onTicketChanged: (t) => changed.push(t.id)
      })
      const w = { sessionId: 'w' }
      const results = await Promise.all([tools.addToInbox(item, w), tools.addToInbox(item, w), tools.addToInbox(other, w)])
      expect(results).toEqual(['Added to the inbox.', 'Already in the inbox.', 'Added to the inbox.'])
      const slack = (await store.list()).filter((t) => t.source === 'slack')
      expect(slack).toHaveLength(2)
      expect(slack.every((t) => t.permissionMode === 'plan' && t.repoPath === undefined)).toBe(true)
      expect(newOnes.sort()).toEqual(['new SLACK-1', 'new SLACK-2'])
      expect(changed).toHaveLength(2)
    })

    it('never writes over a ticket whose file it cannot use: its thread gets one new ticket beside it', async () => {
      const told: string[] = []
      const tools = createToolHandlers({
        store,
        isWatcherSession: (id) => id === 'w',
        now: () => 5,
        onSlackAsk: (t) => told.push(t.id),
        onTicketChanged: (t) => told.push(t.id)
      })
      const w = { sessionId: 'w' }
      await tools.addToInbox(item, w)
      const [added] = await store.list()
      const file = join(root, 'tickets', added!.id, 'ticket.json')
      await writeFile(file, '{"id":"slack-')
      told.length = 0
      const results = await Promise.all([tools.addToInbox(item, w), tools.addToInbox(other, w), tools.addToInbox(item, w)])
      expect(results).toEqual(['Added to the inbox.', 'Added to the inbox.', 'Already in the inbox.'])
      expect(await readFile(file, 'utf8')).toBe('{"id":"slack-')
      const beside = 'slack-C0123ABCD-1700000001.000100-2'
      expect(told).toEqual([beside, beside, 'slack-C0123ABCD-1700000002.000100', 'slack-C0123ABCD-1700000002.000100'])
      expect((await store.list()).filter((t) => t.source === 'slack').map((t) => t.id).sort()).toEqual([beside, 'slack-C0123ABCD-1700000002.000100'])
      // The user still hears of the file.
      expect(store.settingsNotices().join()).toContain(`tickets/${added!.id}/ticket.json is damaged`)
    })

    it('a ticket the list missed, but whose file reads again, keeps its session', async () => {
      const w = { sessionId: 'w' }
      const deps = { isWatcherSession: (id: string) => id === 'w', now: () => 5 }
      await createToolHandlers({ store, ...deps }).addToInbox(item, w)
      const [added] = await store.list()
      const started = await store.update(added!.id, (t) => ({ ...t, sessionId: '33333333-3333-4333-8333-333333333333' }))
      const blink = createToolHandlers({ store: { ...store, listAll: async () => [] }, ...deps })
      expect(await blink.addToInbox(item, w)).toBe('Already in the inbox.')
      expect(await store.get(added!.id)).toEqual(started)
    })
  })

  describe('addToInbox: a thread the dashboard already knows (audit B2, B3)', () => {
    /** A later reply in an older thread, as Slack links it: the reply's own ts in the path, the thread's start in thread_ts. */
    const mention = (replyTs: string, over: Partial<InboxItemInput> = {}): InboxItemInput => ({
      channel: 'DM with Jane Q Doe',
      author: 'Jane Q Doe',
      permalink: `https://x.slack.com/archives/C0123ABCD/p${replyTs.replace('.', '')}?thread_ts=1699900000.483089&cid=C0123ABCD`,
      threadTs: '1699900000.483089',
      text: `<@U0123|jane.doe> please look (${replyTs})`,
      ...over
    })
    const dm = (ts: string, text: string, over: Partial<InboxItemInput> = {}): InboxItemInput =>
      mention(ts, { threadTs: '', text, permalink: `https://x.slack.com/archives/D0123ABCD/p${ts.replace('.', '')}`, ...over })
    const FIRST = '1700000000.000100'
    const LATER = '1700050000.353509'
    const SESSION = '11111111-1111-4111-8111-111111111111'

    function inbox(over: Partial<TicketStore> = {}) {
      const told: string[] = []
      const changed: string[] = []
      let clock = 1_700_100_000_000
      const tools = createToolHandlers({
        store: { ...store, ...over },
        isWatcherSession: () => true,
        now: () => ++clock,
        onSlackAsk: (t, change) => told.push(`${change} ${t.id}`),
        onTicketChanged: (t) => changed.push(t.id)
      })
      // One without a usable link is sent back once per run: these are reported again as they are.
      const add = (i: InboxItemInput): Promise<string> =>
        tools.addToInbox(i, { sessionId: 'w' }).catch((e: Error) => (e.message === NO_PERMALINK ? tools.addToInbox(i, { sessionId: 'w' }) : Promise.reject(e)))
      return { told, changed, add }
    }
    const slackTickets = async (): Promise<Ticket[]> => (await store.list()).filter((t) => t.source === 'slack')

    it('a new mention is shown when the old ticket is done', async () => {
      const { told, changed, add } = inbox()
      await add(mention(FIRST))
      const [first] = await slackTickets()
      await store.update(first!.id, (t) => ({ ...t, done: true, branch: 'b' }))
      told.length = changed.length = 0

      expect(await add(mention(LATER, { text: 'It broke again, can you take it?' }))).toBe('Updated in the inbox.')
      expect(told).toEqual([`asked ${first!.id}`])
      expect(changed).toEqual([first!.id])
      const all = await slackTickets()
      expect(all).toHaveLength(1)
      expect(all[0]).toMatchObject({ done: false, branch: 'b', title: 'Jane Q Doe: It broke again, can you take it?' })
    })

    it('a new direct message is shown when the old ticket is done: in a ticket of its own, also when it is in a thread', async () => {
      const { told, add } = inbox()
      await add(dm(FIRST, 'can you review the plan?'))
      const [first] = await slackTickets()
      const done = await store.update(first!.id, (t) => ({ ...t, done: true }))
      told.length = 0
      const inThread = `https://x.slack.com/archives/D0123ABCD/p${LATER.replace('.', '')}?thread_ts=${FIRST}&cid=D0123ABCD`
      expect(await add(dm(LATER, 'It broke again, can you take it?', { permalink: inThread }))).toBe('Added to the inbox.')
      const added = (await slackTickets()).find((t) => t.id !== first!.id)
      expect(added).toMatchObject({ done: false, url: inThread, title: 'Jane Q Doe: It broke again, can you take it?' })
      expect(told).toEqual([`new ${added!.id}`])
      expect(await store.get(first!.id)).toEqual(done)
    })

    it('a new text without a link, on an answered thread: saved and told once, joined by the next, and answered by a later reply', async () => {
      const { told, add } = inbox()
      const mine = (ts: string) => ({ ts, author: 'me', text: 'on it', mine: true })
      await add(mention(FIRST, { messages: [{ ts: FIRST, author: 'Jane Q Doe', text: 'please look', mentionsMe: true }, mine('1700000010.000100')] }))
      const [thread] = await slackTickets()
      const text = (t: string) => mention(FIRST, { permalink: 'https://app.slack.com/client/T1/C0123ABCD', text: t })
      expect(await add(text('prod is down, can you?'))).toBe('Added to the inbox.')
      expect(await add(text('Prod is down, can you'))).toBe('Already in the inbox.')
      expect(await add(text('it is the export job'))).toBe('Updated in the inbox.')
      const beside = async (): Promise<Ticket> => (await slackTickets()).find((t) => t.id !== thread!.id)!
      expect(await slackTickets()).toHaveLength(2)
      expect(await beside()).toMatchObject({ description: 'prod is down, can you?\n\nit is the export job', slack: { channelId: 'C0123ABCD', threadTs: '1699900000.483089' } })
      expect(isWaiting(await beside())).toBe(true)
      expect(told).toEqual([`new ${(await beside()).id}`, `asked ${(await beside()).id}`])
      // Written after the app saved the texts (its clock starts at 1 700 100 000 s), in the same thread.
      const later = '1700100100.000100'
      expect(await add(mention(later, { author: 'me', messages: [mine(later)] }))).toBe('Updated in the inbox.')
      expect((await slackTickets()).map(isWaiting)).toEqual([false, false])
      expect(told).toHaveLength(2)
    })

    it('a done direct message of version 1.1, and a report with the history of its conversation: one new ticket, told once', async () => {
      const link = `https://x.slack.com/archives/D0123ABCD/p${LATER.replace('.', '')}`
      const old: Ticket = {
        ...ticket({ id: 'slack-old', source: 'slack', key: 'SLACK-1', title: '@you in #DM: and this?', url: link, description: 'and this?', done: true }),
        slack: { channel: 'DM with Jane Q Doe', author: 'Jane Q Doe', permalink: link, threadTs: LATER }
      }
      await store.upsert(old)
      const { told, add } = inbox()
      const said = (ts: string, text: string, over = {}) => ({ ts, author: 'Jane Q Doe', text, ...over })
      const history = [said(FIRST, 'can you review the plan?'), said('1700000010.000100', 'ok', { author: 'me', mine: true }), said('1700000020.000100', 'prod is down'), said(LATER, 'and this?')]
      const report = dm(LATER, 'and this?', { messages: history })
      expect(await add(report)).toBe('Added to the inbox.')
      expect(await add(report)).toBe('Already in the inbox.')
      const all = await slackTickets()
      expect(all).toHaveLength(2)
      const added = all.find((t) => t.id !== 'slack-old')!
      expect(added.slack?.messages?.map((m) => m.text)).toEqual(['can you review the plan?', 'ok', 'prod is down'])
      expect(told).toEqual([`new ${added.id}`])
      expect(await store.get('slack-old')).toMatchObject({ done: true, slack: { messages: [{ text: 'and this?' }] } })
    })

    it('one report by which several tickets of a conversation ask tells of each, and of no other that it changes', async () => {
      // A reply that the model took for the user's own answered all of them, so it is in each; then it says whose it was.
      const said = (n: number, over = {}) => ({ ts: `17000000${n}0.000100`, author: 'Jane Q Doe', text: `message ${n}`, ...over })
      const reply = { ...said(9), author: 'Sam Lee' }
      const link = (n: number) => `https://x.slack.com/archives/D0123ABCD/p${said(n).ts.replace('.', '')}`
      const held = (n: number, over: Partial<Ticket> = {}): Ticket => ({
        ...ticket({ id: `slack-${n}`, source: 'slack', key: `SLACK-${n}`, title: `Jane Q Doe: message ${n}`, url: link(n), description: `message ${n}` }),
        slack: { channel: 'Jane Q Doe', author: 'Jane Q Doe', channelId: 'D0123ABCD', permalink: link(n), threadTs: said(n).ts, readAt: 1, messages: [said(n), { ...reply, mine: true }] },
        ...over
      })
      for (const t of [held(1), held(2, { done: true }), held(3), held(4), held(5)]) await store.upsert(t)
      const { told, changed, add } = inbox()
      const report = dm(reply.ts, reply.text, { author: 'Sam Lee', messages: [{ ...reply, mine: false }] })
      expect(await add(report)).toBe('Updated in the inbox.')
      expect(changed.sort()).toEqual(['slack-1', 'slack-2', 'slack-3', 'slack-4', 'slack-5'])
      expect(told.sort()).toEqual(['asked slack-1', 'asked slack-3', 'asked slack-4', 'asked slack-5'])
      expect(await add(report)).toBe('Already in the inbox.')
      expect(told).toHaveLength(4)
    })

    it('marking a Slack ticket done notes what it had then', async () => {
      const { add } = inbox()
      await add(mention(FIRST))
      const [t] = await slackTickets()
      setup()
      expect(await call(IPC.ticketsMarkDone, t!.id)).toMatchObject({ done: true, slack: { doneUpTo: FIRST } })
      expect((await store.get(t!.id))?.slack?.doneUpTo).toBe(FIRST)
    })

    it('a ticket whose start is still running counts as started', async () => {
      const { add } = inbox()
      await add(dm(FIRST, 'can you review the plan?'))
      const [first] = await slackTickets()
      const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => 1_700_100_000_000, isRunning: (id) => id === first!.id })
      expect(await tools.addToInbox(dm(LATER, 'prod is down'), { sessionId: 'w' })).toBe('Added to the inbox.')
      expect(await store.get(first!.id)).toEqual(first)
    })

    it.each([
      ['a DM', ['DM with Jane Q Doe', 'Jane Q Doe', 'D0123ABCD']],
      ['a channel', ['#payments', 'payments', 'C0123ABCD']]
    ])('one thread in %s stays one ticket whatever the channel is called', async (_n, names) => {
      const { add, told } = inbox()
      for (const channel of names) await add(mention(FIRST, { channel }))
      expect((await slackTickets()).map((t) => t.slack?.channel)).toEqual([names[0]])
      expect(told).toHaveLength(1)
    })

    it("one thread stays one ticket when the model gives the reply's own ts instead of the thread's start", async () => {
      const { add } = inbox()
      await add(mention(LATER))
      await add(mention(LATER, { threadTs: LATER }))
      expect(await slackTickets()).toHaveLength(1)
    })

    it('two separate DMs reported without a thread timestamp are one open ticket, and both are kept', async () => {
      const { add } = inbox()
      await add(dm(FIRST, 'can you review the plan?'))
      await add(dm(LATER, 'prod is down'))
      const all = await slackTickets()
      expect(all.map((t) => t.slack?.messages?.map((m) => m.text))).toEqual([['can you review the plan?', 'prod is down']])
    })

    it('a name that differs only in case never overwrites a started ticket', async () => {
      const { add } = inbox()
      await add(mention(FIRST))
      const [t] = await slackTickets()
      await store.update(t!.id, (c) => ({ ...c, repoPath: '/repos/a', worktreePath: '/repos/a/wt', sessionId: SESSION }))
      await add(mention(LATER, { channel: 'DM with jane q doe' }))
      expect(await store.get(t!.id)).toMatchObject({ worktreePath: '/repos/a/wt', sessionId: SESSION })
      // The same for a report without a usable link, whose id comes from the channel's name.
      const plain = (channel: string, text: string) => mention(FIRST, { channel, permalink: '', threadTs: '', text })
      await add(plain('Team X', 'one'))
      const one = (await slackTickets()).find((s) => s.description === 'one')!
      const done = await store.update(one.id, (c) => ({ ...c, done: true }))
      expect(await add(plain('team x', 'two'))).toBe('Added to the inbox.')
      expect(await store.get(one.id)).toEqual(done)
      expect((await slackTickets()).find((s) => s.description === 'two')?.id.toLowerCase()).not.toBe(one.id.toLowerCase())
    })

    it('a DM is not called a #channel, and raw Slack markup is not shown', async () => {
      const { add } = inbox()
      await add(mention(FIRST, { text: '<@U0123|jane.doe> see <https://example.com/a|the doc>' }))
      const title = (await slackTickets())[0]!.title
      expect(title).toBe('Jane Q Doe: @jane.doe see the doc')
    })

    it('tells the app only of a thread that waits: not of one I answered, and not of my own message', async () => {
      const { told, changed, add } = inbox()
      const ask = { ts: FIRST, author: 'Jane Q Doe', text: 'can you?' }
      const answer = { ts: '1700000010.000100', author: 'me', text: 'done', mine: true }
      expect(await add(dm(FIRST, 'can you?', { messages: [ask, answer] }))).toBe('Added to the inbox.')
      expect(told).toEqual([])
      expect(changed).toHaveLength(1)
      expect(await add(dm(LATER, 'and this?'))).toBe('Updated in the inbox.')
      expect(told).toHaveLength(1)
      expect(await add(dm('1700050001.000100', 'ok', { messages: [{ ...answer, ts: '1700050001.000100' }] }))).toBe('Updated in the inbox.')
      expect(told).toHaveLength(1)
      expect(changed).toHaveLength(3)
    })

    it('an item that belongs nowhere is not saved and not told', async () => {
      const upsert = vi.fn(store.upsert)
      const update = vi.fn(store.update)
      const { told, changed, add } = inbox({ upsert, update })
      expect(await add(dm(FIRST, 'on it', { messages: [{ ts: FIRST, author: 'me', text: 'on it', mine: true }] }))).toBe('Already in the inbox.')
      expect([await slackTickets(), told, changed]).toEqual([[], [], []])
      expect([upsert.mock.calls, update.mock.calls]).toEqual([[], []])
    })

    it('writes a known ticket through update, on its fresh copy', async () => {
      const { add } = inbox()
      await add(mention(FIRST))
      const [t] = await slackTickets()
      const stale = await store.list()
      await store.update(t!.id, (c) => ({ ...c, sessionId: SESSION, branch: 'b' }))
      const upsert = vi.fn(store.upsert)
      const late = inbox({ listAll: async () => stale, upsert })
      expect(await late.add(mention(LATER, { text: 'more' }))).toBe('Updated in the inbox.')
      expect(upsert).not.toHaveBeenCalled()
      // It was started since the list was read, so it keeps its title too.
      expect(await store.get(t!.id)).toMatchObject({ sessionId: SESSION, branch: 'b', title: t!.title, slack: { messages: [{ ts: FIRST }, { ts: LATER }] } })
      expect(late.told).toEqual([`asked ${t!.id}`])
    })

    it.each([
      ['started', { sessionId: SESSION }],
      ['marked done', { done: true }]
    ])('a direct message whose ticket was %s since the list was read makes its own, so the ask is not hidden', async (_n, over) => {
      const { add } = inbox()
      await add(dm(FIRST, 'can you review the plan?'))
      const stale = await store.list()
      const known = await store.update(stale[0]!.id, (c) => ({ ...c, ...over }))
      const late = inbox({ listAll: async () => stale })
      expect(await late.add(dm(LATER, 'prod is down'))).toBe('Added to the inbox.')
      expect(await store.get(known.id)).toEqual(known)
      const added = (await slackTickets()).filter((t) => t.id !== known.id)
      expect(added).toMatchObject([{ done: false, description: 'prod is down', key: 'SLACK-2' }])
      expect(late.told).toEqual([`new ${added[0]!.id}`])
    })

    describe('two open tickets for one conversation, as version 1.1 made them', () => {
      const old = (n: number): Ticket => ({
        ...ticket({ id: `slack-old-${n}`, source: 'slack', key: `SLACK-${n}`, title: `old ${n}`, description: `old ${n}` }),
        slack: { channel: 'Jane', author: 'Jane', permalink: `https://x.slack.com/archives/D0123ABCD/p170000000${n}000100`, threadTs: 'odd' }
      })
      const start = (id: string): Promise<Ticket> => store.update(id, (c) => ({ ...c, sessionId: SESSION }))
      beforeEach(async () => {
        for (const n of [1, 2]) await store.upsert(old(n))
      })

      it('the newest was started since the list was read: the other one is written, and only that is told', async () => {
        const stale = await store.list()
        const started = await start('slack-old-2')
        const { told, changed, add } = inbox({ listAll: async () => stale })
        expect(await add(dm(LATER, 'prod is down'))).toBe('Updated in the inbox.')
        expect(await store.get('slack-old-2')).toEqual(started)
        expect((await store.get('slack-old-1'))?.slack?.messages?.map((m) => m.text)).toEqual(['old 1', 'prod is down'])
        expect([told, changed]).toEqual([['asked slack-old-1'], ['slack-old-1']])
        expect(await slackTickets()).toHaveLength(2)
      })

      it('both were: a new one is made, and neither is touched', async () => {
        const stale = await store.list()
        const started = [await start('slack-old-1'), await start('slack-old-2')]
        const { told, changed, add } = inbox({ listAll: async () => stale })
        expect(await add(dm(LATER, 'prod is down'))).toBe('Added to the inbox.')
        expect([await store.get('slack-old-1'), await store.get('slack-old-2')]).toEqual(started)
        const added = (await slackTickets()).find((t) => t.key === 'SLACK-3')
        expect(added?.description).toBe('prod is down')
        expect([told, changed]).toEqual([[`new ${added!.id}`], [added!.id]])
      })
    })

    describe('a direct message that I marked done before a check read my answer (D4)', () => {
      const mine = (ts: string, text: string, over = {}) => ({ ts, author: 'me', text, mine: true, ...over })
      const ask = { ts: FIRST, author: 'Jane Q Doe', text: 'can you send me the numbers?' }
      const report = (...answers: Array<ReturnType<typeof mine>>): InboxItemInput => dm(FIRST, ask.text, { messages: [ask, ...answers] })
      const reopen = (id: string): Promise<Ticket> => call(IPC.ticketsReopen, id) as Promise<Ticket>
      let box: ReturnType<typeof inbox>
      let id: string
      beforeEach(async () => {
        setup()
        box = inbox()
        await box.add(report())
        id = (await slackTickets())[0]!.id
        await call(IPC.ticketsMarkDone, id)
        box.told.length = 0
      })

      it('the answer is saved there without a word, and once it is opened again it does not wait', async () => {
        const before = (await store.get(id))!
        expect(await box.add(report(mine(LATER, 'sent')))).toBe('Updated in the inbox.')
        const t = (await store.get(id))!
        expect([t.done, t.slack?.messages?.map((m) => m.text), t.slack?.doneUpTo, box.told]).toEqual([true, [ask.text, 'sent'], before.slack?.doneUpTo, []])
        expect(await box.add(report(mine(LATER, 'sent')))).toBe('Already in the inbox.')
        expect(isWaiting(await reopen(id))).toBe(false)
      })

      it('also one in its thread; but nothing that is no answer to it, nor what I wrote after the answer', async () => {
        const [other, inThread, after] = ['1700050001.000100', '1700050002.000100', '1700050003.000100']
        // In the thread of another message.
        const root = '1700040000.000100'
        const elsewhere = dm(other, 'x', { permalink: `https://x.slack.com/archives/D0123ABCD/p${other.replace('.', '')}?thread_ts=${root}&cid=D0123ABCD`, messages: [mine(other, 'about something else', { threadTs: root })] })
        expect(await box.add(elsewhere)).toBe('Already in the inbox.')
        expect(isWaiting({ ...(await store.get(id))!, done: false })).toBe(true)
        await box.add(report(mine(inThread, 'sent', { threadTs: FIRST })))
        expect(await box.add(report(mine(after, 'and good night')))).toBe('Already in the inbox.')
        expect((await store.get(id))?.slack?.messages?.map((m) => m.text)).toEqual([ask.text, 'sent'])
        expect(isWaiting(await reopen(id))).toBe(false)
        expect(await slackTickets()).toHaveLength(1)
      })

      it('without an answer it waits again when it is opened', async () => {
        await box.add(report())
        expect(isWaiting(await reopen(id))).toBe(true)
      })
    })

    it('my own direct message is saved in every open ticket of its conversation, each on its fresh copy, and told as no ask', async () => {
      const { add } = inbox()
      const reply = (ts: string) => dm(ts, 'on it', { messages: [{ ts, author: 'me', text: 'on it', mine: true }] })
      const texts = async (): Promise<unknown[]> => {
        const all = await slackTickets()
        return all.sort((a, b) => a.key.localeCompare(b.key)).map((t) => t.slack?.messages?.map((m) => m.text))
      }
      for (const [n, ts] of [FIRST, '1700000100.000100', '1700000200.000100'].entries()) {
        await add(dm(ts, `ask ${n}`))
        const t = (await slackTickets()).find((s) => s.key === `SLACK-${n + 1}`)!
        if (n < 2) await store.update(t.id, (c) => ({ ...c, sessionId: SESSION, branch: `b${n}` }))
      }
      const stale = await store.list()
      const done = stale.find((t) => t.key === 'SLACK-2')!
      await store.update(done.id, (c) => ({ ...c, done: true }))
      await store.update(stale.find((t) => t.key === 'SLACK-1')!.id, (c) => ({ ...c, branch: 'renamed' }))

      const upsert = vi.fn(store.upsert)
      const late = inbox({ listAll: async () => stale, upsert })
      expect(await late.add(reply(LATER))).toBe('Updated in the inbox.')
      expect(upsert).not.toHaveBeenCalled()
      expect(late.told).toEqual([])
      // The second one was marked done since the list was read. It stays so, and has the answer to its ask as well.
      expect(late.changed.sort()).toEqual(stale.map((t) => t.id).sort())
      expect(await texts()).toEqual([['ask 0', 'on it'], ['ask 1', 'on it'], ['ask 2', 'on it']])
      expect((await store.get(done.id))?.done).toBe(true)
      expect((await slackTickets()).find((t) => t.key === 'SLACK-1')?.branch).toBe('renamed')
      expect(await inbox().add(reply(LATER))).toBe('Already in the inbox.')
    })

    it('an answer that only an older open ticket lacks is saved there', async () => {
      const { add } = inbox()
      await add(dm(FIRST, 'ask'))
      const [t] = await slackTickets()
      await store.update(t!.id, (c) => ({ ...c, sessionId: SESSION }))
      const answer = { ts: '1700000010.000100', author: 'me', text: 'on it', mine: true }
      const next = { ts: LATER, author: 'Jane Q Doe', text: 'and this?' }
      const report = dm(LATER, 'and this?', { messages: [answer, next] })
      const { told, changed, add: more } = inbox()
      expect(await more(report)).toBe('Added to the inbox.')
      expect(changed).toHaveLength(2)
      expect(told).toHaveLength(1)
      expect((await store.get(t!.id))?.slack?.messages?.map((m) => m.text)).toEqual(['ask', 'on it'])
      await store.update(t!.id, (c) => ({ ...c, slack: { ...c.slack!, messages: c.slack!.messages!.slice(0, 1) } }))
      expect(await more(report)).toBe('Updated in the inbox.')
      expect((await store.get(t!.id))?.slack?.messages).toHaveLength(2)
      expect(told).toHaveLength(1)
    })

    it('a done ticket the list missed is brought back by a new ask, not overwritten', async () => {
      const { add } = inbox()
      await add(mention(FIRST))
      const [t] = await slackTickets()
      await store.update(t!.id, (c) => ({ ...c, done: true, branch: 'b' }))
      const blink = inbox({ listAll: async () => [] })
      expect(await blink.add(mention(LATER))).toBe('Updated in the inbox.')
      expect(await store.get(t!.id)).toMatchObject({ done: false, branch: 'b', key: t!.key })
    })

    describe('one piece of work, one ticket (section 4a)', () => {
      const asks = (ts: string, text: string): InboxItemInput => mention(ts, { channel: '#payments', text, messages: [{ ts, author: 'Jane Q Doe', text, mentionsMe: true }] })
      const KEY = 'ABC-1'
      const host = (over: Partial<Ticket> = {}): Ticket => ticket({ id: KEY, key: KEY, title: 'Fix the export', ...over })

      it('a thread about a Jira ticket is saved in it, told once, and makes none of its own', async () => {
        await store.upsert(host({ done: true }))
        const { told, changed, add } = inbox()
        expect(await add(asks(FIRST, 'can you look at ABC-1?'))).toBe('Updated in the inbox.')
        expect(await add(asks(FIRST, 'can you look at ABC-1?'))).toBe('Already in the inbox.')
        expect(await store.list()).toMatchObject([{ id: KEY, done: false, linked: [{ channelId: 'C0123ABCD' }] }])
        // The window hears of the ticket that is shown first, and only that one is told.
        const [hidden] = (await store.listAll()).filter((t) => t.id !== KEY)
        expect(hidden).toMatchObject({ source: 'slack', mergedInto: KEY })
        expect([told, changed]).toEqual([[`asked ${KEY}`], [KEY, hidden!.id]])
      })

      describe('has a hidden ticket as well, for when the Jira ticket cannot say what it has', () => {
        const fileOf = (id: string): string => join(root, 'tickets', id, 'ticket.json')
        const OWN = 'slack-C0123ABCD-1699900000.483089'
        const messagesOf = (t: Ticket | undefined): unknown => t?.slack?.messages?.map((m) => m.text)
        const answer = (ts: string): InboxItemInput => ({ ...asks(ts, 'yes'), author: 'me', messages: [{ ts, author: 'me', text: 'yes', mine: true }] })
        beforeEach(async () => {
          await store.upsert(host())
          await inbox().add(asks(FIRST, 'can you look at ABC-1?'))
        })

        it('an older version that drops `linked` when it saves brings the thread back as a ticket, until its next report', async () => {
          expect((await store.list()).map((t) => t.id)).toEqual([KEY])
          // As version 1.1 saves the Jira ticket: only the fields it knows.
          const known = JSON.parse(await readFile(fileOf(KEY), 'utf8')) as Ticket
          delete known.linked
          await writeFile(fileOf(KEY), JSON.stringify(known))
          expect((await store.list()).map((t) => t.id).sort()).toEqual([KEY, OWN])
          expect(isWaiting((await store.get(OWN))!)).toBe(true)
          await inbox().add(asks(LATER, 'and now?'))
          expect((await store.list()).map((t) => t.id)).toEqual([KEY])
          expect((await store.get(KEY))?.linked?.map((ref) => ref.messages?.map((m) => m.text))).toEqual([['can you look at ABC-1?', 'and now?']])
        })

        it('so does a damaged file of the Jira ticket, with all that came later; and once it is repaired the two are one again', async () => {
          await inbox().add(answer('1700000100.000100'))
          await inbox().add(asks(LATER, 'and now?'))
          const good = await readFile(fileOf(KEY), 'utf8')
          await writeFile(fileOf(KEY), '{"id":')
          const [own, ...others] = await store.list()
          expect([own?.id, others, isWaiting(own!)]).toEqual([OWN, [], true])
          expect(messagesOf(own)).toEqual(['can you look at ABC-1?', 'yes', 'and now?'])
          // Its thread goes on there.
          const { told, add } = inbox()
          expect(await add(asks('1700060000.000100', 'anyone?'))).toBe('Updated in the inbox.')
          expect(told).toEqual([`asked ${OWN}`])

          await writeFile(fileOf(KEY), good)
          await inbox().add(asks('1700060000.000100', 'anyone?'))
          expect((await store.list()).map((t) => t.id)).toEqual([KEY])
          expect((await store.get(KEY))?.linked?.[0]?.messages?.map((m) => m.text)).toEqual(['can you look at ABC-1?', 'yes', 'and now?', 'anyone?'])
        })

        it('beside a damaged file of its own it is under the next free id, once, and that file is not touched', async () => {
          await writeFile(fileOf(OWN), '{"id":')
          const { changed, add } = inbox()
          expect(await add(asks(LATER, 'and now?'))).toBe('Updated in the inbox.')
          expect(changed).toEqual([KEY, `${OWN}-2`])
          const hidden = async (): Promise<unknown> => (await store.listAll()).filter((t) => t.id !== KEY).map((t) => [t.id, t.mergedInto, messagesOf(t)])
          expect(await hidden()).toEqual([[`${OWN}-2`, KEY, ['can you look at ABC-1?', 'and now?']]])
          expect(await add(asks(LATER, 'and now?'))).toBe('Already in the inbox.')
          await add(asks('1700060000.000100', 'anyone?'))
          expect(await hidden()).toEqual([[`${OWN}-2`, KEY, ['can you look at ABC-1?', 'and now?', 'anyone?']]])
          expect(await readFile(fileOf(OWN), 'utf8')).toBe('{"id":')
          // So the thread is there when the Jira ticket's file is damaged too.
          await writeFile(fileOf(KEY), '{"id":')
          expect((await store.list()).map((t) => [t.id, isWaiting(t)])).toEqual([[`${OWN}-2`, true]])
        })

        it('is the ticket that the thread gets when the user splits it off', async () => {
          setup()
          expect(await call(IPC.ticketsSplitThread, KEY, 'C0123ABCD', '1699900000.483089')).toMatchObject({ id: OWN, key: 'SLACK-1', ownTicket: true })
          expect((await store.listAll()).map((t) => t.id).sort()).toEqual([KEY, OWN])
        })

        it('when it cannot be written, or the app ended before it was, the ask is told, and the next report makes it', async () => {
          await rm(join(root, 'tickets', OWN), { recursive: true })
          await store.upsert(host())
          const { told, add } = inbox({ add: () => Promise.reject(new Error('ENOSPC')) })
          expect(await add(asks(FIRST, 'can you look at ABC-1?'))).toBe('Updated in the inbox.')
          expect(told).toEqual([`asked ${KEY}`])
          expect((await store.listAll()).map((t) => t.id)).toEqual([KEY])
          expect(await inbox().add(asks(FIRST, 'can you look at ABC-1?'))).toBe('Already in the inbox.')
          expect((await store.listAll()).map((t) => [t.id, t.mergedInto])).toEqual(expect.arrayContaining([[OWN, KEY]]))
        })

        it('has the whole text of a long ask, not only what is kept of a message', async () => {
          const long = `${'a long story about ABC-1 '.repeat(130)}and the end`
          expect(long.length).toBeGreaterThan(3000)
          const other = { ...asks(LATER, long), permalink: `https://x.slack.com/archives/C0999WXYZ/p${LATER.replace('.', '')}` }
          await inbox().add({ ...other, messages: undefined })
          setup()
          expect(await call(IPC.ticketsSplitThread, KEY, 'C0999WXYZ', LATER)).toMatchObject({ description: long })
        })

        it('hears of my answer also when the report was about another ticket of that thread', async () => {
          // A second ticket of the thread, as version 1.1 made them: started, and with a later ask.
          const thread = (await store.get(KEY))!.linked![0]!
          const twin = { ...thread, permalink: mention(LATER).permalink, messages: [{ ts: LATER, author: 'Jane Q Doe', text: 'and now?', mentionsMe: true }] }
          await store.upsert(ticket({ id: 'twin', source: 'slack', key: 'SLACK-8', slack: twin, sessionId: SESSION, sourceTime: { at: 1_700_050_000_353, kind: 'sent' } }))
          await inbox().add(answer('1700060000.000100'))
          expect((await store.get(KEY))?.linked?.[0]?.messages?.map((m) => m.text)).toEqual(['can you look at ABC-1?', 'yes'])
          expect(messagesOf(await store.get(OWN))).toEqual(['can you look at ABC-1?', 'yes'])
        })

        it('never over a ticket that the user began since the list was read, and the window is not told that it was', async () => {
          const stale = await store.listAll()
          const begun = await store.update(OWN, (t) => ({ ...t, sessionId: SESSION }))
          const late = inbox({ listAll: async () => stale })
          await late.add(asks(LATER, 'and now?'))
          expect(await store.get(OWN)).toEqual(begun)
          // It would hide the running ticket until that one changes again.
          expect(late.changed).toEqual([KEY])
        })

        it('nor over one whose start is still running', async () => {
          const before = await store.get(OWN)
          const changed: string[] = []
          const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => 1_700_100_000_000, isRunning: (id) => id === OWN, onTicketChanged: (t) => changed.push(t.id) })
          await tools.addToInbox(asks(LATER, 'and now?'), { sessionId: 'w' })
          expect([await store.get(OWN), changed]).toEqual([before, [KEY]])
        })

        it('never over a ticket that the list missed', async () => {
          const begun = await store.update(OWN, (t) => ({ ...t, sessionId: SESSION }))
          const blink = inbox({ listAll: async () => (await store.listAll()).filter((t) => t.id !== OWN) })
          await blink.add(asks(LATER, 'and now?'))
          expect(await store.get(OWN)).toEqual(begun)
        })
      })

      describe('a ticket that takes a thread in is shown, so none grows', () => {
        const at = (n: number): string => `17000002${String(n).padStart(2, '0')}.000100`
        const POST = 'can someone please review the export job before the release goes out today?'
        const [A, B] = ['C0123ABCD', 'C0999WXYZ']
        const say = (n: number, channel: string, thread: number, text: string, mine = false): InboxItemInput => ({
          channel: '#x',
          author: mine ? 'me' : 'Jane Doe',
          permalink: `https://x.slack.com/archives/${channel}/p${at(n).replace('.', '')}${thread === n ? '' : `?thread_ts=${at(thread)}&cid=${channel}`}`,
          threadTs: at(thread),
          text,
          messages: [{ ts: at(n), author: mine ? 'me' : 'Jane Doe', text, ...(mine ? { mine: true } : { mentionsMe: true }) }]
        })
        const fileOf = (id: string): string => join(root, 'tickets', id, 'ticket.json')
        const add = (i: InboxItemInput): Promise<string> => inbox().add(i)
        const shown = async (): Promise<string[]> => (await store.list()).map((t) => t.key).sort()
        beforeEach(async () => {
          // A thread that turned out to be about ABC-1, and is answered. The answer names a second key: on its own again, it stays so.
          await store.upsert(host())
          for (const i of [say(1, A, 1, POST), say(2, A, 1, 'it is ABC-1'), say(3, A, 1, 'yes, with ABC-2', true)]) await add(i)
          expect(await shown()).toEqual([KEY])
        })

        it('after a day on version 1.1, which drops `linked`: the same report four times, and a launch', async () => {
          await store.update(KEY, (t) => markDone(t, 1_700_100_000_000))
          const known = JSON.parse(await readFile(fileOf(KEY), 'utf8')) as Ticket
          delete known.linked
          await writeFile(fileOf(KEY), JSON.stringify(known))
          expect(await shown()).toEqual([KEY, 'SLACK-1'])

          await add(say(5, B, 5, POST))
          const [after, all] = [await shown(), (await store.listAll()).length]
          expect(after).toEqual([KEY, 'SLACK-1'])
          for (let n = 0; n < 4; n++) {
            expect(await add(say(5, B, 5, POST))).toBe('Already in the inbox.')
            expect([await shown(), (await store.listAll()).length]).toEqual([after, all])
          }
          expect(await mergeDuplicates(store, 1_700_200_000_000)).toBe(0)
          expect((await readdir(root)).filter((n) => n.startsWith('tickets.bak'))).toEqual([])
        })

        it('what it took in while the other file was damaged still asks once that is repaired', async () => {
          // One message in two channels, which went into ABC-1 together; then the second thread had news there.
          const [C, D] = ['C0777LMNO', 'C0888PQRS']
          const words = `${POST} It is for the other team.`
          for (const i of [say(5, C, 5, words), say(6, D, 6, words), say(7, C, 5, 'it is ABC-1'), say(8, D, 6, 'any news?')]) await add(i)
          expect(await shown()).toEqual([KEY])
          const good = await readFile(fileOf(KEY), 'utf8')
          await writeFile(fileOf(KEY), '{"id":')
          await add(say(10, D, 6, 'prod is down'))
          const asks = async (): Promise<boolean> => (await store.list()).some((t) => slackRefs(t).some((ref) => isWaiting({ slack: ref, done: t.done }) && ref.messages?.some((m) => m.text === 'prod is down')))
          expect(await asks()).toBe(true)
          await writeFile(fileOf(KEY), good)
          expect(await asks()).toBe(true)
        })
      })

      it('the app may end at any write: after the next check, which reports the same again, everything is as if it had not', async () => {
        const at = (n: number): string => `17000001${String(n).padStart(2, '0')}.000100`
        const say = (n: number, channel: string, thread: number, text: string, mine = false): InboxItemInput => ({
          channel: '#x',
          author: mine ? 'me' : 'Jane Doe',
          permalink: `https://x.slack.com/archives/${channel}/p${at(n).replace('.', '')}${thread === n ? '' : `?thread_ts=${at(thread)}&cid=${channel}`}`,
          threadTs: at(thread),
          text,
          messages: [{ ts: at(n), author: mine ? 'me' : 'Jane Doe', text, ...(mine ? { mine: true } : { mentionsMe: true }) }]
        })
        const POST = 'can someone please review the export job before the release goes out today?'
        const [A, B, C, D] = ['C0123ABCD', 'C0999WXYZ', 'C0777LMNO', 'D0123ABCD']
        const reports = [
          say(1, A, 1, 'can you look at ABC-1?'), // attached at once, with a hidden ticket
          say(2, B, 2, POST), // a ticket of its own
          say(3, C, 3, POST), // the same message elsewhere: attached to that one
          say(4, A, 1, 'yes', true),
          say(5, B, 2, 'it is ABC-1 by the way'), // both go into ABC-1
          say(6, D, 6, 'lunch?'),
          say(7, C, 3, 'any news?'),
          say(8, A, 1, 'and now?')
        ]
        /** Which asks are on tickets that are shown and wait, by thread, and that each attached thread has its hidden ticket. */
        const state = async (s: TicketStore): Promise<[threads: unknown[][], alone: unknown[]]> => {
          const [all, shown] = [await s.listAll(), await s.list()]
          const threads = shown.flatMap((t) => slackRefs(t).map((ref) => [`${ref.channelId}/${ref.threadTs}`, t.source, isWaiting({ slack: ref, done: t.done }), ref.messages?.map((m) => m.text)]))
          const alone = shown.flatMap((t) => (t.linked ?? []).filter((ref) => !all.some((x) => x.mergedInto !== undefined && x.slack && samePlace(x.slack, ref) && JSON.stringify(x.slack.messages) === JSON.stringify(ref.messages))))
          return [threads.sort(), alone]
        }
        /** Every report in order; the app ends at write `cut`, starts again, and goes on with the report it was at. */
        async function run(cut: number): Promise<{ state: [threads: unknown[][], alone: unknown[]]; writes: number }> {
          const dir = await mkdtemp(join(tmpdir(), 'td-cut-'))
          const disk = createTicketStore(dir)
          await disk.upsert(host())
          let writes = 0
          const dies = <A extends unknown[], R>(write: (...a: A) => Promise<R>) => (...a: A): Promise<R> => (writes++ >= cut ? Promise.reject(new Error('the app has ended')) : write(...a))
          const handler = (s: TicketStore) => createToolHandlers({ store: s, isWatcherSession: () => true, now: () => 1_700_100_000_000 })
          const first = handler({ ...disk, update: dies(disk.update), add: dies(disk.add), upsert: dies(disk.upsert) })
          for (const item of reports) {
            await first.addToInbox(item, { sessionId: 'w' }).catch(() => undefined)
            if (writes <= cut) continue
            const again = handler(createTicketStore(dir))
            for (const later of reports.slice(reports.indexOf(item))) await again.addToInbox(later, { sessionId: 'w' })
            break
          }
          const result = { state: await state(createTicketStore(dir)), writes }
          await rm(dir, { recursive: true })
          return result
        }
        const whole = await run(Infinity)
        expect(whole.writes).toBeGreaterThan(12)
        expect(whole.state[0].map((x) => x.slice(0, 3))).toEqual([[`${A}/${at(1)}`, 'jira', true], [`${C}/${at(3)}`, 'jira', true], [`${B}/${at(2)}`, 'jira', true], [`${D}/${at(6)}`, 'slack', true]])
        expect(whole.state[1]).toEqual([])
        for (let cut = 0; cut < whole.writes; cut++) expect([cut, (await run(cut)).state]).toEqual([cut, whole.state])
      })

      it('is worked out on the fresh copy: a session that began since the list was read is kept', async () => {
        await store.upsert(host())
        const stale = await store.listAll()
        await store.update(KEY, (t) => ({ ...t, sessionId: SESSION, branch: 'b' }))
        const late = inbox({ listAll: async () => stale })
        await late.add(asks(FIRST, 'ABC-1?'))
        expect(await store.get(KEY)).toMatchObject({ sessionId: SESSION, branch: 'b', linked: [{ messages: [{ text: 'ABC-1?' }] }] })
      })

      it('a thread that names the key later goes there: the window hears of the ticket that is left first, and that one is told', async () => {
        await store.upsert(host())
        const seen: Ticket[] = []
        const told: string[] = []
        const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => 1_700_100_000_000, onTicketChanged: (t) => seen.push(t), onSlackAsk: (t) => told.push(t.id) })
        const w = { sessionId: 'w' }
        await tools.addToInbox(asks(FIRST, 'the export fails'), w)
        const own = seen[0]!
        seen.length = told.length = 0
        expect(await tools.addToInbox(asks(LATER, 'it is ABC-1'), w)).toBe('Updated in the inbox.')
        expect(seen.map((t) => [t.id, t.mergedInto])).toEqual([[own.id, undefined], [KEY, undefined], [own.id, KEY]])
        expect(told).toEqual([KEY])
        expect((await store.list()).map((t) => t.id)).toEqual([KEY])
        expect((await store.get(KEY))?.linked?.[0]?.messages?.map((m) => m.text)).toEqual(['the export fails', 'it is ABC-1'])
        // The next new thread does not get the key of the hidden one.
        await tools.addToInbox(mention('1700060000.000100', { permalink: 'https://x.slack.com/archives/C0123ABCD/p1700060000000100', text: 'other' }), w)
        expect((await store.list()).map((t) => t.key).sort()).toEqual([KEY, 'SLACK-2'])
      })

      it('the banner and the glow are for the ticket that is shown, in the words of the thread that has just asked', async () => {
        await store.upsert(host())
        const asked: SlackAsk[] = []
        const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => 1_700_100_000_000, onSlackAsk: (t, _change, thread) => asked.push(slackAsk(t, thread)) })
        const add = (i: InboxItemInput): Promise<string> => tools.addToInbox(i, { sessionId: 'w' })
        const elsewhere = (ts: string, text: string): InboxItemInput => ({ ...asks(ts, text), channel: '#exports', permalink: `https://x.slack.com/archives/C0999WXYZ/p${ts.replace('.', '')}` })
        const last = (): unknown => [asked.length, asked.at(-1)?.id, asked.at(-1)?.title, asked.at(-1)?.message]

        await add(elsewhere(LATER, 'is ABC-1 still open?'))
        expect(last()).toEqual([1, KEY, 'Jane Q Doe', 'is ABC-1 still open?'])
        expect(asked.at(-1)).toMatchObject({ from: 'Jane Q Doe', thread: { channelId: 'C0999WXYZ', threadTs: LATER } })
        // An older thread, found later: the one before is the latest ask of the ticket, but not the one that has just come.
        await add(asks(FIRST, 'can someone review the export job?'))
        const [own] = await slackTickets()
        expect(last()).toEqual([2, own!.id, 'Jane Q Doe', 'can someone review the export job?'])
        // It goes into the Jira ticket with its next message: that id is told, not the one that is hidden by now.
        await add(asks('1700000300.000100', 'it is ABC-1, by the way'))
        expect(last()).toEqual([3, KEY, 'Jane Q Doe', 'it is ABC-1, by the way'])
        expect((await store.get(own!.id))?.mergedInto).toBe(KEY)
      })

      it('when it cannot go there it stays where it is, and is told', async () => {
        await store.upsert(host())
        const update: TicketStore['update'] = (id, fn) => (id === KEY ? Promise.reject(new Error('EACCES')) : store.update(id, fn))
        const { told, add } = inbox({ update })
        await add(asks(FIRST, 'the export fails'))
        const [own] = await slackTickets()
        told.length = 0
        expect(await add(asks(LATER, 'it is ABC-1'))).toBe('Updated in the inbox.')
        expect(told).toEqual([`asked ${own!.id}`])
        expect(isWaiting((await store.get(own!.id))!)).toBe(true)
        // The next check tries again, also without news.
        expect(await inbox().add(asks(LATER, 'it is ABC-1'))).toBe('Already in the inbox.')
        expect((await store.list()).map((t) => t.id)).toEqual([KEY])
      })

      it('not while the user starts it', async () => {
        await store.upsert(host())
        await inbox().add(asks(FIRST, 'the export fails'))
        const [own] = await slackTickets()
        const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => 1_700_100_000_000, isRunning: (id) => id === own!.id })
        await tools.addToInbox(asks(LATER, 'it is ABC-1'), { sessionId: 'w' })
        expect((await store.get(own!.id))?.mergedInto).toBeUndefined()
        expect(await store.get(KEY)).toEqual(host())
      })
    })

    it('the answers to the model hold nothing from Slack', async () => {
      const { add } = inbox()
      const secret = 'zebra-text'
      const said = [await add(mention(FIRST, { text: secret, author: secret, channel: secret })), await add(mention(FIRST, { text: secret, author: secret })), await add(mention(LATER, { text: secret }))]
      expect(said).toEqual(['Added to the inbox.', 'Already in the inbox.', 'Updated in the inbox.'])
    })
  })

  describe('addToInbox: a report without a usable link is sent back once per run', () => {
    const SENT_BACK = 'This report has no usable permalink. Copy the Permalink of the search result and report it again.'
    const item = (over: Partial<InboxItemInput> = {}): InboxItemInput => ({ channel: 'payments', author: 'maya', permalink: '', threadTs: '', text: 'refunds fail', ...over })
    const make = (live: (id: string) => boolean = () => true) => createToolHandlers({ store, isWatcherSession: live, now: () => 1_700_100_000_000 })

    it.each([
      ['none', ''],
      ['words', 'see the thread'],
      ['no message', 'https://x.slack.com/archives/C0123ABCD'],
      ['another host', 'https://x.example.com/archives/C0123ABCD/p1700000000000100'],
      ['a thread that is not in the list', 'C0123ABCD/1700000000.000100']
    ])('%s: the first one is an error and saves nothing, the next is taken by the inbox as before', async (_n, permalink) => {
      const tools = make()
      await expect(tools.addToInbox(item({ permalink }), { sessionId: 'run-1' })).rejects.toThrow(SENT_BACK)
      expect(await store.list()).toEqual([])
      expect(await tools.addToInbox(item({ permalink }), { sessionId: 'run-1' })).toBe('Added to the inbox.')
      expect(await tools.addToInbox(item({ permalink, text: 'another one' }), { sessionId: 'run-1' })).toBe('Updated in the inbox.')
    })

    it('two runs at the same time never share it', async () => {
      const tools = make()
      await expect(tools.addToInbox(item(), { sessionId: 'run-1' })).rejects.toThrow(SENT_BACK)
      await expect(tools.addToInbox(item(), { sessionId: 'run-2' })).rejects.toThrow(SENT_BACK)
      expect(await tools.addToInbox(item(), { sessionId: 'run-1' })).toBe('Added to the inbox.')
      expect(await tools.addToInbox(item(), { sessionId: 'run-2' })).toBe('Already in the inbox.')
    })

    describe('when the run has ended, the app puts in the one that never came again', () => {
      const TS = '1700000001.000100'
      const message = { ts: TS, author: 'maya', text: 'refunds fail', mentionsMe: true }
      const link = 'https://x.slack.com/archives/C0123ABCD/p1700000001000100'
      const slack = async (): Promise<Ticket[]> => (await store.list()).filter((t) => t.source === 'slack')
      /** What the handler does with these reports of one run, whose token is gone when it has ended. */
      async function ended(take: boolean, ...reports: InboxItemInput[]): Promise<number> {
        let live = true
        const tools = make(() => live)
        for (const r of reports) await tools.addToInbox(r, { sessionId: 'run-1' }).catch((e: Error) => expect(e.message).toBe(SENT_BACK))
        live = false
        return (await tools.finishReports('run-1', take)).added
      }

      it('with its messages', async () => {
        expect(await ended(true, item({ messages: [message] }), item({ permalink: link.replace('01000100', '09000100'), text: 'another' }))).toBe(1)
        expect((await slack()).find((t) => t.description === 'refunds fail')?.slack?.messages).toEqual([expect.objectContaining({ ts: TS })])
      })

      it.each<[string, InboxItemInput]>([
        ['with its link', item({ permalink: link })],
        ['with its message, in other words', item({ permalink: link.replace('01000100', '02000100'), text: 'x', messages: [{ ...message, text: 'Refunds fail!' }] })],
        ['without a link once more', item({ messages: [message] })]
      ])('not when it came again %s', async (_n, again) => {
        expect(await ended(true, item({ messages: [message] }), again)).toBe(0)
        expect(await slack()).toHaveLength(1)
      })

      it('one without any time goes in: nothing says that it came again', async () => {
        expect(await ended(true, item(), item({ permalink: link, text: 'another' }))).toBe(1)
        expect((await slack()).map((t) => t.description).sort()).toEqual(['another', 'refunds fail'])
        // But the same text a second time is none.
        expect(await ended(true, item(), item())).toBe(0)
      })

      it('nothing when the run did not finish, or had none', async () => {
        expect(await ended(false, item({ messages: [message] }))).toBe(0)
        expect(await ended(true)).toBe(0)
        expect(await slack()).toEqual([])
      })
    })

    it('someone who may not report is refused as before, and uses up no run', async () => {
      const tools = make((id) => id === 'run-1')
      await expect(tools.addToInbox(item(), { sessionId: 'nope' })).rejects.toThrow(/watcher/)
      await expect(tools.addToInbox(item(), { sessionId: 'run-1' })).rejects.toThrow(SENT_BACK)
    })

    it('a thread of the list, read without a search, is reported by its entry: it lands on its own ticket and keeps its link', async () => {
      const permalink = 'https://x.slack.com/archives/C0123ABCD/p1700000200000100?thread_ts=1700000100.000100&cid=C0123ABCD'
      await store.upsert(
        ticket({ id: 'old', key: 'SLACK-1', source: 'slack', title: '@you in #payments: please look', description: 'please look', slack: { channel: '#payments', author: 'maya', permalink, threadTs: '' } })
      )
      const messages = [
        { ts: '1700000100.000100', author: 'sam', text: 'the export is slow' },
        { ts: '1700000200.000100', author: 'maya', text: 'please look', mentionsMe: true, threadTs: '1700000100.000100' },
        { ts: '1700000300.000100', author: 'me', text: 'on it', mine: true, threadTs: '1700000100.000100' }
      ]
      const report = item({ channel: 'the payments team', author: 'sam', text: 'the export is slow', permalink: 'C0123ABCD/1700000100.000100', messages })
      expect(await make().addToInbox(report, { sessionId: 'run-1' })).toBe('Updated in the inbox.')
      const all = (await store.list()).filter((t) => t.source === 'slack')
      expect(all).toHaveLength(1)
      expect(all[0]).toMatchObject({ id: 'old', title: 'maya: please look', slack: { permalink, messages, readAt: 1_700_100_000_000 } })
      expect(isWaiting(all[0]!)).toBe(false)
    })

    it('one that is attached to a Jira ticket lands there, and my answer ends its wait', async () => {
      const permalink = 'https://x.slack.com/archives/C0123ABCD/p1700000200000100?thread_ts=1700000100.000100&cid=C0123ABCD'
      const slack = { channel: '#payments', channelId: 'C0123ABCD', author: 'maya', permalink, threadTs: '1700000100.000100' }
      await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1', linked: [{ ...slack, messages: [{ ts: '1700000200.000100', author: 'maya', text: 'see ABC-1', mentionsMe: true, threadTs: '1700000100.000100' }] }] }))
      expect(trackedThreads(await store.list())).toEqual([{ channelId: 'C0123ABCD', threadTs: '1700000100.000100', read: false }])
      const messages = [
        { ts: '1700000100.000100', author: 'sam', text: 'the export is slow' },
        { ts: '1700000200.000100', author: 'maya', text: 'see ABC-1', mentionsMe: true, threadTs: '1700000100.000100' },
        { ts: '1700000300.000100', author: 'me', text: 'on it', mine: true, threadTs: '1700000100.000100' }
      ]
      expect(await make().addToInbox(item({ permalink: 'C0123ABCD/1700000100.000100', messages }), { sessionId: 'run-1' })).toBe('Updated in the inbox.')
      const all = await store.list()
      expect(all.map((t) => t.id)).toEqual(['ABC-1'])
      expect(all[0]?.linked).toEqual([{ ...slack, messages, readAt: 1_700_100_000_000 }])
      expect(isWaiting(all[0]!)).toBe(false)
      expect(trackedThreads(all)).toEqual([{ channelId: 'C0123ABCD', threadTs: '1700000100.000100', read: true }])
    })
  })

  describe('addToInbox: a channel thread that does not mention the user makes no ticket', () => {
    const NO_MENTION = 'No message of this thread mentions the user. Report only threads in which one does, with mentionsMe on it.'
    const LEFT_OUT = 'Left out: no message of this thread mentions the user.'
    const link = (n: number, channel = 'C0123ABCD'): string => `https://x.slack.com/archives/${channel}/p170000000${n}000100`
    const said = (n: number, text: string, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: `170000000${n}.000100`, author: 'maya', text, ...over })
    const item = (n: number, text: string, over: Partial<InboxItemInput> = {}): InboxItemInput => ({ channel: '#x', author: 'maya', permalink: link(n), threadTs: '', text, messages: [said(n, text)], ...over })
    const slack = async (): Promise<Ticket[]> => (await store.list()).filter((t) => t.source === 'slack')
    let ids = { users: ['U0123ABCD'], groups: ['S0123ABCD'] }
    const told: string[] = []
    const make = () =>
      createToolHandlers({ store, isWatcherSession: () => true, now: () => 1_700_100_000_000, mentionIds: () => ids, onSlackAsk: (t) => told.push(t.id) })
    const w = { sessionId: 'run-1' }
    beforeEach(() => {
      ids = { users: ['U0123ABCD'], groups: ['S0123ABCD'] }
      told.length = 0
    })

    it('the first time it is an error, then it is left out, without a word to the user', async () => {
      const tools = make()
      await expect(tools.addToInbox(item(1, 'similar'), w)).rejects.toThrow(NO_MENTION)
      expect(await tools.addToInbox(item(1, 'similar'), w)).toBe(LEFT_OUT)
      expect(await tools.addToInbox(item(1, 'similar'), w)).toBe(LEFT_OUT)
      // Each thread has its own one time.
      await expect(tools.addToInbox(item(2, 'similar'), w)).rejects.toThrow(NO_MENTION)
      expect(await slack()).toEqual([])
      expect(told).toEqual([])
      expect(await tools.finishReports('run-1', true)).toEqual({ added: 0, leftOut: 2 })
      // The next run begins anew.
      await expect(tools.addToInbox(item(1, 'similar'), w)).rejects.toThrow(NO_MENTION)
    })

    it.each<[string, InboxItemInput]>([
      ['a mention that the model did not mark', item(1, 'look <@U0123ABCD|jane.doe>')],
      ['a mark, though the text has no mention any more', item(1, 'look @jane', { messages: [said(1, 'look @jane', { mentionsMe: true })] })],
      ['a mention in an earlier message of the thread', item(2, 'and?', { messages: [said(1, '<@U0123ABCD>'), said(2, 'and?')] })],
      ['a direct message', item(1, 'similar', { permalink: link(1, 'D0123ABCD') })]
    ])('%s makes one, marked and waiting', async (_n, report) => {
      expect(await make().addToInbox(report, w)).toBe('Added to the inbox.')
      const [t] = await slack()
      expect(isWaiting(t!)).toBe(true)
      expect(told).toEqual([t!.id])
    })

    it('a tag of a group of the user makes one with the mark of the group, which waits for nobody and is not told', async () => {
      expect(await make().addToInbox(item(1, 'look <!subteam^S0123ABCD>'), w)).toBe('Added to the inbox.')
      const [t] = await slack()
      expect([isWaiting(t!), t!.slack!.messages![0]!.groups, told]).toEqual([false, ['S0123ABCD'], []])
    })

    it('a thread that a ticket has is never refused: an answer in it has no mention', async () => {
      const tools = make()
      await tools.addToInbox(item(1, 'look <@U0123ABCD>'), w)
      const later = { permalink: `${link(3)}?thread_ts=1700000001.000100&cid=C0123ABCD`, messages: [said(3, 'on it', { mine: true, threadTs: '1700000001.000100' })] }
      expect(await tools.addToInbox(item(3, 'on it', later), w)).toBe('Updated in the inbox.')
      const [t] = await slack()
      await store.update(t!.id, (x) => ({ ...x, done: true }))
      expect(await tools.addToInbox(item(4, 'thanks', { permalink: later.permalink.replace('p1700000003', 'p1700000004'), messages: [said(4, 'thanks', { threadTs: '1700000001.000100' })] }), w)).not.toBe(LEFT_OUT)
      expect(await slack()).toHaveLength(1)
    })

    it('nor is an answer in the thread of a ticket that was put in without a link: it has no channel id', async () => {
      const root = '1700000001.000100'
      const tools = make()
      await expect(tools.addToInbox(item(1, 'look <@U0123ABCD>', { permalink: '', threadTs: root }), w)).rejects.toThrow('no usable permalink')
      expect(await tools.finishReports('run-1', true)).toEqual({ added: 1, leftOut: 0 })
      const [put] = await slack()
      expect([isWaiting(put!), put!.slack?.channelId]).toEqual([true, undefined])
      const answer = item(3, 'on it', { author: 'Sam Roe', permalink: `${link(3)}?thread_ts=${root}&cid=C0123ABCD`, messages: [said(3, 'on it', { author: 'Sam Roe', mine: true, threadTs: root })] })
      expect(await tools.addToInbox(answer, w)).toBe('Updated in the inbox.')
      const [t, ...others] = await slack()
      expect([t!.id, isWaiting(t!), others]).toEqual([put!.id, false, []])
    })

    it('it is not attached to the ticket whose key it names either', async () => {
      await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1' }))
      const tools = make()
      await expect(tools.addToInbox(item(1, 'ABC-1 is slow'), w)).rejects.toThrow(NO_MENTION)
      expect(await tools.addToInbox(item(1, 'ABC-1 is slow'), w)).toBe(LEFT_OUT)
      expect((await store.get('ABC-1'))?.linked).toBeUndefined()
      expect(told).toEqual([])
      // Once a message in it does, it is; and from then on it is a thread that a ticket has.
      expect(await tools.addToInbox(item(2, 'ABC-1 is slow <@U0123ABCD>'), w)).toBe('Updated in the inbox.')
      expect(await tools.addToInbox(item(2, 'and?', { permalink: `${link(3)}?thread_ts=1700000002.000100&cid=C0123ABCD`, messages: [said(3, 'and?', { threadTs: '1700000002.000100' })] }), w)).not.toBe(LEFT_OUT)
      expect((await store.get('ABC-1'))?.linked).toHaveLength(1)
    })

    describe('in a thread that a ticket has, only a mention asks', () => {
      const root = '1700000001.000100'
      /** A later message of the thread that message 1 began. */
      const later = (n: number, text: string, over: Partial<InboxItemInput> = {}): InboxItemInput =>
        item(n, text, { permalink: `${link(n)}?thread_ts=${root}&cid=C0123ABCD`, messages: [said(n, text, { threadTs: root })], ...over })
      let tools: ReturnType<typeof make>
      beforeEach(async () => {
        tools = make()
        await tools.addToInbox(item(1, 'look <@U0123ABCD>', { messages: [said(1, 'look <@U0123ABCD>'), said(2, 'on it', { mine: true, author: 'Sam Roe', threadTs: root })] }), w)
        told.length = 0
      })
      const state = async (): Promise<unknown> => {
        const [t, ...others] = await slack()
        return [isWaiting(t!), told.length, others.length, t!.slack?.messages?.at(-1)?.text]
      }

      it.each<[string, () => InboxItemInput, boolean]>([
        ['a message that only looks similar, though the report is about it', () => later(3, 'similar'), false],
        ['the same in a report without messages: its text says so', () => later(3, 'similar', { messages: undefined }), false],
        ['a mention in a report without messages', () => later(3, 'and <@U0123ABCD>?', { messages: undefined }), true],
        ['a mention that the messages leave out', () => later(3, 'and <@U0123ABCD>?', { messages: [said(1, 'look <@U0123ABCD>')] }), true],
        ['what I wrote myself, with my id in it, when the messages leave it out', () => later(3, 'as I said to <@U0123ABCD>', { author: 'Sam Roe', messages: [said(2, 'on it', { mine: true, author: 'Sam Roe', threadTs: root })] }), false]
      ])('%s', async (_n, report, asks) => {
        expect(await tools.addToInbox(report(), w)).toBe('Updated in the inbox.')
        expect(await state()).toEqual([asks, asks ? 1 : 0, 0, report().text])
        // And the same again says nothing new.
        expect(await tools.addToInbox(report(), w)).toBe('Already in the inbox.')
      })

      it('while no id is known a mark of the model decides alone, also about a report without messages', async () => {
        ids = { users: [], groups: [] }
        await tools.addToInbox(later(3, 'and <@U0123ABCD>?'), w)
        await tools.addToInbox(later(4, 'and <@U0123ABCD>?', { messages: undefined }), w)
        expect(await state()).toEqual([false, 0, 0, 'and <@U0123ABCD>?'])
        // Such a check is made again, and then the app sees it.
        ids = { users: ['U0123ABCD'], groups: [] }
        expect(await tools.addToInbox(later(4, 'and <@U0123ABCD>?'), w)).toBe('Updated in the inbox.')
        expect(await state()).toEqual([true, 1, 0, 'and <@U0123ABCD>?'])
      })
    })

    it('a mention in a report without messages makes a ticket that waits, and its thread is read at the next check', async () => {
      await make().addToInbox(item(1, 'look <@U0123ABCD>', { messages: undefined }), w)
      const [t] = await slack()
      expect([isWaiting(t!), t!.slack?.readAt]).toEqual([true, undefined])
      expect(trackedThreads([t!])).toEqual([{ channelId: 'C0123ABCD', threadTs: '1700000001.000100', read: false }])
    })

    it('what I wrote myself makes no ticket, also when it holds my id and the messages leave it out', async () => {
      const report = item(3, 'as I said to <@U0123ABCD>', { author: 'Sam Roe', messages: [said(1, 'similar'), said(2, 'on it', { mine: true, author: 'Sam Roe' })] })
      await make().addToInbox(report, w)
      expect(await slack()).toEqual([])
      expect(told).toEqual([])
    })

    it('without any known id a mark decides alone: such a check never moves the window, so what is left out is found again', async () => {
      ids = { users: [], groups: [] }
      const tools = make()
      await expect(tools.addToInbox(item(1, 'look <@U0123ABCD>'), w)).rejects.toThrow(NO_MENTION)
      expect(await tools.addToInbox(item(2, 'x', { messages: [said(2, 'x', { mentionsMe: true })] }), w)).toBe('Added to the inbox.')
    })

    it('a report that the app puts in at the end of a run is marked too', async () => {
      const tools = make()
      const lost = item(1, 'look <@U0123ABCD>', { permalink: '' })
      await expect(tools.addToInbox(lost, w)).rejects.toThrow('no usable permalink')
      expect(await tools.finishReports('run-1', true)).toEqual({ added: 1, leftOut: 0 })
      expect((await slack())[0]?.slack?.messages?.[0]).toMatchObject({ mentionsMe: true })
    })
  })

  describe('tickets:splitThread', () => {
    const [T1, T2, T3] = ['1700000000.000100', '1700000010.000100', '1700000020.000100']
    const link = (channelId: string, ts: string, thread?: string): string => `https://x.slack.com/archives/${channelId}/p${ts.replace('.', '')}${thread ? `?thread_ts=${thread}&cid=${channelId}` : ''}`
    const said = (ts: string, text: string, over = {}) => ({ ts, author: 'Jane Doe', text, ...over })
    const report = (channelId: string, messages: Array<ReturnType<typeof said> & { threadTs?: string }>): InboxItemInput => {
      const last = messages.at(-1)!
      return { channel: '#x', author: last.author, permalink: link(channelId, last.ts, last.threadTs), threadTs: '', text: last.text, messages }
    }
    const told: string[] = []
    let add: (i: InboxItemInput) => Promise<string>
    beforeEach(() => {
      told.length = 0
      setup({ now: () => 1_700_100_000_000 })
      const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => 1_700_100_000_000, onSlackAsk: (t) => told.push(t.id) })
      add = (i) => tools.addToInbox(i, { sessionId: 'w' })
    })

    it('an attached thread gets a ticket: written first, both sent to the window, and the next check leaves it there', async () => {
      await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1', sessionId: '11111111-1111-4111-8111-111111111111' }))
      const item = report('C0123ABCD', [said(T1, 'see ABC-1', { mentionsMe: true })])
      await add(item)
      const own = (await call(IPC.ticketsSplitThread, 'ABC-1', 'C0123ABCD', T1)) as Ticket
      expect(own).toMatchObject({ key: 'SLACK-1', ownTicket: true, slack: { channelId: 'C0123ABCD', threadTs: T1 } })
      expect(sentOn(IPC.ticketsOnChanged).map(([t]) => (t as Ticket).id)).toEqual([own.id, 'ABC-1'])
      expect(await store.get(own.id)).toEqual(own)
      expect(await store.get('ABC-1')).toMatchObject({ sessionId: '11111111-1111-4111-8111-111111111111' })
      expect((await store.get('ABC-1'))?.linked).toBeUndefined()
      expect(await add(item)).toBe('Already in the inbox.')
      expect(await store.list()).toHaveLength(2)
    })

    it('says that the two were taken apart, and nothing of it when nothing was', async () => {
      const apart: string[][] = []
      setup({ onApart: (ids) => void apart.push(ids) })
      await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1' }))
      await add(report('C0123ABCD', [said(T1, 'see ABC-1', { mentionsMe: true })]))
      await call(IPC.ticketsSplitThread, 'ABC-1', 'C0999WXYZ', T1)
      expect(apart).toEqual([])
      const own = (await call(IPC.ticketsSplitThread, 'ABC-1', 'C0123ABCD', T1)) as Ticket
      expect(apart).toEqual([[own.id, 'ABC-1']])
    })

    it('a thread of a channel in Teams too, and only by an id that is one', async () => {
      const linked = [teamsRef('channel', [asksInTeams(1, 'see ABC-1')])]
      await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1', linked }))
      for (const bad of ['19:x@evil.test', `${CHANNEL} `, '19:../../x@thread.v2']) await expect(call(IPC.ticketsSplitThread, 'ABC-1', bad, tsOf(1))).rejects.toThrow('Invalid input')
      const own = (await call(IPC.ticketsSplitThread, 'ABC-1', CHANNEL, tsOf(1))) as Ticket
      expect(own).toMatchObject({ ownTicket: true, slack: { app: 'teams', channelId: CHANNEL, threadTs: tsOf(1) } })
      expect(await store.get(own.id)).toEqual(own)
      expect((await store.get('ABC-1'))?.linked).toBeUndefined()
    })

    it('a merged ticket comes back as it was', async () => {
      const item = report('C0123ABCD', [said(T1, 'see ABC-1', { mentionsMe: true })])
      await add(item)
      const [first] = await store.list()
      await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1' }))
      await add({ ...item, text: 'and now?', permalink: link('C0123ABCD', T2, T1), messages: [said(T2, 'and now?', { mentionsMe: true, threadTs: T1 })] })
      expect((await store.list()).map((t) => t.id)).toEqual(['ABC-1'])
      const own = (await call(IPC.ticketsSplitThread, 'ABC-1', 'C0123ABCD', T1)) as Ticket
      expect(own).toMatchObject({ id: first!.id, key: first!.key, createdAt: first!.createdAt, ownTicket: true })
      expect((await store.list()).map((t) => t.id).sort()).toEqual(['ABC-1', first!.id].sort())
    })

    it('a thread of a direct message leaves its conversation, and each of the two is told of its own news', async () => {
      const D = 'D0123ABCD'
      await add(report(D, [said(T1, 'the plan'), said(T2, 'in the thread', { threadTs: T1 }), said(T3, 'something else')]))
      const [talk] = await store.list()
      const own = (await call(IPC.ticketsSplitThread, talk!.id, D, T1)) as Ticket
      expect(own).toMatchObject({ ownTicket: true, ownThread: T1 })
      expect((await store.get(talk!.id))?.slack?.messages?.map((m) => m.text)).toEqual(['something else'])
      told.length = 0
      const [T4, T5] = ['1700000030.000100', '1700000040.000100']
      await add(report(D, [said(T4, 'more there', { threadTs: T1 }), said(T5, 'more here')]))
      expect(told.sort()).toEqual([own.id, talk!.id].sort())
      expect((await store.get(own.id))?.slack?.messages?.map((m) => m.text)).toEqual(['the plan', 'in the thread', 'more there'])
    })

    it('when the new ticket cannot be saved, nothing changes; when the old one cannot, both have the thread', async () => {
      await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1' }))
      await add(report('C0123ABCD', [said(T1, 'see ABC-1', { mentionsMe: true })]))
      const before = await store.listAll()
      const without = (isIt: (id: string) => boolean): void =>
        setup({ store: { ...store, update: (id, fn) => (isIt(id) ? Promise.reject(new Error('EACCES')) : store.update(id, fn)) }, now: () => 1_700_100_000_000 })
      without((id) => id !== 'ABC-1')
      await expect(call(IPC.ticketsSplitThread, 'ABC-1', 'C0123ABCD', T1)).rejects.toThrow('EACCES')
      expect(await store.listAll()).toEqual(before)
      without((id) => id === 'ABC-1')
      await expect(call(IPC.ticketsSplitThread, 'ABC-1', 'C0123ABCD', T1)).rejects.toThrow('EACCES')
      expect((await store.list()).map((t) => isWaiting(t))).toEqual([true, true])
    })

    it('when the app ends between its two writes, my answer and the next ask do not undo it', async () => {
      await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1' }))
      const inThread = (ts: string, text: string, over = {}) => ({ ...said(ts, text, over), threadTs: T1 })
      await add(report('C0123ABCD', [said(T1, 'see ABC-1', { mentionsMe: true })]))
      setup({ store: { ...store, update: (id, fn) => (id === 'ABC-1' ? Promise.reject(new Error('the app has ended')) : store.update(id, fn)) }, now: () => 1_700_100_000_000 })
      await expect(call(IPC.ticketsSplitThread, 'ABC-1', 'C0123ABCD', T1)).rejects.toThrow('the app has ended')
      const own = (await store.list()).find((t) => t.ownTicket)!
      const waits = async (): Promise<string[]> => (await store.list()).filter(isWaiting).map((t) => t.id).sort()
      expect(await waits()).toEqual(['ABC-1', own.id])

      await add(report('C0123ABCD', [inThread(T2, 'yes', { author: 'me', mine: true })]))
      expect([await waits(), (await store.listAll()).map((t) => t.id).sort()]).toEqual([[], ['ABC-1', own.id]])
      told.length = 0
      await add(report('C0123ABCD', [inThread(T3, 'and now?', { mentionsMe: true })]))
      expect([told, await waits(), (await store.listAll()).length]).toEqual([[own.id], [own.id], 2])

      // The user does it again, and this time both writes go through.
      setup({ now: () => 1_700_100_000_000 })
      expect(await call(IPC.ticketsSplitThread, 'ABC-1', 'C0123ABCD', T1)).toMatchObject({ id: own.id })
      await add(report('C0123ABCD', [inThread('1700000030.000100', 'anyone? see ABC-1', { mentionsMe: true })]))
      expect((await store.list()).map((t) => [t.id, isWaiting(t)]).sort()).toEqual([['ABC-1', false], [own.id, true]])
    })

    it('a thread of a direct message whose old ticket could not be saved: trying again finishes it, with the ticket it has', async () => {
      const D = 'D0123ABCD'
      await add(report(D, [said(T1, 'the plan'), said(T2, 'in the thread', { threadTs: T1 }), said(T3, 'something else')]))
      const [talk] = await store.list()
      setup({ store: { ...store, update: (id, fn) => (id === talk!.id ? Promise.reject(new Error('EACCES')) : store.update(id, fn)) }, now: () => 1_700_100_000_000 })
      await expect(call(IPC.ticketsSplitThread, talk!.id, D, T1)).rejects.toThrow('EACCES')
      const own = (await store.list()).find((t) => t.ownThread === T1)!
      setup({ now: () => 1_700_100_000_000 })
      expect(await call(IPC.ticketsSplitThread, talk!.id, D, T1)).toMatchObject({ id: own.id })
      expect((await store.listAll()).map((t) => t.id).sort()).toEqual([talk!.id, own.id].sort())
      expect((await store.get(talk!.id))?.slack?.messages?.map((m) => m.text)).toEqual(['something else'])
      expect((await store.get(own.id))?.slack?.messages?.map((m) => m.text)).toEqual(['the plan', 'in the thread'])
    })

    describe('when the file of the ticket that the thread had', () => {
      const OWN = `slack-C0123ABCD-${T1}`
      const file = (id = OWN): string => join(root, 'tickets', id, 'ticket.json')
      const split = (): Promise<Ticket> => call(IPC.ticketsSplitThread, 'ABC-1', 'C0123ABCD', T1) as Promise<Ticket>
      /** The list was read before that file could be. */
      const missedIt = (): void => setup({ store: { ...store, listAll: async () => (await store.listAll()).filter((t) => t.id !== OWN) }, now: () => 1_700_100_000_000 })
      beforeEach(async () => {
        await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1' }))
        await add(report('C0123ABCD', [said(T1, 'see ABC-1', { mentionsMe: true })]))
      })

      it('is damaged, it gets one beside it, and the file is not touched; once it is repaired, the two are one', async () => {
        const good = await readFile(file(), 'utf8')
        await writeFile(file(), '{"id":')
        const own = await split()
        expect(own).toMatchObject({ id: `${OWN}-2`, ownTicket: true, slack: { threadTs: T1 } })
        expect(own.mergedInto).toBeUndefined()
        expect(await readFile(file(), 'utf8')).toBe('{"id":')
        expect(sentOn(IPC.ticketsOnChanged).map(([t]) => (t as Ticket).id)).toEqual([own.id, 'ABC-1'])
        expect((await store.list()).map((t) => [t.id, isWaiting(t)]).sort()).toEqual([['ABC-1', false], [own.id, true]])
        await writeFile(file(), good)
        await mergeDuplicates(store, 1_700_200_000_000)
        expect((await store.list()).map((t) => t.id).sort()).toEqual(['ABC-1', own.id])
        expect((await store.get('ABC-1'))?.linked).toBeUndefined()
      })

      it('is damaged and repaired before the next report, that report does not undo the split either', async () => {
        const good = await readFile(file(), 'utf8')
        await writeFile(file(), '{"id":')
        const own = await split()
        await writeFile(file(), good)
        await add(report('C0123ABCD', [said(T1, 'see ABC-1', { mentionsMe: true }), said(T2, 'and now?', { mentionsMe: true, threadTs: T1 })]))
        expect((await store.get('ABC-1'))?.linked).toBeUndefined()
        await mergeDuplicates(store, 1_700_200_000_000)
        expect((await store.get('ABC-1'))?.linked).toBeUndefined()
        expect((await store.list()).map((t) => t.id).sort()).toEqual(['ABC-1', own.id])
        expect((await store.get(own.id))?.slack?.messages?.map((m) => m.text)).toEqual(['see ABC-1', 'and now?'])
      })

      it('was not read with the others, it is that one: its key and its age stay', async () => {
        await store.update(OWN, (t) => ({ ...t, key: 'SLACK-7', createdAt: 5 }))
        missedIt()
        expect(await split()).toMatchObject({ id: OWN, key: 'SLACK-7', createdAt: 5, ownTicket: true })
        expect(await store.listAll()).toHaveLength(2)
      })

      it('was not read with the others and has a session, it gets one beside it: that work is not written over', async () => {
        const started = await store.update(OWN, (t) => ({ ...t, sessionId: '11111111-1111-4111-8111-111111111111', branch: 'b' }))
        missedIt()
        const own = await split()
        expect(own.id).not.toBe(OWN)
        expect(own.ownTicket).toBe(true)
        expect(await store.get(OWN)).toEqual(started)
        expect((await store.get('ABC-1'))?.linked).toBeUndefined()
      })
    })

    it('says so when the thread is not there, and takes only a channel id and a time', async () => {
      await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1' }))
      // An answer, and no error: trying again would not help, and the window says it without that.
      expect(await call(IPC.ticketsSplitThread, 'ABC-1', 'C0123ABCD', T1)).toEqual({ refused: 'That thread is not in this ticket any more.' })
      for (const args of [['ABC-1', '../x', T1], ['ABC-1', 'C0123ABCD', 'odd'], ['../x', 'C0123ABCD', T1]]) await expect(call(IPC.ticketsSplitThread, ...args)).rejects.toThrow(/Invalid/)
    })
  })

  describe('only a watcher run may report (R17, R21)', () => {
    const item = { channel: 'c', author: 'a', permalink: 'https://x.slack.com/archives/C0123ABCD/p1700000000000100', threadTs: '1', text: 't' }
    it.each([
      ['an ordinary ticket session', { sessionId: 's1', ticketId: 'tk1' }],
      ['a ticket session after /clear, even under a run id', { sessionId: 'run-1', ticketId: 'tk1' }],
      ['an unknown session', { sessionId: 'nope' }]
    ])('refuses %s', async (_n, caller) => {
      const tools = createToolHandlers({
        store,
        isWatcherSession: (s) => s === 'run-1',
        now: () => 1
      })
      await expect(tools.addToInbox(item, caller)).rejects.toThrow(/watcher/)
      await expect(tools.syncJira({ tickets: [] }, caller)).rejects.toThrow(/watcher/)
      expect(await store.list()).toEqual([])
    })

    it('a watcher run cannot write a ticket summary', async () => {
      const tools = createToolHandlers({ store, isWatcherSession: (s) => s === 'run-1', now: () => 1 })
      await expect(tools.updateSummary({ sessionId: 'run-1' }, input)).rejects.toThrow('unknown session')
      expect(await tools.addToInbox(item, { sessionId: 'run-1' })).toBe('Added to the inbox.')
    })
  })

  describe('a sync never stops a session (I5)', () => {
    const done = (key: string) => ({ key, title: 'x', status: 'Done', statusCategory: 'done' as const, url: 'https://x.atlassian.net/browse/' + key, updated: 'n' })

    it('a started ticket stays open and says Done in Jira; the user marks it done', async () => {
      await store.upsert(ticket({ id: 'SHOP-1', key: 'SHOP-1', sessionId: '33333333-3333-4333-8333-333333333333' }))
      const tools = createToolHandlers({ store, isWatcherSession: (id) => id === 'w', now: () => 1 })
      await tools.syncJira({ tickets: [done('SHOP-1')] }, { sessionId: 'w' })
      expect(await store.get('SHOP-1')).toMatchObject({ done: false, sourceStatus: 'Done in Jira', sessionId: '33333333-3333-4333-8333-333333333333' })
    })

    it('a ticket whose session is starting or running stays open', async () => {
      await store.upsert(ticket({ id: 'SHOP-1', key: 'SHOP-1' }))
      const tools = createToolHandlers({ store, isWatcherSession: (id) => id === 'w', isRunning: (id) => id === 'SHOP-1', now: () => 1 })
      await tools.syncJira({ tickets: [done('SHOP-1')] }, { sessionId: 'w' })
      expect(await store.get('SHOP-1')).toMatchObject({ done: false, sourceStatus: 'Done in Jira' })
    })
  })

  describe('syncJira (R15, and never writes repoPath)', () => {
    const entry = (key: string, over: Record<string, unknown> = {}) => ({
      key,
      title: `T ${key}`,
      status: 'In Progress',
      url: `https://example.atlassian.net/browse/${key}`,
      updated: '2026-12-21T10:00:00Z',
      ...over
    })

    it('adds, updates and flags missing tickets, keeping the started ticket repo, worktree and session', async () => {
      await store.upsert(ticket({ id: 'SHOP-1', key: 'SHOP-1', repoPath: '/repos/a', worktreePath: '/repos/a/wt', branch: 'b', sessionId: '33333333-3333-4333-8333-333333333333' }))
      await store.upsert(ticket({ id: 'SHOP-2', key: 'SHOP-2' }))
      const tools = createToolHandlers({ store, isWatcherSession: (id) => id === 'w', now: () => 9 })
      const msg = await tools.syncJira({ tickets: [entry('SHOP-1', { title: 'Renamed' }), entry('SHOP-3')] }, { sessionId: 'w' })
      expect(msg).toBe('Synced 2 Jira tickets: 1 new, 2 updated, 1 not in your open list.')

      expect(await store.get('SHOP-1')).toMatchObject({ title: 'Renamed', repoPath: '/repos/a', worktreePath: '/repos/a/wt', branch: 'b', sessionId: '33333333-3333-4333-8333-333333333333', done: false })
      expect(await store.get('SHOP-2')).toMatchObject({ done: false, sourceStatus: 'Not in your open Jira list' })
      const added = await store.get('SHOP-3')
      expect(added).toMatchObject({ source: 'jira', sourceStatus: 'In Progress', done: false })
      expect(added).not.toHaveProperty('repoPath')
    })

    it('tells of an issue that is open again, once the window has its ticket', async () => {
      const url = 'https://example.atlassian.net/browse/SHOP-1'
      await store.upsert(ticket({ id: 'SHOP-1', key: 'SHOP-1', url, done: true }))
      const told: string[] = []
      const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => 9, onTicketChanged: (t) => told.push(`${t.key} ${t.done}`), onReopened: (t) => told.push(`${t.key} reopened`) })
      await tools.syncJira({ tickets: [entry('SHOP-2')] }, { sessionId: 'w' })
      expect(told).toEqual(expect.arrayContaining(['SHOP-1 true', 'SHOP-2 false']))
      told.length = 0
      await tools.syncJira({ tickets: [entry('SHOP-1'), entry('SHOP-2')] }, { sessionId: 'w' })
      expect(told).toEqual(['SHOP-1 false', 'SHOP-1 reopened'])
    })

    it('marks done only on a Done category, and ignores an unlisted ticket', async () => {
      await store.upsert(ticket({ id: 'SHOP-1', key: 'SHOP-1' }))
      await store.upsert(ticket({ id: 'SHOP-2', key: 'SHOP-2' }))
      const tools = createToolHandlers({ store, isWatcherSession: (id) => id === 'w', now: () => 9 })
      await tools.syncJira({ tickets: [entry('SHOP-1', { status: 'Done', statusCategory: 'done' })], complete: true }, { sessionId: 'w' })
      expect((await store.get('SHOP-1'))?.done).toBe(true)
      expect((await store.get('SHOP-2'))?.done).toBe(false)
    })
  })
})

describe('graph', () => {
  const ok = { kind: 'ok', graph: { nodes: [], edges: [] }, changedCount: 1, truncated: false } as const

  it('says no-worktree for a ticket that has not been started', async () => {
    const impact = vi.fn()
    setup({ graph: { impact, change: vi.fn() } })
    await store.upsert(ticket())
    expect(await call(IPC.graphImpact, 'tk1', { depth: 2, cap: 60 })).toEqual({ kind: 'empty', reason: 'no-worktree' })
    expect(impact).not.toHaveBeenCalled()
  })

  it('asks the graph service about the ticket worktree and its main repo', async () => {
    const impact = vi.fn().mockResolvedValue(ok)
    setup({ graph: { impact, change: vi.fn() } })
    const repo = await realpath(root)
    await store.upsert(ticket({ repoPath: repo, worktreePath: repo }))
    expect(await call(IPC.graphImpact, 'tk1', { depth: 3, cap: 120 })).toEqual(ok)
    expect(impact).toHaveBeenCalledWith({ id: 'tk1', worktree: repo, repo }, { depth: 3, cap: 120 })
  })

  it('validates the options and refuses a repository outside the allow-list', async () => {
    setup({ graph: { impact: vi.fn(), change: vi.fn() } })
    await store.upsert(ticket({ repoPath: '/not/allowed/elsewhere', worktreePath: root }))
    await expect(call(IPC.graphImpact, 'tk1', { depth: 9, cap: 60 })).rejects.toThrow()
    await expect(call(IPC.graphImpact, 'tk1', { depth: 2, cap: 60 })).rejects.toThrow('Repository not allowed')
  })

  it('asks for the change in the same way, and refuses the same', async () => {
    const change = vi.fn().mockResolvedValue({ kind: 'ok' })
    setup({ graph: { impact: vi.fn(), change } })
    const repo = await realpath(root)
    await store.upsert(ticket())
    expect(await call(IPC.graphChange, 'tk1')).toEqual({ kind: 'empty', reason: 'no-worktree' })
    await store.upsert(ticket({ repoPath: repo, worktreePath: repo }))
    expect(await call(IPC.graphChange, 'tk1')).toEqual({ kind: 'ok' })
    expect(change.mock.calls).toEqual([[{ id: 'tk1', worktree: repo, repo }]])
    await store.upsert(ticket({ repoPath: '/not/allowed/elsewhere', worktreePath: root }))
    await expect(call(IPC.graphChange, 'tk1')).rejects.toThrow('Repository not allowed')
    await expect(call(IPC.graphChange, 'watcher')).rejects.toThrow('managed by the app')
  })

  it('the lines of a change come from the same reading, and are refused for the same tickets', async () => {
    const change = vi.fn().mockResolvedValue({ kind: 'ok', files: [], since: 'HEAD', sameAs: 'main', repo: root, graph: { kind: 'none' } })
    setup({ graph: { impact: vi.fn(), change } })
    const repo = await realpath(root)
    await store.upsert(ticket())
    expect(await call(IPC.diffList, 'tk1')).toEqual({ kind: 'empty', reason: 'no-worktree' })
    expect(await call(IPC.diffFile, 'tk1', 'ticket', 'a.ts', false)).toEqual({ is: 'nothing', why: 'gone' })
    await store.upsert(ticket({ repoPath: repo, worktreePath: repo }))
    expect(await call(IPC.diffList, 'tk1')).toEqual({ kind: 'ok', files: [], sameAs: 'main' })
    await store.upsert(ticket({ repoPath: '/not/allowed/elsewhere', worktreePath: root }))
    await expect(call(IPC.diffList, 'tk1')).rejects.toThrow('Repository not allowed')
    await expect(call(IPC.diffFile, 'tk1', 'ticket', 'a.ts', false)).rejects.toThrow('Repository not allowed')
    await expect(call(IPC.diffList, 'watcher')).rejects.toThrow('managed by the app')
  })
})

describe('watcher and settings', () => {
  it('reports off without a watcher, and otherwise passes status, check now and status changes through', async () => {
    setup()
    expect(await call(IPC.watcherStatus)).toEqual({ state: 'off' })

    expect(await call(IPC.watcherRuns)).toEqual([])
    const subs = new Set<(s: WatcherStatus) => void>()
    const runSubs = new Set<(r: WatcherRun[]) => void>()
    const run: WatcherRun = { id: 'r1', startedAt: 1, durationMs: 2, outcome: 'success', tools: ['x'], slackItems: 1, jiraTickets: 0 }
    const checkNow = vi.fn()
    const olderDays = vi.fn()
    handlers.clear()
    listeners.clear()
    setup({
      watcher: {
        status: () => ({ state: 'idle', lastCheckAt: 1, nextCheckAt: 2 }),
        checkNow,
        olderDays,
        setEnabled: async () => ({ ok: true as const }),
        onStatus: (cb) => (subs.add(cb), () => void subs.delete(cb)),
        runs: () => [run],
        onRuns: (cb) => (runSubs.add(cb), () => void runSubs.delete(cb))
      }
    })
    expect(await call(IPC.watcherStatus)).toEqual({ state: 'idle', lastCheckAt: 1, nextCheckAt: 2 })
    listeners.get(IPC.watcherCheckNow)?.({})
    expect(checkNow).toHaveBeenCalledOnce()
    for (const answer of ['read', 'leave', 'told', 'all of them', undefined]) listeners.get(IPC.watcherOlderDays)?.({}, answer)
    expect(olderDays.mock.calls).toEqual([['read'], ['leave'], ['told']])
    subs.forEach((cb) => cb({ state: 'checking' }))
    expect(sentOn(IPC.watcherOnStatus)).toEqual([[{ state: 'checking' }]])
    expect(await call(IPC.watcherRuns)).toEqual([run])
    runSubs.forEach((cb) => cb([run]))
    expect(sentOn(IPC.watcherOnRuns)).toEqual([[[run]]])
  })

  it('the hidden ticket is guarded on every ticket handler, and does not count toward manual keys', async () => {
    setup()
    await store.upsert(ticket({ id: 'watcher', key: 'WATCHER', source: 'manual' }))
    await expect(call(IPC.summaryRequestRefresh, 'watcher')).rejects.toThrow('managed by the app')
    await expect(call(IPC.worktreesAdopt, 'watcher', '/r', '/r/wt')).rejects.toThrow('managed by the app')
    await expect(call(IPC.graphImpact, 'watcher', { depth: 2, cap: 60 })).rejects.toThrow('managed by the app')
    const created = (await call(IPC.ticketsCreate, { title: 'first' })) as Ticket
    expect(created.key).toBe('TD-1')
  })

  it('setEnabled passes through to the composition root, and its answer back (a held launch refuses)', async () => {
    const setEnabled = vi.fn(async (): Promise<WatcherSwitchResult> => ({ ok: false, reason: 'Held off by TD_WATCHER=0' }))
    setup({ watcher: { status: () => ({ state: 'off' }), checkNow: vi.fn(), olderDays: vi.fn(), onStatus: () => () => undefined, setEnabled, runs: () => [], onRuns: () => () => undefined } })
    expect(await call(IPC.watcherSetEnabled, false)).toEqual({ ok: false, reason: 'Held off by TD_WATCHER=0' })
    expect(setEnabled).toHaveBeenCalledWith(false)
  })

  it('the app, not the renderer, runs the watcher ticket', async () => {
    setup()
    await store.upsert(ticket({ id: 'watcher', key: 'WATCHER', source: 'manual' }))
    await expect(call(IPC.ticketsStart, 'watcher', { mode: 'no-copy' })).rejects.toThrow('managed by the app')
    await expect(call(IPC.ticketsResume, 'watcher')).rejects.toThrow('managed by the app')
    await expect(call(IPC.ticketsLookAtFolder, 'watcher')).rejects.toThrow('managed by the app')
    await expect(call(IPC.ticketsRestore, 'watcher', 'a'.repeat(64))).rejects.toThrow('managed by the app')
    await expect(call(IPC.ticketsMarkDone, 'watcher')).rejects.toThrow('managed by the app')
  })

  it('settings:patch validates, saves only its fields, answers with what was saved and invalidates the Claude cache', async () => {
    const invalidate = vi.fn()
    setup({ claude: { info: async () => info, invalidate } })
    await store.writeSettings({ ...defaultSettings, teamHandles: ['@team'] })
    await expect(call(IPC.settingsPatch, { repos: 'x' })).rejects.toThrow(/^Invalid input/)
    const saved = await call(IPC.settingsPatch, { claudeBinary: '/x/claude' })
    expect(saved).toEqual({ ...defaultSettings, teamHandles: ['@team'], claudeBinary: '/x/claude' })
    expect(await store.readSettings()).toEqual(saved)
    expect(invalidate).toHaveBeenCalledOnce()
  })

  it('keeps the stored watcher switch: no save can carry it (M7)', async () => {
    setup()
    await store.writeSettings({ ...defaultSettings, watcherEnabled: false })
    await call(IPC.settingsPatch, { teamHandles: ['@a'] })
    expect(await store.readSettings()).toMatchObject({ watcherEnabled: false, teamHandles: ['@a'] })
  })
})

describe("a ticket's port", () => {
  it('is looked at and opened by the id of the ticket alone', async () => {
    const [isPortOpen, openPort] = [vi.fn(async (port: number) => port === 41020), vi.fn(async () => undefined)]
    setup({ isPortOpen, openPort })
    await store.upsert(ticket({ id: 'p1', port: 41020 }))
    await store.upsert(ticket({ id: 'p2' }))
    expect([await call(IPC.ticketsPortOpen, 'p1'), await call(IPC.ticketsPortOpen, 'p2')]).toEqual([true, false])
    expect(isPortOpen.mock.calls).toEqual([[41020]])
    await call(IPC.ticketsOpenPort, 'p1')
    expect(openPort.mock.calls).toEqual([['p1']])
    await expect(call(IPC.ticketsOpenPort, 'http://localhost:41020')).rejects.toThrow(/^Invalid input/)
  })
})

describe('system:openLink (M10)', () => {
  it('passes a string to the opener and refuses anything else before it gets there', async () => {
    const openLink = vi.fn(async () => undefined)
    setup({ openLink })
    await call(IPC.systemOpenLink, 'https://team.atlassian.net/browse/SHOP-1')
    expect(openLink).toHaveBeenCalledWith('https://team.atlassian.net/browse/SHOP-1')
    await expect(call(IPC.systemOpenLink, 42)).rejects.toThrow(/^Invalid input/)
    await expect(call(IPC.systemOpenLink, `https://x.slack.com/${'a'.repeat(5000)}`)).rejects.toThrow(/^Invalid input/)
    expect(openLink).toHaveBeenCalledTimes(1)
  })
})

describe('system:openLink: the links in saved Slack messages', () => {
  const opened: string[] = []
  const LINK = 'https://docs.test/runbook?step=2&all=1'
  const slack = (messages?: SlackMessage[]): Ticket['slack'] => ({ channel: '#payments', author: 'Jane Doe', permalink: 'https://x.slack.com/archives/C0123ABCD/p1700000000000100', threadTs: '1700000000.000100', ...(messages && { messages }) })
  const message = (text: string): SlackMessage => ({ ts: '1700000000.000100', author: 'Jane Doe', text })
  const open = (url: string): Promise<unknown> => call(IPC.systemOpenLink, url)

  beforeEach(async () => {
    opened.length = 0
    setup({ openLink: createOpenLink(async (url) => void opened.push(url), () => store.list()) })
    await store.upsert(ticket({ id: 's1', source: 'slack', slack: slack([message('see <https://docs.test/runbook?step=2&amp;all=1|the runbook> and `<https://code.test/x>`')]) }))
  })

  it('opens an address that stands in one, and asks the store each time', async () => {
    await open(LINK)
    expect(opened).toEqual([LINK])
    await expect(open('https://new.test/x')).rejects.toThrow(/in a saved message/)
    await store.upsert(ticket({ id: 's2', source: 'slack', done: true, slack: slack([message('<https://new.test/x>')]) }))
    await open('https://new.test/x')
    expect(opened).toEqual([LINK, 'https://new.test/x'])
  })

  it.each([
    ['one character more', `${LINK}1`],
    ['its beginning', 'https://docs.test/runbook'],
    ['the same with data at the end', `${LINK}&x=secret`],
    ['a fragment', `${LINK}#secret`],
    ['other capitals', LINK.replace('runbook', 'Runbook')],
    ['the host in capitals, though it is the same place', LINK.replace('docs.test', 'DOCS.test')],
    ['a user name and a password', LINK.replace('docs.test', 'sam:pw@docs.test')],
    ['another scheme', LINK.replace('https', 'http')],
    ['one that is only code', 'https://code.test/x'],
    ['the words of the link', 'the runbook'],
    ['a scheme that runs', 'javascript:alert(1)'],
    ['a file', 'file:///etc/passwd']
  ])('refuses %s', async (_name, url) => {
    await expect(open(url)).rejects.toThrow(/in a saved message/)
    expect(opened).toEqual([])
  })

  it.each<[string, string, Partial<Ticket>]>([
    ['with a user name', 'https://sam@evil.test/', { source: 'slack', slack: slack([message('<https://sam@evil.test/>')]) }],
    ['that is not https', 'http://evil.test/', { source: 'slack', slack: slack([message('<http://evil.test/>')]) }],
    ['of a Jira ticket, whose text shows no links', 'https://evil.test/', { source: 'jira', description: '<https://evil.test/>' }],
    ['of a manual ticket', 'https://evil.test/', { source: 'manual', title: '<https://evil.test/>', description: '<https://evil.test/>' }]
  ])('refuses an address %s, though it is saved', async (_name, url, over) => {
    await store.upsert(ticket({ id: 'other', ...over }))
    await expect(open(url)).rejects.toThrow(/in a saved message/)
    expect(opened).toEqual([])
  })

  it('opens what stands in a message that is saved only as the text of its ticket', async () => {
    await store.upsert(ticket({ id: 'old', source: 'slack', description: '> see <https://old.test/y>', slack: slack() }))
    await open('https://old.test/y')
    expect(opened).toEqual(['https://old.test/y'])
  })

  it('opens one that is typed by itself, and only as it stands there', async () => {
    await store.upsert(ticket({ id: 'bare', source: 'slack', slack: slack([message('see https://bare.test/x?a=1&amp;b=2. Not https://sam@evil.test/ nor `https://code.test/y`')]) }))
    await open('https://bare.test/x?a=1&b=2')
    for (const url of ['https://bare.test/x?a=1&b=2.', 'https://bare.test/x?a=1', 'https://bare.test/x', 'https://sam@evil.test/', 'https://evil.test/', 'https://code.test/y']) await expect(open(url), url).rejects.toThrow(/in a saved message/)
    expect(opened).toEqual(['https://bare.test/x?a=1&b=2'])
  })

  it('opens those of a thread that is attached to a Jira ticket, and none that only a hidden ticket has', async () => {
    const thread = (text: string) => ({ ...slack([message(text)])!, channelId: 'C0123ABCD' })
    await store.upsert(ticket({ id: 'ABC-1', key: 'ABC-1', title: '<https://title.test/x>', description: '<https://jira.test/x>', linked: [thread("see <https://a.test/x|this>, ['https://b.test/x','https://c.test/x']")] }))
    await store.upsert(ticket({ id: 'gone', source: 'slack', mergedInto: 'ABC-1', slack: thread('see <https://hidden.test/x>') }))
    expect((await store.list()).map((t) => t.id)).not.toContain('gone')
    const good = ['https://a.test/x', 'https://b.test/x', 'https://c.test/x']
    for (const url of good) await open(url)
    for (const url of ['https://hidden.test/x', 'https://jira.test/x', 'https://title.test/x']) await expect(open(url), url).rejects.toThrow(/in a saved message/)
    expect(opened).toEqual(good)
  })

  it('opens where the person ended it, and not what stands after it', async () => {
    await store.upsert(ticket({ id: 'ends', source: 'slack', slack: slack([message('[https://docs.test/x](https://docs.test/x) https://a.test\u2014see https://b.testhttps://c.test/y')]) }))
    await open('https://docs.test/x')
    await open('https://a.test/')
    for (const url of [new URL('https://docs.test/x](https://docs.test/x)').href, new URL('https://a.test\u2014see').href, 'https://b.testhttps//c.test/y', 'https://c.test/y']) await expect(open(url), url).rejects.toThrow(/in a saved message/)
    expect(opened).toEqual(['https://docs.test/x', 'https://a.test/'])
  })

  it('refuses the beginning of an address that a cut message ends in', async () => {
    const cut = `${'word '.repeat(395)}https://a.test/a-long-address/that-goes-on`.slice(0, 2000)
    await store.upsert(ticket({ id: 'cut', source: 'slack', slack: slack([message(cut)]) }))
    await expect(open(cut.slice(cut.indexOf('https')))).rejects.toThrow(/in a saved message/)
  })

  it('needs no saved message for Jira and Slack', async () => {
    await open('https://team.atlassian.net/browse/SHOP-1')
    await open('https://x.slack.com/archives/C1/p1700000000000100')
    expect(opened).toHaveLength(2)
  })
})

describe('system:networkList (spec §5.10)', () => {
  it('has GitHub alone by default, for a pull request, and names the Jira host once a token is saved; it never carries the token', async () => {
    let status: JiraStatus = { configured: false }
    const jira = { status: async () => status, onStatus: () => () => undefined } as unknown as IpcDeps['jira']
    setup({ jira })
    expect(await call(IPC.systemNetworkList)).toEqual([{ host: 'github.com', why: WHY_GITHUB }])
    status = { configured: true, site: 'https://acme.atlassian.net', email: 'me@acme.test' }
    const list = await call(IPC.systemNetworkList)
    expect(list).toEqual([{ host: 'acme.atlassian.net', why: 'Direct Jira sync with your API token: reads your tickets and their descriptions. To ask when each was assigned to you, it sends their keys to this site, your own Jira. It changes the status of an issue there only when you pick one, and creates an issue only when you press "Create in Jira". When you search all of Jira, it sends the words of that search. When you ask for all tasks under an epic, it sends the key of that epic.' }, { host: 'github.com', why: WHY_GITHUB }])
    expect(JSON.stringify(list)).not.toContain('me@acme.test')
    await expect(call(IPC.systemNetworkList, 'extra')).rejects.toThrow(/^Invalid input/)
  })

  it('looks for Codex each time it is asked, so one that was installed meanwhile is named', async () => {
    let isFound = false
    setup({ hasCodex: async () => isFound })
    expect(await call(IPC.systemNetworkList)).toEqual([{ host: 'github.com', why: WHY_GITHUB }])
    isFound = true
    expect(await call(IPC.systemNetworkList)).toEqual([{ host: 'github.com', why: WHY_GITHUB }, { host: 'Codex', why: 'Codex asks its own service for your limits, every ten minutes while the app is in front, and when you open the card.' }])
  })

  it('with no Jira service at all, it is the same', async () => {
    setup()
    expect(await call(IPC.systemNetworkList)).toEqual([{ host: 'github.com', why: WHY_GITHUB }])
  })
})

describe('system:testRun (spec §5.12)', () => {
  it('tells the window whether this is a smoke, end-to-end or screenshot run; not one unless main says so', async () => {
    setup()
    expect(await call(IPC.systemTestRun)).toBe(false)
    await expect(call(IPC.systemTestRun, 'extra')).rejects.toThrow(/^Invalid input/)
    setup({ testRun: true })
    expect(await call(IPC.systemTestRun)).toBe(true)
  })
})

describe('system:keepingAwake', () => {
  it('tells the window whether the Mac is held awake now; it is not where nothing holds it', async () => {
    setup()
    expect(await call(IPC.systemKeepingAwake)).toBe(false)
    let active = true
    setup({ keepingAwake: () => active })
    expect(await call(IPC.systemKeepingAwake)).toBe(true)
    active = false
    expect(await call(IPC.systemKeepingAwake)).toBe(false)
  })
})

describe('themes (spec §5.6, §5.7)', () => {
  const theme = (id: string): Record<string, unknown> => ({
    format: 1,
    id,
    name: 'Ocean',
    type: 'dark',
    colors: {
      background: '#101010',
      backdrop: '#000000',
      surface: '#181818',
      surfaceAlt: '#202020',
      border: '#333333',
      text: '#eeeeee',
      textMuted: '#aaaaaa',
      accent: '#ff8800',
      accentText: '#000000',
      danger: '#ff5555',
      warning: '#ffcc00',
      success: '#33cc66',
      info: '#aa88ff'
    }
  })

  it('list: built-ins without a theme store; with one, the user files too', async () => {
    setup()
    const builtinsOnly = (await call(IPC.themesList)) as Array<{ origin: string }>
    expect(builtinsOnly.length).toBeGreaterThan(0)
    expect(builtinsOnly.every((t) => t.origin === 'builtin')).toBe(true)

    const dir = join(root, 'themes')
    await mkdir(dir)
    await writeFile(join(dir, 'ocean.json'), JSON.stringify(theme('ocean')))
    handlers.clear()
    setup({ themes: createThemeStore(dir) })
    const list = (await call(IPC.themesList)) as Array<{ id: string; origin: string }>
    expect(list.filter((t) => t.origin === 'user').map((t) => t.id)).toEqual(['ocean'])
  })

  it('import: the file comes from the main-process dialog only; a cancel imports nothing', async () => {
    const dir = join(root, 'themes')
    const source = join(root, 'picked.json')
    await writeFile(source, JSON.stringify(theme('ocean')))
    let picked: string | null = null
    const pickThemeFile = vi.fn(async () => picked)
    setup({ themes: createThemeStore(dir), pickThemeFile })

    expect(await call(IPC.themesImport)).toEqual({ ok: false, reason: 'No file chosen.', cancelled: true })
    picked = source
    expect(await call(IPC.themesImport)).toEqual({ ok: true, id: 'ocean' })
    expect(pickThemeFile).toHaveBeenCalledTimes(2)
    // The renderer never names a path.
    await expect(call(IPC.themesImport, '/etc/passwd')).rejects.toThrow(/^Invalid input/)
    expect(pickThemeFile).toHaveBeenCalledTimes(2)
  })

  it('import says so plainly where there is no theme store', async () => {
    setup()
    expect(await call(IPC.themesImport)).toEqual({ ok: false, reason: 'Importing themes is not available here.' })
  })

  it('openFolder opens only the themes folder, creating it first', async () => {
    const dir = join(root, 'themes')
    const openFolder = vi.fn(async () => undefined)
    setup({ themes: createThemeStore(dir), openFolder })
    await call(IPC.themesOpenFolder)
    expect(openFolder).toHaveBeenCalledWith(dir)
    await expect(call(IPC.themesOpenFolder, '/Applications/Calculator.app')).rejects.toThrow(/^Invalid input/)
    expect(openFolder).toHaveBeenCalledTimes(1)
  })
})

describe('system:claudeInfo', () => {
  it('only drops the cache when asked to re-check', async () => {
    const invalidate = vi.fn()
    setup({ claude: { info: async () => info, invalidate } })
    expect(await call(IPC.systemClaudeInfo)).toEqual(okInfo)
    expect(await call(IPC.systemClaudeInfo, false)).toEqual(okInfo)
    expect(invalidate).not.toHaveBeenCalled()
    await call(IPC.systemClaudeInfo, true)
    expect(invalidate).toHaveBeenCalledOnce()
  })

  it('settings:notices passes on what the store dropped from settings.json', async () => {
    setup()
    await writeFile(join(root, 'settings.json'), JSON.stringify({ watcherTools: ['--x'] }))
    await call(IPC.settingsRead)
    expect(await call(IPC.settingsNotices)).toEqual(['Removed 1 invalid watcher tool name from settings.json: "--x". The default tools are used.'])
  })
})

describe('worktrees', () => {
  let repo: string

  beforeEach(async () => {
    repo = await realpath(await mkdtemp(join(tmpdir(), 'td-ipc-repo-')))
    await git(repo, ['init', '-b', 'main'])
    await writeFile(join(repo, 'a.txt'), 'a')
    await git(repo, ['add', '.'])
    await git(repo, [...ID, 'commit', '-m', 'init'])
  })
  afterEach(async () => rm(repo, { recursive: true, force: true, maxRetries: 5 }))

  it('lists worktrees with health and the owning ticket (realpath compare), and adopts', async () => {
    const wt = join(repo, '.claude', 'worktrees', 'SHOP-2')
    await git(repo, ['worktree', 'add', '-b', 'shop-2', wt])
    const link = join(root, 'link')
    await symlink(wt, link)
    await store.upsert(ticket({ id: 'owner', worktreePath: link }))
    await store.upsert(ticket({ id: 'adopter', key: 'SHOP-3', repoPath: repo }))
    setup()

    const list = (await call(IPC.worktreesList, repo)) as Array<{ path: string; ticketId?: string; health: { dirty: boolean; changes?: number } }>
    expect(list.length).toBe(2)
    const entry = list.find((w) => w.path.endsWith('SHOP-2'))
    expect(entry?.ticketId).toBe('owner')
    expect(entry?.health.dirty).toBe(false)
    expect(entry?.health.changes).toBe(0)
    expect(list.find((w) => w.path === repo)?.ticketId).toBeUndefined()

    await expect(call(IPC.worktreesAdopt, 'adopter', repo, wt)).rejects.toThrow(/already belongs to SHOP-1/)
    await expect(call(IPC.worktreesAdopt, 'adopter', repo, join(root, 'nowhere'))).rejects.toThrow(/isn't a worktree/)

    await store.upsert(ticket({ id: 'owner', worktreePath: undefined }))
    const adopted = (await call(IPC.worktreesAdopt, 'adopter', repo, wt)) as Ticket
    expect(adopted).toMatchObject({ worktreePath: wt, branch: 'shop-2', startMode: 'existing-branch' })
    expect((await store.get('adopter'))?.worktreePath).toBe(wt)
    expect(sentOn(IPC.ticketsOnChanged).length).toBe(1)
  })

  it('says which folders are of done tickets, and measures only those', async () => {
    const at = (key: string): string => join(repo, '.claude', 'worktrees', key)
    for (const [key, over] of [['SHOP-2', { done: true }], ['SHOP-3', {}], ['SHOP-4', { done: true, startMode: 'taken-over', takenOver: { folder: at('SHOP-4'), place: 'worktree', at: 1 } }]] as Array<[string, Partial<Ticket>]>) {
      await git(repo, ['worktree', 'add', '-b', key.toLowerCase(), at(key)])
      await store.upsert(ticket({ id: key.toLowerCase(), key, repoPath: repo, branch: key.toLowerCase(), startMode: 'new-branch', worktreePath: at(key), ...over }))
    }
    const roomOf = vi.fn(async () => 5000)
    setup({ roomOf })
    const list = (await call(IPC.worktreesList, repo)) as Array<{ ticketId?: string; ofDone?: true }>
    expect(list.filter((w) => w.ofDone).map((w) => w.ticketId)).toEqual(['shop-2'])
    expect([await call(IPC.worktreesRoomOf, 'shop-2'), await call(IPC.worktreesRoomOf, 'shop-3'), await call(IPC.worktreesRoomOf, 'shop-4')]).toEqual([5000, null, null])
    expect(roomOf.mock.calls).toEqual([[at('SHOP-2')]])
  })

  it("says which one is its ticket's own folder, where a start puts it, also when the repo or .claude/worktrees is a link", async () => {
    await mkdir(join(root, 'disk'))
    await mkdir(join(repo, '.claude'))
    await symlink(join(root, 'disk'), join(repo, '.claude', 'worktrees'))
    const elsewhere = join(root, 'other', '.claude', 'worktrees', 'SLACK-2')
    await git(repo, ['worktree', 'add', '-b', 'one', join(repo, '.claude', 'worktrees', 'SLACK-1')])
    await git(repo, ['worktree', 'add', '-b', 'two', elsewhere])
    await git(repo, ['worktree', 'add', '-b', 'free', join(root, 'disk', 'free')])
    await store.upsert(ticket({ id: 'slack-1', key: 'SLACK-1', worktreePath: join(repo, '.claude', 'worktrees', 'SLACK-1') }))
    await store.upsert(ticket({ id: 'slack-2', key: 'SLACK-2', worktreePath: elsewhere }))
    const link = join(root, 'repo-link')
    await symlink(repo, link)
    const s = await store.readSettings()
    await store.writeSettings({ ...s, repos: [repo, link].map((path) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}' })) })
    setup()
    for (const its of [repo, link]) {
      const list = (await call(IPC.worktreesList, its)) as Array<{ branch: string; ticketId?: string; ownFolder?: boolean }>
      expect(list.map((w) => [w.branch, w.ticketId, w.ownFolder]).sort()).toEqual([
        ['free', undefined, undefined],
        ['main', undefined, undefined],
        ['one', 'slack-1', true],
        ['two', 'slack-2', undefined]
      ])
    }
  })

  it('adopting a ticket with no repo sets repoPath (so resume and graph work), and normalises a trailing slash', async () => {
    const wt = join(repo, '.claude', 'worktrees', 'SHOP-8')
    await git(repo, ['worktree', 'add', '-b', 'shop-8', wt])
    await store.upsert(ticket({ id: 'norepo', key: 'SHOP-8' }))
    setup()
    await store.writeSettings({ ...defaultSettings, repos: [{ path: repo, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
    const adopted = (await call(IPC.worktreesAdopt, 'norepo', `${repo}/`, wt)) as Ticket
    expect(adopted).toMatchObject({ repoPath: repo, worktreePath: wt, branch: 'shop-8' })
    expect((await store.get('norepo'))?.repoPath).toBe(repo)
  })

  it('rejects adopting a ticket that belongs to another repository', async () => {
    const wt = join(repo, '.claude', 'worktrees', 'SHOP-9')
    await git(repo, ['worktree', 'add', '-b', 'shop-9', wt])
    await store.upsert(ticket({ id: 'other', key: 'SHOP-9', repoPath: root }))
    setup()
    await store.writeSettings({ ...defaultSettings, repos: [{ path: repo, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
    await expect(call(IPC.worktreesAdopt, 'other', repo, wt)).rejects.toThrow('This ticket belongs to another repository')
    expect((await store.get('other'))?.worktreePath).toBeUndefined()
  })

  it('one folder is one repo, however it was picked: the row that was there first stays', async () => {
    const link = join(root, 'repolink')
    await symlink(repo, link)
    setup({ pickRepo: async () => link })
    // The window gets the real path, so it sees for itself that it has this one.
    expect(await call(IPC.settingsPickRepo)).toBe(repo)
    const row = (path: string, setupCommand?: string) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}', ...(setupCommand && { setupCommand }) })
    const saved = (await call(IPC.settingsPatch, { repos: [row(repo, 'npm ci'), row(root), row(link), row(`${link}/`)] })) as Settings
    expect(saved.repos).toEqual([row(repo, 'npm ci'), row(await realpath(root))])
    expect((await store.readSettings()).repos).toEqual(saved.repos)
  })

  describe('a repo whose folder was moved, with a link in its old place', () => {
    const row = (path: string, over: object = {}) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}', ...over })
    const saved = async (): Promise<object[]> => (await store.readSettings()).repos
    const send = (...repos: object[]): Promise<unknown> => call(IPC.settingsPatch, { repos })

    it('keeps the path it has, whatever is saved of it, and only one that is new gets its real one', async () => {
      const [link, other] = [join(root, 'repolink'), join(root, 'rootlink')]
      await symlink(repo, link)
      await symlink(root, other)
      setup()
      await store.writeSettings({ ...defaultSettings, repos: [row(link, { setupCommand: 'npm ci' })] as Settings['repos'] })
      await send(row(link, { setupCommand: 'npm ci', jiraProjectKeys: ['SHOP'] }), row(other))
      expect(await saved()).toEqual([row(link, { setupCommand: 'npm ci', jiraProjectKeys: ['SHOP'] }), row(await realpath(root))])
      // The same folder, picked again: the one that is there stays, also when the new one is named first.
      await send(row(repo), row(link, { setupCommand: 'npm ci' }))
      expect(await saved()).toEqual([row(link, { setupCommand: 'npm ci' })])
    })

    it('is found again when somebody picks its folder: the pick gives the path that it is saved under', async () => {
      const link = join(root, 'repolink')
      await symlink(repo, link)
      setup({ pickRepo: async () => repo })
      await store.writeSettings({ ...defaultSettings, repos: [row(link), row(root)] as Settings['repos'] })
      expect(await call(IPC.settingsPickRepo)).toBe(link)
    })

    it('comes back by an Undo as it was: with its path, and with what a newer version had saved in it', async () => {
      const link = join(root, 'repolink')
      await symlink(repo, link)
      setup()
      const newer = row(link, { setupCommand: 'npm ci', baseBranch: 'develop' })
      await store.writeSettings({ ...defaultSettings, repos: [newer] as Settings['repos'] })
      await send()
      expect(await saved()).toEqual([])
      await send(row(link, { setupCommand: 'npm ci' }))
      expect(await saved()).toEqual([newer])
    })
  })

  it('stores repo paths as realpaths on create, start and settings patch', async () => {
    const link = join(root, 'repolink')
    await symlink(repo, link)
    setup()
    await call(IPC.settingsPatch, { repos: [{ path: `${link}/`, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
    expect((await store.readSettings()).repos[0]?.path).toBe(repo)
    const created = (await call(IPC.ticketsCreate, { title: 'x', repoPath: link })) as Ticket
    expect(created.repoPath).toBe(repo)
    await call(IPC.ticketsStart, created.id, { mode: 'new-branch', repoPath: `${link}/` })
    expect(sessions.startCalls.at(-1)).toEqual([created.id, { mode: 'new-branch', repoPath: repo }])
  })

  it('rejects a repo that is not allow-listed for list, remove and adopt', async () => {
    setup()
    await expect(call(IPC.worktreesList, repo)).rejects.toThrow('Repository not allowed')
    await expect(call(IPC.worktreesRemove, repo, join(repo, '.claude', 'worktrees', 'x'))).rejects.toThrow('Repository not allowed')
  })

  it('removes a real linked worktree under .claude/worktrees, and refuses one outside that folder unless a ticket owns it', async () => {
    await store.upsert(ticket({ id: 't-repo', key: 'SHOP-9', repoPath: repo }))
    const inside = join(repo, '.claude', 'worktrees', 'SHOP-5')
    const elsewhere = join(root, 'elsewhere-wt')
    await git(repo, ['worktree', 'add', '-b', 'shop-5', inside])
    await git(repo, ['worktree', 'add', '-b', 'shop-6', elsewhere])
    setup()
    expect(await call(IPC.worktreesRemove, repo, elsewhere)).toMatchObject({ ok: false })
    expect(await call(IPC.worktreesRemove, repo, inside)).toEqual({ ok: true })
    expect(((await call(IPC.worktreesList, repo)) as unknown[]).length).toBe(2)
    await store.upsert(ticket({ id: 'own', key: 'SHOP-7', worktreePath: elsewhere }))
    expect(await call(IPC.worktreesRemove, repo, elsewhere)).toEqual({ ok: true })
  })

  it("refuses to remove a worktree while its ticket's Claude Code runs in it (I7)", async () => {
    const inside = join(repo, '.claude', 'worktrees', 'SHOP-1')
    await git(repo, ['worktree', 'add', '-b', 'shop-1', inside])
    // The fake session manager reports tk1 as running.
    await store.upsert(ticket({ repoPath: repo, worktreePath: inside, branch: 'shop-1', startMode: 'new-branch', sessionId: '33333333-3333-4333-8333-333333333333' }))
    setup()
    const r = (await call(IPC.worktreesRemove, repo, inside)) as { ok: boolean; reason?: string }
    expect(r).toEqual({ ok: false, reason: 'Claude Code is running in it for SHOP-1; stop that session first' })
    expect(((await call(IPC.worktreesList, repo)) as unknown[]).length).toBe(2)
    expect(await store.get('tk1')).toMatchObject({ worktreePath: inside, sessionId: '33333333-3333-4333-8333-333333333333' })
  })

  /** `onExit`: takes what ends the process. */
  const realSessions = (onExit: (end: (e: { exitCode: number }) => void) => void = () => undefined): SessionManager =>
    createSessionManager({
      store,
      pty: () => ({ pid: 1, onData: () => undefined, onExit, write: () => undefined, resize: () => undefined, kill: () => undefined }),
      claudeBinary: async () => '/bin/claude',
      caps: async () => caps,
      server: { port: 1, registerSession: () => undefined, revokeSession: () => undefined },
      pluginDir: join(root, 'plugin'),
      promptsDir: join(root, 'prompts'),
      now: () => 1000
    })

  it('a start touches no tag for To do, and of a done ticket it brings none back', async () => {
    const todo = { at: 5 }
    await store.upsert(ticket({ repoPath: repo, todo }))
    await store.upsert(ticket({ id: 'over', key: 'SHOP-2', repoPath: repo, done: true, ticked: todo }))
    const real = realSessions()
    setup({ sessions: real })
    await call(IPC.ticketsStart, 'tk1', { mode: 'new-branch' })
    expect(await store.get('tk1')).toMatchObject({ sessionId: expect.any(String) as string, todo })
    await call(IPC.ticketsStart, 'over', { mode: 'new-branch' })
    const over = await store.get('over')
    expect([over?.done, over?.todo]).toEqual([false, undefined])
    real.stopAll()
  })

  it.each([
    ['stays open, as it is in To do now', true],
    ['is done again', false]
  ])('a done ticket whose start comes to nothing %s', async (_name, isTagged) => {
    await store.upsert(ticket({ repoPath: repo, done: true }))
    let end: (e: { exitCode: number }) => void = () => undefined
    setup({ sessions: realSessions((cb) => void (end = cb)) })
    await call(IPC.ticketsStart, 'tk1', { mode: 'new-branch' })
    if (isTagged) await call(IPC.ticketsSetTodo, 'tk1', true)
    end({ exitCode: 1 })
    await vi.waitFor(async () => expect(sentOn(IPC.ticketsOnStartFailed)).toHaveLength(1))
    await vi.waitFor(async () => expect(await store.get('tk1')).toMatchObject({ updatedAt: 1 }))
    const after = await store.get('tk1')
    expect([after?.done, after?.todo]).toEqual(isTagged ? [false, { at: 1000 }] : [true, undefined])
  })

  it('refuses to remove any folder a live session works in, also when its ticket file cannot be read', async () => {
    await store.upsert(ticket({ repoPath: repo }))
    // The one that keeps the repo allowed once tk1 is left out of the list.
    await store.upsert(ticket({ id: 'other', key: 'SHOP-2', repoPath: repo }))
    const real = realSessions()
    setup({ sessions: real })
    const { worktreePath } = (await call(IPC.ticketsStart, 'tk1', { mode: 'new-branch' })) as Ticket
    await writeFile(join(root, 'tickets', 'tk1', 'ticket.json'), '{ torn')
    expect((await store.list()).map((t) => t.id)).toEqual(['other'])

    expect(await call(IPC.worktreesRemove, repo, worktreePath)).toEqual({ ok: false, reason: 'Claude Code is running in it for SHOP-1; stop that session first' })
    expect(((await call(IPC.worktreesList, repo)) as unknown[]).length).toBe(2)
    real.stopAll()
  })

  it('refuses to remove a folder that holds the one a live session works in', async () => {
    const outer = join(repo, '.claude', 'worktrees', 'SHOP-5')
    await git(repo, ['worktree', 'add', '-b', 'shop-5', outer])
    await store.upsert(ticket({ repoPath: repo }))
    setup({ sessions: { ...sessions, folders: () => [{ ticketId: 'x', key: 'SHOP-7', path: join(outer, 'packages', 'app') }] } })
    expect(await call(IPC.worktreesRemove, repo, outer)).toMatchObject({ ok: false, reason: 'Claude Code is running in it for SHOP-7; stop that session first' })
  })

  it('after removing a worktree its ticket keeps folder, branch, mode and session, with the commit it was at, for Resume', async () => {
    const inside = join(repo, '.claude', 'worktrees', 'SHOP-4')
    await git(repo, ['worktree', 'add', '-b', 'shop-4', inside])
    await store.upsert(ticket({ id: 'stopped', key: 'SHOP-4', repoPath: repo, worktreePath: inside, branch: 'shop-4', startMode: 'new-branch', sessionId: '44444444-4444-4444-8444-444444444444', todo: { at: 5 } }))
    setup()
    expect(await call(IPC.worktreesRemove, repo, inside)).toEqual({ ok: true })
    const after = await store.get('stopped')
    expect(after).toMatchObject({ repoPath: repo, key: 'SHOP-4', done: false, updatedAt: 1000, todo: { at: 5 } })
    expect(after).toMatchObject({ worktreePath: inside, branch: 'shop-4', startMode: 'new-branch', sessionId: '44444444-4444-4444-8444-444444444444' })
    expect(after?.lastSeen).toEqual({ commit: (await git(repo, ['rev-parse', 'shop-4'])).trim(), branch: 'shop-4' })
    expect(sentOn(IPC.ticketsOnChanged).map(([t]) => (t as Ticket).id)).toContain('stopped')
  })

  it('a ticket whose worktree was removed is marked done when Jira says so, unless a session runs; reopened, it can still be resumed', async () => {
    const inside = join(repo, '.claude', 'worktrees', 'SHOP-4')
    await git(repo, ['worktree', 'add', '-b', 'shop-4', inside])
    const url = 'https://x.atlassian.net/browse/SHOP-4'
    const own = { repoPath: repo, worktreePath: inside, branch: 'shop-4', startMode: 'new-branch' as const, sessionId: '44444444-4444-4444-8444-444444444444' }
    await store.upsert(ticket({ id: 'stopped', key: 'SHOP-4', source: 'jira', url, ...own }))
    setup()
    const sync = async (isRunning = false): Promise<Ticket | undefined> => {
      await applyJiraToStore(store, { tickets: [{ key: 'SHOP-4', title: 'Fix it', status: 'Done', statusCategory: 'done', url, updated: 'n' }] }, { now: () => 2000, isRunning: () => isRunning })
      return store.get('stopped')
    }
    // While its folder is there it is a started ticket, which no sync marks done.
    expect(await sync()).toMatchObject({ done: false, sourceStatus: 'Done in Jira' })
    expect(await call(IPC.worktreesRemove, repo, inside)).toEqual({ ok: true })
    expect(await sync(true)).toMatchObject({ done: false })
    expect(await sync()).toMatchObject({ done: true, ...own })
    await call(IPC.ticketsReopen, 'stopped')
    expect(await sync()).toMatchObject({ done: false, ...own, lastSeen: { branch: 'shop-4' } })
    // As a Resume looks at it.
    const { shown } = await lookAtFolder((await store.get('stopped')) as Ticket & { worktreePath: string }, { tickets: await store.list(), now: 3000 })
    expect(shown).toMatchObject({ is: 'gone', way: 'branch', branch: 'shop-4' })
  })

  it('a ticket that adopts a folder after its own was removed counts as before', async () => {
    await git(repo, ['worktree', 'add', '-b', 'shop-4', join(repo, '.claude', 'worktrees', 'SHOP-4')])
    await store.upsert(ticket({ id: 'stopped', key: 'SHOP-4', repoPath: repo, worktreePath: join(repo, '.claude', 'worktrees', 'SHOP-4'), branch: 'shop-4' }))
    await git(repo, ['worktree', 'add', '-b', 'spike', join(repo, '.claude', 'worktrees', 'spike')])
    setup()
    await call(IPC.worktreesRemove, repo, join(repo, '.claude', 'worktrees', 'SHOP-4'))
    expect(await store.get('stopped')).toMatchObject({ folderRemoved: true })
    await call(IPC.worktreesAdopt, 'stopped', repo, join(repo, '.claude', 'worktrees', 'spike'))
    expect(await store.get('stopped')).not.toHaveProperty('folderRemoved')
  })

  it('adopting, marking done and removing a worktree keep the fields another version of the app saved', async () => {
    const wt = join(repo, '.claude', 'worktrees', 'SHOP-4')
    await git(repo, ['worktree', 'add', '-b', 'shop-4', wt])
    const newer = { snoozedUntil: 99, slack: { channel: 'ops', author: 'maya', permalink: '', threadTs: '1', team: 'T1' } }
    await store.upsert({ ...ticket({ id: 'kept', key: 'SHOP-4', repoPath: repo }), ...newer })
    setup()
    expect(await call(IPC.worktreesAdopt, 'kept', repo, wt)).toMatchObject({ worktreePath: wt, ...newer })
    expect(await call(IPC.ticketsMarkDone, 'kept')).toMatchObject({ done: true, ...newer })
    expect(await call(IPC.worktreesRemove, repo, wt)).toEqual({ ok: true })
    const after = await store.get('kept')
    expect(after).toMatchObject({ repoPath: repo, worktreePath: wt, ...newer })
  })

  it('a worktree removed outside the app can be tidied up from the Worktrees view, and its ticket keeps its session', async () => {
    const wt = join(repo, '.claude', 'worktrees', 'SHOP-4')
    await git(repo, ['worktree', 'add', '-b', 'shop-4', wt])
    await store.upsert(ticket({ id: 'stopped', key: 'SHOP-4', repoPath: repo, worktreePath: wt, branch: 'shop-4', startMode: 'new-branch', sessionId: '44444444-4444-4444-8444-444444444444' }))
    setup()
    await rm(wt, { recursive: true, force: true, maxRetries: 5 })

    const list = (await call(IPC.worktreesList, repo)) as Array<{ path: string; ticketId?: string; health: WorktreeHealth }>
    expect(list.map((w) => [w.path, w.ticketId, w.health.missing])).toEqual([
      [repo, undefined, undefined],
      [wt, 'stopped', true]
    ])
    expect(await call(IPC.worktreesRemove, repo, wt)).toEqual({ ok: true })
    expect(await store.get('stopped')).toMatchObject({ worktreePath: wt, sessionId: '44444444-4444-4444-8444-444444444444', lastSeen: { branch: 'shop-4' } })
    expect(((await call(IPC.worktreesList, repo)) as unknown[]).length).toBe(1)
  })

  it('finds the ticket of a missing worktree when .claude/worktrees is a link to another folder', async () => {
    const real = await realpath(await mkdtemp(join(tmpdir(), 'td-ipc-wts-')))
    await mkdir(join(repo, '.claude'))
    await symlink(real, join(repo, '.claude', 'worktrees'))
    const wt = join(repo, '.claude', 'worktrees', 'SHOP-4')
    await git(repo, ['worktree', 'add', '-b', 'shop-4', wt])
    await store.upsert(ticket({ id: 'stopped', key: 'SHOP-4', repoPath: repo, worktreePath: wt, branch: 'shop-4', sessionId: '44444444-4444-4444-8444-444444444444' }))
    setup()
    await rm(join(real, 'SHOP-4'), { recursive: true, force: true, maxRetries: 5 })

    const listed = ((await call(IPC.worktreesList, repo)) as Array<{ path: string; ticketId?: string }>)[1]
    expect(listed).toMatchObject({ path: join(real, 'SHOP-4'), ticketId: 'stopped' })
    expect(await call(IPC.worktreesRemove, repo, join(real, 'SHOP-4'))).toEqual({ ok: true })
    expect((await store.get('stopped'))?.lastSeen?.branch).toBe('shop-4')
    await rm(real, { recursive: true, force: true, maxRetries: 5 })
  })

  it("adopt finds another ticket's missing worktree when .claude/worktrees is a link to another folder", async () => {
    const real = await realpath(await mkdtemp(join(tmpdir(), 'td-ipc-wts-')))
    await mkdir(join(repo, '.claude'))
    await symlink(real, join(repo, '.claude', 'worktrees'))
    const wt = join(repo, '.claude', 'worktrees', 'SHOP-4')
    await git(repo, ['worktree', 'add', '-b', 'shop-4', wt])
    await store.upsert(ticket({ id: 'owner', key: 'SHOP-4', repoPath: repo, worktreePath: wt, branch: 'shop-4' }))
    await store.upsert(ticket({ id: 'adopter', key: 'SHOP-5', repoPath: repo }))
    setup()
    await rm(join(real, 'SHOP-4'), { recursive: true, force: true, maxRetries: 5 })
    await expect(call(IPC.worktreesAdopt, 'adopter', repo, join(real, 'SHOP-4'))).rejects.toThrow('That worktree already belongs to SHOP-4')
    await rm(real, { recursive: true, force: true, maxRetries: 5 })
  })

  it('a rebase that is half done is in the list, and nothing is removed that the user was not told of', async () => {
    const wt = join(repo, '.claude', 'worktrees', 'SHOP-4')
    await git(repo, ['worktree', 'add', '-b', 'shop-4', wt])
    await store.upsert(ticket({ id: 'stopped', key: 'SHOP-4', repoPath: repo, worktreePath: wt, branch: 'shop-4', sessionId: '44444444-4444-4444-8444-444444444444' }))
    await git(wt, [...ID, 'commit', '--allow-empty', '-m', 'one'])
    await git(wt, [...ID, 'commit', '--allow-empty', '-m', 'two'])
    const tip = (await git(wt, ['rev-parse', 'HEAD'])).trim()
    await git(wt, [...ID, '-c', 'sequence.editor=sed -i "" s/^pick/edit/', 'rebase', '-i', '--keep-empty', 'main']).catch(() => undefined)
    setup()
    const list = (await call(IPC.worktreesList, repo)) as Array<{ health: unknown }>
    expect(list.map((w) => (w.health as { halfDone?: unknown }).halfDone)).toEqual([undefined, { what: 'rebase', branch: 'shop-4' }])
    // The window's list was older.
    expect(await call(IPC.worktreesRemove, repo, wt)).toEqual({ ok: false, reason: 'has a rebase that is half done, which would not come back. Press Refresh, then Remove again' })
    expect(await call(IPC.worktreesRemove, repo, wt, 'rebase')).toEqual({ ok: true })
    expect((await store.get('stopped'))?.lastSeen).toEqual({ commit: tip, branch: 'shop-4' })
  })

  describe("a folder of the user's own, in which he had begun a session", () => {
    const TALK = '55555555-5555-4555-8555-555555555555'
    const takeOver = (id: string, folder: string, over: Partial<Ticket> = {}): Promise<void> =>
      store.upsert(ticket({ id, key: 'TD-9', repoPath: repo, worktreePath: folder, branch: 'spike', startMode: 'taken-over', sessionId: TALK, takenOver: { at: 1, folder, place: 'worktree' }, ...over }))

    it('says so in the list, also when its ticket works elsewhere by now, and cannot be removed or given to a ticket', async () => {
      const its = join(repo, '.claude', 'worktrees', 'brave-fox')
      await git(repo, ['worktree', 'add', '-b', 'spike', its])
      await takeOver('own', its)
      await store.upsert(ticket({ id: 'b', key: 'SHOP-3', repoPath: repo }))
      setup()
      const row = async (): Promise<object | undefined> => ((await call(IPC.worktreesList, repo)) as Array<{ path: string }>).find((w) => w.path === its)
      expect(await row()).toMatchObject({ isUsers: true, ticketId: 'own' })
      expect(await call(IPC.worktreesRemove, repo, its)).toEqual({ ok: false, reason: 'is your own folder, in which you had begun TD-9; the app never removes it' })
      for (const id of ['b', 'own']) await expect(call(IPC.worktreesAdopt, id, repo, its)).rejects.toThrow('That is your own folder, in which you had begun TD-9.')
      await takeOver('own', join(repo, '.claude', 'worktrees', 'TD-9'), { startMode: 'new-branch', takenOver: { at: 1, folder: its, place: 'worktree' } })
      expect(await row()).toMatchObject({ isUsers: true })
      expect(await call(IPC.worktreesRemove, repo, its)).toMatchObject({ ok: false })
      await expect(call(IPC.worktreesAdopt, 'b', repo, its)).rejects.toThrow('your own folder')
    })

    it('that he has moved says so in the list too, and while a ticket cannot be read no folder without one is given away', async () => {
      const [from, to] = ['brave-fox', 'renamed'].map((n) => join(repo, '.claude', 'worktrees', n)) as [string, string]
      await git(repo, ['worktree', 'add', '-b', 'spike', from])
      await git(repo, ['worktree', 'add', '-b', 'free', join(repo, '.claude', 'worktrees', 'free')])
      await takeOver('own', from, { takenOver: { at: 1, folder: from, entry: join(repo, '.git', 'worktrees', 'brave-fox'), place: 'worktree' } })
      await git(repo, ['worktree', 'move', from, to])
      await store.upsert(ticket({ id: 'b', key: 'SHOP-3', repoPath: repo }))
      setup()
      expect(((await call(IPC.worktreesList, repo)) as Array<{ path: string; isUsers?: true }>).filter((r) => r.isUsers).map((r) => r.path)).toEqual([to])
      await expect(call(IPC.worktreesAdopt, 'b', repo, to)).rejects.toThrow('That is your own folder, in which you had begun TD-9.')
      await writeFile(join(root, 'tickets', 'own', 'ticket.json'), '{')
      const why = 'has no ticket that the app can read, and tickets/own/ticket.json cannot be read now.'
      await expect(call(IPC.worktreesAdopt, 'b', repo, join(repo, '.claude', 'worktrees', 'free'))).rejects.toThrow(why)
      expect(await call(IPC.worktreesRemove, repo, to)).toMatchObject({ ok: false, reason: expect.stringContaining(why) as string })
    })

    it('that is the main folder takes nothing from it: it is still the main one', async () => {
      await takeOver('own', repo, { branch: 'main', takenOver: { at: 1, folder: repo, place: 'main' } })
      setup()
      expect(await call(IPC.worktreesList, repo)).toMatchObject([{ isMain: true, isUsers: true, ticketId: 'own' }])
    })

    it('keeps a ticket that works there from getting another folder by hand, which would lose its conversation', async () => {
      const [its, other] = [join(root, 'spike'), join(repo, '.claude', 'worktrees', 'other')]
      await git(repo, ['worktree', 'add', '-b', 'spike', its])
      await git(repo, ['worktree', 'add', '-b', 'other', other])
      await takeOver('own', its)
      setup()
      await rm(its, { recursive: true })
      await expect(call(IPC.worktreesAdopt, 'own', repo, other)).rejects.toThrow('TD-9 works in your own folder')
      expect((await store.get('own'))!.sessionId).toBe(TALK)
    })

    it('without a repo the graph and the changes say so in one sentence, and git is not looked for further up', async () => {
      const notes = join(root, 'notes')
      await mkdir(notes)
      await takeOver('own', notes, { repoPath: undefined, branch: undefined, takenOver: { at: 1, folder: notes, place: 'none' } })
      setup()
      const said = { kind: 'empty', reason: 'no-worktree', why: `${notes} is not a git repository.` }
      expect(await call(IPC.graphChange, 'own')).toEqual(said)
      expect(await call(IPC.graphImpact, 'own', { depth: 1, cap: 10 })).toEqual(said)
      expect(await call(IPC.diffList, 'own')).toEqual(said)
      await rm(notes, { recursive: true })
      expect(await call(IPC.graphChange, 'own')).toEqual({ ...said, why: `${notes} is no longer there.` })
    })
  })

  describe('a folder that was removed', () => {
    const SID = '44444444-4444-4444-8444-444444444444'
    const at = (name: string): string => join(repo, '.claude', 'worktrees', name)

    it('goes only once the side conversation of its ticket is over, and one that is marked done ends it too', async () => {
      await git(repo, ['worktree', 'add', '-b', 'shop-4', at('SHOP-4')])
      await store.upsert(ticket({ id: 'mover', key: 'SHOP-4', repoPath: repo, worktreePath: at('SHOP-4'), branch: 'shop-4', sessionId: SID }))
      const left: Array<[string, boolean]> = []
      const leave = async (id: string): Promise<void> => {
        await new Promise((r) => setTimeout(r, 20))
        left.push([id, await stat(at('SHOP-4')).then(() => true, () => false)])
      }
      const away: NonNullable<IpcDeps['side']>['away'] = async (ids, work) => {
        await Promise.all(ids.map(leave))
        const result = await work()
        // Until then nothing can be asked: from here on the ticket itself says that there is no folder.
        expect(await store.get('mover')).toMatchObject({ folderRemoved: true })
        left.push(['back', false])
        return result
      }
      setup({ side: { leave, away } })
      expect(await call(IPC.worktreesRemove, repo, at('SHOP-4'))).toEqual({ ok: true })
      expect(left).toEqual([['mover', true], ['back', false]])
      await call(IPC.ticketsMarkDone, 'mover')
      await vi.waitFor(() => expect(left).toEqual([['mover', true], ['back', false], ['mover', false]]))
    })

    it('leaves its ticket free to adopt another one, which begins a new conversation there', async () => {
      await git(repo, ['worktree', 'add', '-b', 'shop-4', at('SHOP-4')])
      await git(repo, ['worktree', 'add', '-b', 'spike', at('spike')])
      await store.upsert(ticket({ id: 'mover', key: 'SHOP-4', repoPath: repo, worktreePath: at('SHOP-4'), branch: 'shop-4', startMode: 'new-branch', sessionId: SID }))
      setup()
      // Main sees for itself that the folder is there, whatever the window has in its list.
      await expect(call(IPC.worktreesAdopt, 'mover', repo, at('spike'))).rejects.toThrow('SHOP-4 has a folder already')
      expect(await call(IPC.worktreesRemove, repo, at('SHOP-4'))).toEqual({ ok: true })
      await call(IPC.worktreesAdopt, 'mover', repo, at('spike'))
      const after = await store.get('mover')
      expect(after).toMatchObject({ worktreePath: at('spike'), branch: 'spike', startMode: 'existing-branch' })
      for (const gone of ['sessionId', 'lastSeen']) expect(after).not.toHaveProperty(gone)
    })

    it('that was made again by hand and is adopted again keeps its conversation; not while a session runs', async () => {
      await git(repo, ['worktree', 'add', '-b', 'shop-4', at('SHOP-4')])
      await store.upsert(ticket({ id: 'mover', key: 'SHOP-4', repoPath: repo, worktreePath: at('SHOP-4'), branch: 'shop-4', sessionId: SID }))
      await store.upsert(ticket({ repoPath: repo, worktreePath: at('SHOP-1') }))
      setup()
      await call(IPC.worktreesAdopt, 'mover', repo, at('SHOP-4'))
      expect(await store.get('mover')).toMatchObject({ sessionId: SID })
      await git(repo, ['worktree', 'add', '-b', 'free', at('free')])
      await expect(call(IPC.worktreesAdopt, 'tk1', repo, at('free'))).rejects.toThrow('Claude Code is running for SHOP-1')
    })

    it('and made again for another ticket is that one\'s: in the list, for the note of a removal, and for adopting', async () => {
      await git(repo, ['worktree', 'add', '-b', 'second', at('SHOP-4')])
      const lastSeen = { commit: 'a'.repeat(40), branch: 'first' }
      const both = { key: 'SHOP-4', repoPath: repo, worktreePath: at('SHOP-4'), startMode: 'new-branch' as const, sessionId: SID }
      for (const updatedAt of [1, 9]) {
        await store.upsert(ticket({ id: 'old', branch: 'first', lastSeen, ...both, updatedAt }))
        await store.upsert(ticket({ id: 'now', branch: 'second', ...both, updatedAt: 5 }))
        setup()
        const list = (await call(IPC.worktreesList, repo)) as Array<{ ticketId?: string }>
        expect(list[1]?.ticketId).toBe('now')
      }
      await git(repo, ['worktree', 'add', '-b', 'free', at('free')])
      expect(await call(IPC.worktreesRemove, repo, at('SHOP-4'))).toEqual({ ok: true })
      expect((await store.get('old'))?.lastSeen).toEqual(lastSeen)
      expect((await store.get('now'))?.lastSeen?.branch).toBe('second')
    })
  })

  it('adopt rejects a non-absolute path, and remove refuses the main worktree', async () => {
    await store.upsert(ticket({ id: 'norepo' }))
    await store.upsert(ticket({ id: 'withrepo', key: 'SHOP-8', repoPath: repo }))
    setup()
    await expect(call(IPC.worktreesAdopt, 'withrepo', repo, 'not-absolute')).rejects.toThrow()
    expect(await call(IPC.worktreesRemove, repo, repo)).toMatchObject({ ok: false })
  })
})

describe('claude info', () => {
  const make = (over: { binary?: string | null; version?: string | null }, clock: { t: number }) =>
    createClaudeInfo({
      findBinary: vi.fn(async () => (over.binary === undefined ? '/b' : over.binary)),
      getVersion: vi.fn(async () => (over.version === undefined ? '2.1.352' : over.version)),
      detect: (v) => ({ ...caps, version: v, supported: v !== '2.1.100' }),
      now: () => clock.t
    })

  it('reports each problem in plain words', async () => {
    const clock = { t: 0 }
    expect((await make({ binary: null }, clock).info()).problem).toBe('Claude Code is not installed')
    expect((await make({ version: null }, clock).info()).problem).toBe("Couldn't read the Claude Code version")
    expect((await make({ version: '2.1.100' }, clock).info()).problem).toBe('Update Claude Code to 2.1.259 or newer')
    expect((await make({}, clock).info()).problem).toBeUndefined()
  })

  it('asks again after an answer without a version when it is told to, and otherwise keeps that too', async () => {
    let version: string | null = null
    const getVersion = vi.fn(async () => version)
    const src = createClaudeInfo({ findBinary: async () => '/b', getVersion, detect: () => caps, now: () => 0 })
    // Two at once are one.
    const both = await Promise.all([src.info(true), src.info(true)])
    expect(both.map((i) => i.version)).toEqual([null, null])
    expect(getVersion).toHaveBeenCalledTimes(1)
    version = '2.1.358'
    expect((await src.info()).version).toBeNull()
    expect((await src.info(true)).version).toBe('2.1.358')
    await src.info(true)
    expect(getVersion).toHaveBeenCalledTimes(2)
  })

  it('caches for 60 s and invalidates on demand', async () => {
    const clock = { t: 0 }
    const find = vi.fn(async () => '/b')
    const src = createClaudeInfo({ findBinary: find, getVersion: async () => '2.1.352', detect: () => caps, now: () => clock.t })
    await src.info()
    clock.t = 59_999
    await src.info()
    expect(find).toHaveBeenCalledTimes(1)
    clock.t = 60_000
    await src.info()
    expect(find).toHaveBeenCalledTimes(2)
    src.invalidate()
    await src.info()
    expect(find).toHaveBeenCalledTimes(3)
  })
})

describe('openFile', () => {
  let repo: string
  let outside: string
  const exec = vi.fn(async () => undefined)
  const openPath = vi.fn(async () => '')
  const open = (platform: NodeJS.Platform, executable = false) =>
    createOpenFile({ store, execFile: exec, openPath, platform, isExecutable: async () => executable })

  beforeEach(async () => {
    exec.mockClear()
    openPath.mockClear()
    repo = await realpath(await mkdtemp(join(tmpdir(), 'td-open-repo-')))
    outside = await realpath(await mkdtemp(join(tmpdir(), 'td-open-out-')))
    await writeFile(join(repo, 'a.ts'), 'x')
    await writeFile(join(outside, 'secret.txt'), 'x')
    await mkdir(join(repo, 'sub'))
    await symlink(join(outside, 'secret.txt'), join(repo, 'sub', 'escape.txt'))
    await store.writeSettings({ ...defaultSettings, repos: [{ path: repo, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
  })
  afterEach(async () => {
    await rm(repo, { recursive: true, force: true, maxRetries: 5 })
    await rm(outside, { recursive: true, force: true, maxRetries: 5 })
  })

  it('a session that was taken over in the home folder, or above it, opens none of what is there; one below it opens its own', async () => {
    const f = createOpenFile({ store, execFile: exec, openPath, platform: 'darwin', isExecutable: async () => false, home: outside })
    const takenIn = (folder: string, over: Partial<Ticket> = {}): Promise<void> =>
      store.upsert(ticket({ id: 'own', worktreePath: folder, startMode: 'taken-over', takenOver: { at: 1, folder, place: 'none' }, ...over }))
    const notes = join(outside, 'notes')
    await mkdir(notes)
    await writeFile(join(notes, 'a.txt'), 'x')
    await takenIn(outside)
    await expect(f(join(outside, 'secret.txt'))).rejects.toThrow('Not allowed')
    await takenIn(join(outside, '..'))
    await expect(f(join(outside, 'secret.txt'))).rejects.toThrow('Not allowed')
    // Also where home is a repo, as for files of settings.
    await takenIn(outside, { repoPath: outside, takenOver: { at: 1, folder: outside, place: 'main' } })
    await expect(f(join(outside, 'secret.txt'))).rejects.toThrow('Not allowed')
    expect(exec).not.toHaveBeenCalled()
    await takenIn(notes)
    await f(join(notes, 'a.txt'))
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('refuses relative paths, paths outside, dot-dot escapes and symlink escapes', async () => {
    const f = open('darwin')
    await expect(f('a.ts')).rejects.toThrow('Not allowed')
    await expect(f(join(outside, 'secret.txt'))).rejects.toThrow('Not allowed')
    await expect(f(join(repo, 'sub', '..', '..', basename(outside), 'secret.txt'))).rejects.toThrow('Not allowed')
    await expect(f(join(repo, 'sub', 'escape.txt'))).rejects.toThrow('Not allowed')
    expect(exec).not.toHaveBeenCalled()
  })

  it('refuses a dangling symlink and a sibling whose name starts with the repo name', async () => {
    await symlink(join(outside, 'missing.txt'), join(repo, 'dangling.txt'))
    await expect(open('darwin')(join(repo, 'dangling.txt'))).rejects.toThrow('File not found')
    const evil = `${repo}-evil`
    await mkdir(evil)
    await writeFile(join(evil, 'f.txt'), 'x')
    await expect(open('darwin')(join(evil, 'f.txt'))).rejects.toThrow('Not allowed')
    await rm(evil, { recursive: true, force: true, maxRetries: 5 })
    expect(exec).not.toHaveBeenCalled()
  })

  it('executes with the resolved path, not the one that was checked', async () => {
    await writeFile(join(repo, 'real.txt'), 'x')
    await symlink(join(repo, 'real.txt'), join(repo, 'alias.txt'))
    await open('darwin')(join(repo, 'alias.txt'))
    expect(exec).toHaveBeenCalledWith('open', ['-t', join(repo, 'real.txt')])
  })

  it('allows a ticket worktree and uses `open -t` on macOS', async () => {
    await store.upsert(ticket({ worktreePath: outside }))
    await open('darwin')(join(outside, 'secret.txt'))
    expect(exec).toHaveBeenCalledWith('open', ['-t', join(outside, 'secret.txt')])
  })

  it("opens the main checkout's file for one in a ticket's folder that is gone, and still nothing outside", async () => {
    const gone = join(repo, '.claude', 'worktrees', 'SHOP-1')
    await store.upsert(ticket({ repoPath: repo, worktreePath: gone }))
    await open('darwin')(join(gone, 'a.ts'))
    expect(exec).toHaveBeenCalledWith('open', ['-t', join(repo, 'a.ts')])
    exec.mockClear()
    await expect(open('darwin')(join(gone, 'sub', 'escape.txt'))).rejects.toThrow('Not allowed')
    await expect(open('darwin')(`${gone}/../../../../${basename(outside)}/secret.txt`)).rejects.toThrow('File not found')
    await mkdir(gone, { recursive: true })
    await expect(open('darwin')(join(gone, 'a.ts'))).rejects.toThrow('File not found')
    expect(exec).not.toHaveBeenCalled()
  })

  it('uses the configured editor with -g path:line', async () => {
    await store.writeSettings({ ...(await store.readSettings()), editorCommand: 'code' })
    await open('darwin')(join(repo, 'a.ts'), 12)
    expect(exec).toHaveBeenCalledWith('code', ['-g', `${join(repo, 'a.ts')}:12`])
    await open('darwin')(join(repo, 'a.ts'))
    expect(exec).toHaveBeenLastCalledWith('code', ['-g', join(repo, 'a.ts')])
  })

  it('on Linux opens only non-executable files', async () => {
    await open('linux')(join(repo, 'a.ts'))
    expect(openPath).toHaveBeenCalledWith(join(repo, 'a.ts'))
    await expect(open('linux', true)(join(repo, 'a.ts'))).rejects.toThrow('Not allowed')
    expect(openPath).toHaveBeenCalledTimes(1)
  })

  it('on Linux without an editor command opens only known text and code files (M11)', async () => {
    for (const name of ['run.desktop', 'tool.jar', 'setup.sh', 'Makefile', 'image.png', 'page.html', 'page.htm', 'feed.xml']) {
      await writeFile(join(repo, name), 'x')
      await expect(open('linux')(join(repo, name))).rejects.toThrow('Set an editor command in Settings')
    }
    for (const name of ['README.md', 'main.py', 'config.yaml', 'App.tsx']) {
      await writeFile(join(repo, name), 'x')
      await open('linux')(join(repo, name))
    }
    expect(openPath).toHaveBeenCalledTimes(4)
    // With an editor command, the editor opens anything inside the repo.
    await store.writeSettings({ ...(await store.readSettings()), editorCommand: 'code' })
    await open('linux')(join(repo, 'Makefile'))
    expect(exec).toHaveBeenCalledWith('code', ['-g', join(repo, 'Makefile')])
  })

  it('runs the editor command with the same PATH as Claude Code, so it is found from a Finder launch', async () => {
    const bin = join(repo, 'home', '.local', 'bin')
    await mkdir(bin, { recursive: true })
    await writeFile(join(bin, 'td-editor'), '#!/bin/sh\nprintf %s "$2" > "$HOME/opened"\n')
    await chmod(join(bin, 'td-editor'), 0o755)
    vi.stubEnv('HOME', join(repo, 'home'))
    vi.stubEnv('PATH', '/usr/bin:/bin:/usr/sbin:/sbin')
    try {
      await runEditor('td-editor', ['-g', '/r/a.ts:12'])
    } finally {
      vi.unstubAllEnvs()
    }
    expect(await readFile(join(repo, 'home', 'opened'), 'utf8')).toBe('/r/a.ts:12')
  })
})

describe('an answer in Slack', () => {
  const place = { channelId: 'C0EXAMPLE1', threadTs: '1766700000.000100' }
  const request = { place, text: ' as it is \n', how: 'draft' }
  const service = () => ({ way: vi.fn(async () => ({ ok: true, how: 'draft' }) as const), sendReply: vi.fn(async () => ({ ok: false, reason: 'no' }) as const), forget: vi.fn(async () => undefined), going: () => ({ all: [], n: 0 }) })

  it('goes to the service letter for letter', async () => {
    const replies = service()
    setup({ replies })
    expect(await call(IPC.slackReplyWay)).toEqual({ ok: true, how: 'draft' })
    expect(await call(IPC.slackReplySend, 'tk1', request)).toEqual({ ok: false, reason: 'no' })
    await call(IPC.slackReplyForget, place)
    expect([replies.sendReply.mock.calls, replies.forget.mock.calls]).toEqual([[['tk1', request]], [[place]]])
  })

  it.each([
    ['no place', { ...request, place: undefined }],
    ['a name as the channel', { ...request, place: { channelId: '#support' } }],
    ['a time that is none', { ...request, place: { ...place, threadTs: 'now' } }],
    ['another way', { ...request, how: 'schedule' }],
    ['a text that is none', { ...request, text: { toString: 'x' } }],
    ['one more field', { ...request, post_at: 1 }],
    ['one more field in the place', { ...request, place: { ...place, broadcast: true } }]
  ])('refuses %s', async (_name, r) => {
    const replies = service()
    setup({ replies })
    await expect(call(IPC.slackReplySend, 'tk1', r)).rejects.toThrow(/^Invalid input/)
    expect(replies.sendReply).not.toHaveBeenCalled()
  })

  it('is sent by nothing else: every other call of the window leaves the service alone, and without it nothing goes out', async () => {
    const replies = service()
    setup({ replies })
    await store.upsert(ticket())
    for (const [channel, fn] of handlers) {
      if (channel === IPC.slackReplySend) continue
      await Promise.resolve()
        .then(() => fn({}, 'tk1', request))
        .catch(() => undefined)
    }
    for (const fn of listeners.values()) fn({}, 'tk1', request)
    expect(replies.sendReply).not.toHaveBeenCalled()
    setup()
    expect(await call(IPC.slackReplySend, 'tk1', request)).toMatchObject({ ok: false })
  })
})

describe('changing the status in Jira', () => {
  const noWay = { ok: false, reason: 'no way' } as const
  const service = () => ({ route: vi.fn(async () => noWay), moves: vi.fn(async () => noWay), move: vi.fn(async () => noWay), check: vi.fn(async () => noWay) })
  const calls = (s: ReturnType<typeof service>): unknown[][][] => [s.route, s.moves, s.move, s.check].map((f) => f.mock.calls)

  it('goes to the service with the ticket and the id of the change, and nothing else', async () => {
    const jiraMoves = service()
    setup({ jiraMoves })
    for (const channel of [IPC.jiraRoute, IPC.jiraMoves, IPC.jiraCheck]) expect(await call(channel, 'tk1')).toEqual(noWay)
    expect(await call(IPC.jiraMove, 'tk1', '31')).toEqual(noWay)
    expect(calls(jiraMoves)).toEqual([[['tk1']], [['tk1']], [['tk1', '31']], [['tk1']]])
  })

  it.each([
    ['no change', ['tk1']],
    ['a name', ['tk1', 'Close']],
    ['a number', ['tk1', 31]],
    ['an endless id', ['tk1', '3'.repeat(21)]],
    ['an object', ['tk1', { id: '31' }]],
    ['a list', ['tk1', ['31']]],
    ['another site beside it', ['tk1', '31', { site: 'https://other.atlassian.net' }]],
    ['a path as the ticket', ['../tk1', '31']]
  ])('refuses %s', async (_name, args) => {
    const jiraMoves = service()
    setup({ jiraMoves })
    await expect(call(IPC.jiraMove, ...args)).rejects.toThrow(/^Invalid input/)
    expect(jiraMoves.move).not.toHaveBeenCalled()
  })

  it('without the service nothing can be changed, and that is said', async () => {
    setup()
    for (const [channel, ...args] of [[IPC.jiraRoute, 'tk1'], [IPC.jiraMoves, 'tk1'], [IPC.jiraCheck, 'tk1'], [IPC.jiraMove, 'tk1', '31']] as const) {
      expect(await call(channel, ...args)).toMatchObject({ ok: false, reason: expect.any(String) as string })
    }
  })

  it('is asked for by nothing else: every other call of the window leaves the service alone', async () => {
    const jiraMoves = service()
    setup({ jiraMoves })
    await store.upsert(ticket({ sourceStatus: 'In Progress' }))
    for (const [channel, fn] of handlers) {
      if ([IPC.jiraRoute, IPC.jiraMoves, IPC.jiraMove, IPC.jiraCheck].some((c) => c === channel)) continue
      await Promise.resolve()
        .then(() => fn({}, 'tk1'))
        .catch(() => undefined)
    }
    for (const fn of listeners.values()) fn({}, 'tk1')
    expect(calls(jiraMoves)).toEqual([[], [], [], []])
  })
})

describe('Jira API token (optional direct connection)', () => {
  const good = { site: 'https://team.atlassian.net', email: 'me@example.com', token: 'tok-SECRET' }
  const fakeJira = () => {
    const state = { saved: null as null | typeof good, listeners: new Set<(s: JiraStatus) => void>(), described: [] as string[] }
    return {
      state,
      status: async () => (state.saved ? { configured: true as const, site: state.saved.site, email: state.saved.email } : { configured: false as const }),
      save: vi.fn(async (c: typeof good) => void (state.saved = c)),
      clear: vi.fn(async () => void (state.saved = null)),
      test: vi.fn(async () => ({ ok: true, message: 'Connected as Sam' })),
      syncNow: vi.fn(async () => ({ ok: true, message: 'Synced 1 Jira tickets' })),
      describe: vi.fn(async (issue: JiraIssue) => (state.described.push(`${issue.site} ${issue.key}`), 'Plain description')),
      onStatus: (cb: (s: JiraStatus) => void) => (state.listeners.add(cb), () => void state.listeners.delete(cb))
    }
  }

  it('saves valid credentials, and status never returns the token', async () => {
    const jira = fakeJira()
    setup({ jira })
    await call(IPC.settingsJiraSave, { ...good, site: 'https://team.atlassian.net/' })
    expect(jira.save).toHaveBeenCalledWith(good)
    const status = await call(IPC.settingsJiraStatus)
    expect(status).toEqual({ configured: true, site: good.site, email: good.email })
    expect(JSON.stringify(status)).not.toContain('tok-SECRET')
    expect(await call(IPC.settingsJiraStatus)).not.toHaveProperty('token')
  })

  it.each([
    ['http site', { ...good, site: 'http://team.atlassian.net' }],
    ['other host', { ...good, site: 'https://team.example.com' }],
    ['a path on the site', { ...good, site: 'https://team.atlassian.net/x' }],
    ['look-alike host', { ...good, site: 'https://team.atlassian.net.evil.com' }],
    ['credentials in the url', { ...good, site: 'https://a:b@team.atlassian.net' }],
    ['not an email', { ...good, email: 'me' }],
    ['empty token', { ...good, token: '  ' }],
    ['a missing token', { site: good.site, email: good.email }]
  ])('rejects %s with a zod error and saves nothing', async (_n, bad) => {
    const jira = fakeJira()
    setup({ jira })
    await expect(call(IPC.settingsJiraSave, bad)).rejects.toThrow(/^Invalid input/)
    expect(jira.save).not.toHaveBeenCalled()
  })

  it('a bad payload gives a plain "Invalid input: site ..." message, never zod JSON', async () => {
    setup({ jira: fakeJira() })
    const err = (await call(IPC.settingsJiraSave, { ...good, site: 'http://team.atlassian.net' }).catch((e: Error) => e)) as Error
    expect(err.message).toBe('Invalid input: site Use your Jira address, like https://yourteam.atlassian.net')
    expect(err.message).not.toMatch(/[\[{]/)
    const err2 = (await call(IPC.ticketsMarkDone, '../x').catch((e: Error) => e)) as Error
    expect(err2.message).toMatch(/^Invalid input: /)
    expect(err2.message).not.toContain('"code"')
    expect(err2.message).not.toMatch(/^Invalid input: \[/)
  })

  it('a slow description lookup at Start is dropped after the timeout, and the ticket starts without it', async () => {
    const jira = fakeJira()
    jira.describe.mockImplementation(() => new Promise<string>(() => undefined))
    setup({ jira, describeTimeoutMs: 20 })
    const repo = await realpath(root)
    await store.writeSettings({ ...defaultSettings, repos: [{ path: repo, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
    await store.upsert(ticket({ url: 'https://team.atlassian.net/browse/SHOP-1' }))
    const t = (await call(IPC.ticketsStart, 'tk1', { mode: 'no-copy', repoPath: repo })) as Ticket
    expect(jira.describe).toHaveBeenCalledTimes(1)
    expect(t.id).toBe('tk1')
    expect(t.description).toBeUndefined()
  })

  it('rejects stray arguments on the no-argument calls', async () => {
    setup({ jira: fakeJira() })
    await expect(call(IPC.settingsJiraClear, 'x')).rejects.toThrow(/^Invalid input/)
    await expect(call(IPC.settingsJiraTest, 1)).rejects.toThrow(/^Invalid input/)
  })

  it('without a Jira service it reports not configured and refuses to save', async () => {
    setup()
    expect(await call(IPC.settingsJiraStatus)).toEqual({ configured: false })
    await expect(call(IPC.settingsJiraSave, good)).rejects.toThrow('Jira is not available')
    expect(await call(IPC.settingsJiraTest)).toEqual({ ok: false, message: 'Jira is not available' })
  })

  it('forwards clear, test and sync now, and broadcasts status changes', async () => {
    const jira = fakeJira()
    setup({ jira })
    await call(IPC.settingsJiraClear)
    expect(jira.clear).toHaveBeenCalled()
    expect(await call(IPC.settingsJiraTest)).toEqual({ ok: true, message: 'Connected as Sam' })
    expect(await call(IPC.settingsJiraSyncNow)).toEqual({ ok: true, message: 'Synced 1 Jira tickets' })
    jira.state.listeners.forEach((cb) => cb({ configured: false }))
    expect(sentOn(IPC.settingsJiraOnStatus)).toEqual([[{ configured: false }]])
  })

  it('starting a Jira ticket fills its description from the API first, so the starting message has it', async () => {
    const jira = fakeJira()
    setup({ jira })
    const repo = await realpath(root)
    await store.writeSettings({ ...defaultSettings, repos: [{ path: repo, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
    await store.upsert(ticket({ description: 'old', url: 'https://team.atlassian.net/browse/SHOP-1' }))
    const t = (await call(IPC.ticketsStart, 'tk1', { mode: 'no-copy', repoPath: repo })) as Ticket
    expect(jira.state.described).toEqual(['team.atlassian.net SHOP-1'])
    expect(t.description).toBe('Plain description')
    expect((await store.get('tk1'))?.description).toBe('Plain description')
    expect(await store.get('tk1')).not.toHaveProperty('repoPath')
  })

  it('does not ask Jira for a manual ticket, and a failed lookup leaves the description alone', async () => {
    const jira = fakeJira()
    jira.describe.mockResolvedValue(null as never)
    setup({ jira })
    const repo = await realpath(root)
    await store.writeSettings({ ...defaultSettings, repos: [{ path: repo, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
    await store.upsert(ticket({ description: 'keep me', url: 'https://team.atlassian.net/browse/SHOP-1' }))
    await store.upsert(ticket({ id: 'tk2', key: 'TD-2', source: 'manual' }))
    await call(IPC.ticketsStart, 'tk1', { mode: 'no-copy', repoPath: repo })
    await call(IPC.ticketsStart, 'tk2', { mode: 'no-copy', repoPath: repo })
    expect((await store.get('tk1'))?.description).toBe('keep me')
    expect(jira.describe).toHaveBeenCalledTimes(1)
  })
})

describe('the issue of a Jira ticket', () => {
  it.each([
    ['has no address', undefined],
    ['has the address of another issue', 'https://team.atlassian.net/browse/SHOP-2'],
    ['has one that is not on Jira', 'https://team.example.com/browse/SHOP-1']
  ])('nobody is asked for a description when the ticket %s: a key alone may be any issue', async (_name, url) => {
    const describe = vi.fn(async () => 'of some other issue')
    setup({ jira: { describe, onStatus: () => () => undefined } as unknown as NonNullable<IpcDeps['jira']> })
    const repo = await realpath(root)
    await store.writeSettings({ ...defaultSettings, repos: [{ path: repo, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
    await store.upsert(ticket({ description: 'keep me', ...(url !== undefined && { url }) }))
    await call(IPC.ticketsStart, 'tk1', { mode: 'no-copy', repoPath: repo })
    expect(describe).not.toHaveBeenCalled()
    expect((await store.get('tk1'))?.description).toBe('keep me')
  })
})

describe('prompts (spec §5.9)', () => {
  const pack = { format: 1, id: 'team', name: 'Team style', additions: { jira: 'Quote the key.' } }

  it('preview: the exact app text per ticket type, and whether the style can be set per session', async () => {
    setup()
    const jira = (await call(IPC.promptsPreview, 'jira')) as PromptPreview
    expect(jira).toEqual(previewPrompt('jira', { perSession: false, hasCode: true }))
    // Turned off in Settings, the line about the code index is in no prompt, and so it is not shown.
    await store.writeSettings({ ...(await store.readSettings()), codeTool: false })
    expect(await call(IPC.promptsPreview, 'jira')).toEqual(previewPrompt('jira', { perSession: false }))
    info = { ...okInfo, caps: { ...caps, outputStyleSetting: true } }
    expect(((await call(IPC.promptsPreview, 'slack')) as PromptPreview).style.perSession).toBe(true)
    info = { binary: null, version: null, caps: null }
    expect(((await call(IPC.promptsPreview, 'manual')) as PromptPreview).style.perSession).toBe(false)
    await expect(call(IPC.promptsPreview, 'watcher')).rejects.toThrow(/^Invalid input/)
    await expect(call(IPC.promptsPreview)).rejects.toThrow(/^Invalid input/)
  })

  it('listPacks: nothing without a store; with one, the folder’s packs', async () => {
    setup()
    expect(await call(IPC.promptsListPacks)).toEqual([])
    const dir = join(root, 'prompt-packs')
    await mkdir(dir)
    await writeFile(join(dir, 'team.json'), JSON.stringify(pack))
    handlers.clear()
    setup({ promptPacks: createPromptPackStore(dir) })
    expect(((await call(IPC.promptsListPacks)) as Array<{ id: string }>).map((p) => p.id)).toEqual(['team'])
  })

  it('importPack over the pack in use turns it off, so new text is never used before it is read and chosen', async () => {
    const dir = join(root, 'prompt-packs')
    const source = join(root, 'picked.json')
    await writeFile(source, JSON.stringify({ ...pack, additions: { jira: 'New text nobody has read.' } }))
    await store.writeSettings({ ...defaultSettings, promptPackId: 'team' })
    setup({ promptPacks: createPromptPackStore(dir), pickPromptPackFile: async () => source })
    expect(await call(IPC.promptsImportPack)).toEqual({ ok: true, id: 'team', turnedOff: true })
    expect((await store.readSettings()).promptPackId).toBeUndefined()
    // The final review's I1 scenario: the user leaves without choosing it again and switches the layout.
    await call(IPC.settingsPatch, { appearance: { layout: 'flip' } })
    expect((await store.readSettings()).promptPackId).toBeUndefined()
    // Another pack in use stays on.
    await store.writeSettings({ ...defaultSettings, promptPackId: 'other' })
    expect(await call(IPC.promptsImportPack)).toEqual({ ok: true, id: 'team' })
    expect((await store.readSettings()).promptPackId).toBe('other')
  })

  it('importPack says the pack was turned off even when the copy then fails (residual #2)', async () => {
    await store.writeSettings({ ...defaultSettings, promptPackId: 'team' })
    const promptPacks = {
      list: async () => [],
      get: async () => null,
      importFrom: async (_path: string, beforeReplace?: (id: string) => Promise<void>) => {
        await beforeReplace?.('team')
        return { ok: false as const, reason: 'The prompt pack could not be saved in the prompt packs folder.' }
      }
    }
    setup({ promptPacks: promptPacks as unknown as IpcDeps['promptPacks'], pickPromptPackFile: async () => '/picked.json' })
    expect(await call(IPC.promptsImportPack)).toEqual({
      ok: false,
      reason: 'The prompt pack could not be saved in the prompt packs folder.',
      turnedOff: true
    })
    expect((await store.readSettings()).promptPackId).toBeUndefined()
    // Another pack in use: a failed import says nothing was turned off, and that pack stays on.
    await store.writeSettings({ ...defaultSettings, promptPackId: 'other' })
    expect(await call(IPC.promptsImportPack)).toEqual({ ok: false, reason: 'The prompt pack could not be saved in the prompt packs folder.' })
    expect((await store.readSettings()).promptPackId).toBe('other')
  })

  it('importing over the pack in use turns it off before the new text is in place (Task 15 M2)', async () => {
    const dir = join(root, 'prompt-packs')
    await mkdir(dir)
    await writeFile(join(dir, 'team.json'), JSON.stringify(pack))
    const source = join(root, 'picked.json')
    await writeFile(source, JSON.stringify({ ...pack, additions: { jira: 'New text nobody has read.' } }))
    await store.writeSettings({ ...defaultSettings, promptPackId: 'team' })
    // What the pack file holds at the moment the choice is cleared; then, a turn-off that cannot be saved.
    const seen: string[] = []
    let failWrite = false
    const watched: TicketStore = {
      ...store,
      async writeSettings(s: Settings) {
        seen.push(await readFile(join(dir, 'team.json'), 'utf8'))
        if (failWrite) throw new Error('disk full')
        await store.writeSettings(s)
      }
    }
    setup({ store: watched, settings: createSettingsWriter({ store: watched }), promptPacks: createPromptPackStore(dir), pickPromptPackFile: async () => source })
    failWrite = true
    await expect(call(IPC.promptsImportPack)).rejects.toThrow('disk full')
    // Still the old text, still chosen: the import did not happen.
    expect(await readFile(join(dir, 'team.json'), 'utf8')).not.toContain('New text nobody has read.')
    expect((await store.readSettings()).promptPackId).toBe('team')
    failWrite = false
    expect(await call(IPC.promptsImportPack)).toEqual({ ok: true, id: 'team', turnedOff: true })
    expect(seen.every((text) => !text.includes('New text nobody has read.'))).toBe(true)
    expect(await readFile(join(dir, 'team.json'), 'utf8')).toContain('New text nobody has read.')
  })

  it('a pack choice is saved only with the hash of the text main has now (final review I1)', async () => {
    const dir = join(root, 'prompt-packs')
    await mkdir(dir)
    await writeFile(join(dir, 'team.json'), JSON.stringify(pack))
    setup({ promptPacks: createPromptPackStore(dir) })
    const hash = ((await call(IPC.promptsListPacks)) as PromptPackInfo[])[0]?.hash ?? ''
    // A window that showed other text (stale, or the file was edited since) cannot turn it on.
    await expect(call(IPC.settingsPatch, { promptPack: { id: 'team', hash: 'f'.repeat(64) } })).rejects.toThrow(
      'The prompt pack changed since it was shown. Read it again, then choose it.'
    )
    await expect(call(IPC.settingsPatch, { promptPack: { id: 'gone', hash } })).rejects.toThrow(/not in the prompt packs folder/)
    expect((await store.readSettings()).promptPackId).toBeUndefined()
    await call(IPC.settingsPatch, { promptPack: { id: 'team', hash } })
    expect(await store.readSettings()).toMatchObject({ promptPackId: 'team', promptPackHash: hash })
    // No pack is always allowed.
    await call(IPC.settingsPatch, { promptPack: null })
    expect(await store.readSettings()).not.toHaveProperty('promptPackId')
  })

  it('importPack: the file comes from the main-process dialog only; a cancel imports nothing', async () => {
    const dir = join(root, 'prompt-packs')
    const source = join(root, 'picked.json')
    await writeFile(source, JSON.stringify(pack))
    let picked: string | null = null
    const pickPromptPackFile = vi.fn(async () => picked)
    setup({ promptPacks: createPromptPackStore(dir), pickPromptPackFile })
    expect(await call(IPC.promptsImportPack)).toEqual({ ok: false, reason: 'No file chosen.', cancelled: true })
    picked = source
    expect(await call(IPC.promptsImportPack)).toEqual({ ok: true, id: 'team' })
    await expect(call(IPC.promptsImportPack, '/etc/passwd')).rejects.toThrow(/^Invalid input/)
    expect(pickPromptPackFile).toHaveBeenCalledTimes(2)
    handlers.clear()
    setup()
    expect(await call(IPC.promptsImportPack)).toEqual({ ok: false, reason: 'Importing prompt packs is not available here.' })
  })
})

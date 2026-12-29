// I2: settings.json has one ordered writer in main. These tests force the interleavings the final review describes.
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/ipc'
import { defaultAppearance, defaultSettings, firstSettings, type Settings } from '@shared/settings'
import { registerIpc, type IpcMainLike } from '../../src/main/ipc'
import type { SessionManager } from '../../src/main/sessions/sessionManager'
import { createSettingsWriter, type SettingsWriter } from '../../src/main/store/settingsWriter'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { createWatcherSwitch } from '../../src/main/watcher/watcherSwitch'

type Handler = (event: unknown, ...args: unknown[]) => unknown

let root: string
let handlers: Map<string, Handler>

/** The real store, whose next settings write can be held until the test lets it go. */
function gated(inner: TicketStore) {
  let hold: { entered: () => void; gate: Promise<void> } | null = null
  const store: TicketStore = {
    ...inner,
    async writeSettings(s: Settings) {
      const h = hold
      hold = null
      if (h) {
        h.entered()
        await h.gate
      }
      await inner.writeSettings(s)
    }
  }
  /** Holds the next write; resolves `entered` once a writer is waiting there. */
  const holdNextWrite = (): { entered: Promise<void>; release: () => void } => {
    let entered = (): void => undefined
    let release = (): void => undefined
    const enteredP = new Promise<void>((r) => (entered = r))
    hold = { entered, gate: new Promise<void>((r) => (release = r)) }
    return { entered: enteredP, release }
  }
  return { store, holdNextWrite }
}

const call = (channel: string, ...args: unknown[]): Promise<unknown> => {
  const fn = handlers.get(channel)
  if (!fn) throw new Error(`no handler for ${channel}`)
  return Promise.resolve().then(() => fn({}, ...args))
}

/** Main as the composition root wires it: one writer, shared by the IPC handlers and the watcher switch. */
function setup(store: TicketStore): SettingsWriter {
  const settings = createSettingsWriter({ store })
  const ipcMain: IpcMainLike = { handle: (c, fn) => void handlers.set(c, fn), on: () => undefined }
  registerIpc({
    ipcMain,
    broadcast: () => undefined,
    store,
    settings,
    sessions: { onRunningChanged: () => () => undefined, onData: () => () => undefined, onNotice: () => () => undefined, onTicketChanged: () => () => undefined, onStartFailed: () => () => undefined } as unknown as SessionManager,
    claude: { info: async () => ({ binary: null, version: null, caps: null }), invalidate: vi.fn() },
    pickRepo: async () => null,
    openFile: async () => undefined,
    now: () => 1
  })
  return settings
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-settings-writer-'))
  handlers = new Map()
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

describe('one ordered settings writer in main (final review I2)', () => {
  it('says what it is still writing, for a quit to wait for, and nothing when all is done, also after one that failed', async () => {
    const store = createTicketStore(root)
    const settings = createSettingsWriter({ store })
    expect(settings.saving()).toBeUndefined()
    const saves = [settings.update((s) => ({ ...s, watcherIntervalMin: 25 })), settings.update(() => Promise.reject(new Error('no')))]
    await settings.saving()
    expect((await store.readSettings({ fresh: true })).watcherIntervalMin).toBe(25)
    await Promise.allSettled(saves)
    expect(settings.saving()).toBeUndefined()
  })

  it('a watcher switch-off is never overwritten by a later unrelated save', async () => {
    const { store, holdNextWrite } = gated(createTicketStore(root))
    const settings = setup(store)
    const sw = createWatcherSwitch({ settings, watcher: { start: vi.fn(), stop: vi.fn() } })
    // A Settings save is at its write...
    const held = holdNextWrite()
    const save = call(IPC.settingsPatch, { teamHandles: ['@a'] })
    await held.entered
    // ...when the user switches the watcher off: it waits its turn, then saves onto the save's result.
    const off = sw.setEnabled(false)
    held.release()
    await Promise.all([save, off])
    const saved = await createTicketStore(root).readSettings()
    expect(saved.watcherEnabled).toBe(false)
    expect(saved.teamHandles).toEqual(['@a'])
  })

  it('a save can never name the watcher switch', async () => {
    const settings = setup(createTicketStore(root))
    await createWatcherSwitch({ settings, watcher: { start: vi.fn(), stop: vi.fn() } }).setEnabled(false)
    await expect(call(IPC.settingsPatch, { watcherEnabled: true })).rejects.toThrow(/^Invalid input/)
    expect((await createTicketStore(root).readSettings()).watcherEnabled).toBe(false)
  })

  it('concurrent patches from two writers both survive', async () => {
    const { store, holdNextWrite } = gated(createTicketStore(root))
    setup(store)
    // A layout switch, then a theme pick straight after; the layout's write is slow.
    const held = holdNextWrite()
    const layout = call(IPC.settingsPatch, { appearance: { layout: 'flip' } })
    await held.entered
    const theme = call(IPC.settingsPatch, { appearance: { themeDark: 'dracula' } })
    held.release()
    await Promise.all([layout, theme])
    const saved = await createTicketStore(root).readSettings()
    expect(saved.appearance).toEqual({ ...defaultAppearance, layout: 'flip', themeDark: 'dracula' })
    // Each reply is what main saved by then.
    expect(((await theme) as Settings).appearance).toEqual(saved.appearance)
  })

  it('saves in the order the patches arrive, even when the first must look up real paths', async () => {
    const repo = await realpath(await mkdtemp(join(tmpdir(), 'td-repo-')))
    const link = join(root, 'link')
    await mkdir(root, { recursive: true })
    await symlink(repo, link)
    const store = createTicketStore(root)
    const order: string[] = []
    setup({
      ...store,
      async writeSettings(s: Settings) {
        order.push(`${s.repos.length} repo, ${s.appearance.layout}`)
        await store.writeSettings(s)
      }
    })
    await Promise.all([
      call(IPC.settingsPatch, { repos: [{ path: link, jiraProjectKeys: [], branchTemplate: '{key}' }] }),
      call(IPC.settingsPatch, { appearance: { layout: 'side-by-side' } })
    ])
    // The repo first (arrived first), then the layout onto it; never the layout alone first.
    expect(order).toEqual(['1 repo, dashboard-first', '1 repo, side-by-side'])
    const saved = await store.readSettings()
    expect(saved.repos.map((r) => r.path)).toEqual([repo])
    expect(saved.appearance.layout).toBe('side-by-side')
    await rm(repo, { recursive: true, force: true, maxRetries: 5 })
  })

  it('what a newer version has added stays, at every level and through every way of saving, with one notice and no copy', async () => {
    const repo = await realpath(await mkdtemp(join(tmpdir(), 'td-newer-')))
    const plain = { path: repo, jiraProjectKeys: ['SHOP'], branchTemplate: '{key}' }
    const newer = {
      ...defaultSettings,
      planNotes: { on: true, colours: ['red', { of: 'mine' }], nothing: null },
      watcherQuietHours: '22-07',
      repos: [{ ...plain, setupCommand: 'npm ci', baseBranch: 'develop', labels: ['a'] }],
      appearance: { ...defaultAppearance, density: 'compact' },
      notifications: { ...defaultSettings.notifications, plan: true },
      promptAdditions: { ...defaultSettings.promptAdditions, github: 'Be brief.' },
      onboarding: { tourSeen: 3, planTourSeen: 1 }
    }
    const file = join(root, 'settings.json')
    await writeFile(file, JSON.stringify(newer))
    const store = createTicketStore(root)
    const settings = setup(store)
    const told = [
      'settings.json has 8 settings that this version of the app does not know: planNotes, watcherQuietHours, appearance.density, notifications.plan, promptAdditions.github, onboarding.planTourSeen, repos[0].baseBranch and repos[0].labels. ' +
        'They are misspelt or from a newer version, so they are kept and do nothing.'
    ]
    await store.readSettings()
    expect(store.settingsNotices()).toEqual(told)
    await call(IPC.settingsPatch, { appearance: { layout: 'flip' }, notifications: { sound: true }, promptAdditions: { jira: 'x' }, onboarding: { tourSeen: 4 } })
    // The window names a repo whole, as this version knows it: a field that it leaves out is cleared, and one it cannot know is not.
    await call(IPC.settingsPatch, { repos: [{ path: '/work/new', jiraProjectKeys: [], branchTemplate: '{title}' }, { ...plain, jiraProjectKeys: ['ABC'] }] })
    await settings.update((s) => ({ ...s, watcherEnabled: false }))
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      ...newer,
      watcherEnabled: false,
      repos: [{ path: '/work/new', jiraProjectKeys: [], branchTemplate: '{title}' }, { ...plain, jiraProjectKeys: ['ABC'], baseBranch: 'develop', labels: ['a'] }],
      appearance: { ...newer.appearance, layout: 'flip' },
      notifications: { ...newer.notifications, sound: true },
      promptAdditions: { ...newer.promptAdditions, jira: 'x' },
      onboarding: { tourSeen: 4, planTourSeen: 1 }
    })
    // The same one after each save, but for the place of the repo.
    expect([store.settingsNotices(), await readdir(root)]).toEqual([told.map((n) => n.replaceAll('repos[0]', 'repos[1]')), ['settings.json']])
    await rm(repo, { recursive: true })
  })

  it('checks a patch strictly: no unknown fields, no quiet fallbacks; null clears an optional field', async () => {
    setup(createTicketStore(root))
    await call(IPC.settingsPatch, { claudeBinary: '/x/claude', watcherModel: 'opus' })
    await expect(call(IPC.settingsPatch, { appearance: { layout: 'sideways' } })).rejects.toThrow(/^Invalid input: appearance\.layout/)
    await expect(call(IPC.settingsPatch, { appearance: { tint: 'red' } })).rejects.toThrow(/^Invalid input/)
    await expect(call(IPC.settingsPatch, { promptPackId: 'team' })).rejects.toThrow(/^Invalid input/)
    await expect(call(IPC.settingsPatch, { watcherTools: ['Bash'] })).rejects.toThrow(/mcp__server__tool/)
    await expect(call(IPC.settingsPatch, { ...defaultSettings })).rejects.toThrow(/^Invalid input/)
    expect(await createTicketStore(root).readSettings()).toMatchObject({ claudeBinary: '/x/claude', watcherModel: 'opus' })
    // Of a repo it takes what this version knows, and nothing else that the window may send.
    await call(IPC.settingsPatch, { repos: [{ path: '/work/app', jiraProjectKeys: [], branchTemplate: '{key}', sneaky: 1 }] })
    expect((await createTicketStore(root).readSettings()).repos).toEqual([{ path: '/work/app', jiraProjectKeys: [], branchTemplate: '{key}' }])
    await call(IPC.settingsPatch, { claudeBinary: null })
    const saved = await createTicketStore(root).readSettings()
    expect(saved.claudeBinary).toBeUndefined()
    expect(saved.watcherModel).toBe('opus')
  })
})

describe('createSettingsWriter', () => {
  it('a change that changes nothing saves nothing, and a failed change holds up no later one', async () => {
    const store = createTicketStore(root)
    const writes: Settings[] = []
    const onSaved = vi.fn()
    const w = createSettingsWriter({ store: { readSettings: store.readSettings, writeSettings: async (s) => void writes.push(s) }, onSaved })
    expect(await w.update((s) => s)).toEqual(firstSettings)
    expect(writes).toEqual([])
    const failed = w.update(() => {
      throw new Error('boom')
    })
    const next = w.update((s) => ({ ...s, teamHandles: ['@b'] }))
    await expect(failed).rejects.toThrow('boom')
    expect((await next).teamHandles).toEqual(['@b'])
    expect(writes).toHaveLength(1)
    expect(onSaved).toHaveBeenCalledWith(writes[0])
  })

  it.skipIf(process.getuid?.() === 0)('refuses to save while settings.json cannot be read, even with the settings of a good read at hand', async () => {
    const store = createTicketStore(root)
    await store.writeSettings({ ...defaultSettings, teamHandles: ['@team'] })
    const file = join(root, 'settings.json')
    const before = await readFile(file, 'utf8')
    const onSaved = vi.fn()
    const w = createSettingsWriter({ store, onSaved })
    expect((await w.read()).teamHandles).toEqual(['@team'])
    await chmod(file, 0o000)
    const refused = w.update((s) => ({ ...s, teamHandles: ['@b'] }))
    await expect(refused).rejects.toThrow('settings.json could not be read (EACCES), so nothing was changed in it.')
    await chmod(file, 0o644)
    expect(await readFile(file, 'utf8')).toBe(before)
    expect(onSaved).not.toHaveBeenCalled()
    // Readable again: the next save goes through.
    expect((await w.update((s) => ({ ...s, readableStyle: false }))).teamHandles).toEqual(['@team'])
  })
})

import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseHookEvent, type TdEvent } from '@shared/events'
import { createEventHandler } from '../../src/main/ipc'
import { HOOK_WAIT_MS } from '../../src/main/server/eventServer'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { BEFORE_LIMIT_MS, createCodeWatch, WAIT_LIMIT_MS, type CodeWatch, type CodeWatchDeps } from '../../src/main/testing/codeWatch'
import type { Fingerprint } from '../../src/main/testing/fingerprint'

const CHECK = 'npx vitest run'
let root: string
let folder: string
let store: TicketStore
let looks: Array<{ limitMs: number; end(f: Fingerprint): void }>
let watch: CodeWatch
let handler: ReturnType<typeof createEventHandler>

const make = (o: Partial<CodeWatchDeps> = {}): void => {
  let clock = 0
  watch = createCodeWatch({
    ticket: async () => ({ worktreePath: folder }),
    append: (id, e) => store.appendEvent(id, e),
    now: () => ++clock,
    places: { isIgnored: async (_folder, paths) => paths.some((p) => p.startsWith('tmp/')) },
    fingerprint: (_folder, limitMs) => new Promise((end) => void looks.push({ limitMs, end })),
    ...o
  })
  handler = createEventHandler({ store, sessions: { followSession: async () => undefined }, codeWatch: watch })
}
const hook = (name: string, command: string, more: Record<string, unknown> = {}): Promise<void> => {
  const e = parseHookEvent(name, { session_id: 's', cwd: folder, tool_name: 'Bash', tool_use_id: 'u', tool_input: { command }, tool_response: { stdout: '      Tests  2 passed (2)', stderr: '', interrupted: false }, ...more }, 5)
  return Promise.resolve(e ? handler(e, 'T') : undefined)
}
const log = (): Promise<TdEvent[]> => store.readEvents('T')
const seen = async () => (await log()).filter((e) => e.kind === 'code-seen')

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-watch-')))
  folder = join(root, 'tree')
  await mkdir(join(folder, 'packages', 'a'), { recursive: true })
  await mkdir(join(root, 'other'))
  await symlink(join(root, 'other'), join(folder, 'link'))
  store = createTicketStore(join(root, 'data'))
  looks = []
  make()
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))

describe('a look at the code around a check', () => {
  it('holds the check until the code was seen, and writes both looks after their call', async () => {
    let isFree = false
    const held = hook('PreToolUse', CHECK).then(() => (isFree = true))
    await vi.waitFor(() => expect(looks).toHaveLength(1))
    expect(isFree).toBe(false)
    looks[0]?.end({ tree: 'A' })
    await held
    await hook('PostToolUse', CHECK)
    await vi.waitFor(() => expect(looks).toHaveLength(2))
    looks[1]?.end({ tree: 'B' })
    await vi.waitFor(async () => expect(await log()).toHaveLength(4))
    expect(await log()).toMatchObject([
      { kind: 'tool-start' },
      { kind: 'code-seen', when: 'start', tree: 'A', dir: '' },
      { kind: 'tool-end', ok: true, end: 'whole', counts: { passed: 2, failed: 0, runs: 1 } },
      { kind: 'code-seen', when: 'end', tree: 'B' }
    ])
    // Neither the output nor what was only for the look is kept.
    expect(JSON.stringify(await log())).not.toMatch(/cwd|stdout|"Tests/)
    expect((await log())[2]).not.toHaveProperty('command')
  })

  it('lets it go after the limit, and then writes down no code: the check may have changed it by then', async () => {
    make({ beforeLimitMs: 30 })
    const at = performance.now()
    await hook('PreToolUse', CHECK)
    expect(performance.now() - at).toBeLessThan(500)
    expect(looks[0]?.limitMs).toBe(30)
    looks[0]?.end({ tree: 'A' })
    await new Promise((r) => setTimeout(r, 30))
    expect(await seen()).toMatchObject([{ when: 'start', dir: '' }])
    expect((await seen())[0]).not.toHaveProperty('tree')
  })

  it('takes the looks of many checks one after the other, each with its own time, so that none is lost by waiting', async () => {
    const folders = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F'].map((id) => [id, join(root, id)]))
    let now = 0
    let most = 0
    make({
      beforeLimitMs: 100,
      ticket: async (id) => ({ worktreePath: folders[id]! }),
      // Each takes longer than the time for one, if they had to share it.
      fingerprint: async (f) => {
        most = Math.max(most, ++now)
        await new Promise((r) => setTimeout(r, 40))
        now--
        return { tree: f }
      }
    })
    await Promise.all(
      Object.entries(folders).map(async ([id, f]) => {
        await mkdir(f)
        const e = parseHookEvent('PreToolUse', { session_id: 's', cwd: f, tool_name: 'Bash', tool_use_id: 'u', tool_input: { command: CHECK } }, 5)
        if (e) await handler(e, id)
      })
    )
    expect(most).toBe(1)
    for (const [id, f] of Object.entries(folders)) expect((await store.readEvents(id)).filter((e) => e.kind === 'code-seen')).toMatchObject([{ tree: f }])
  })

  it('waits for the looks of others no longer than the time for all, and begins none after it', async () => {
    make({ beforeLimitMs: 60, waitLimitMs: 100, fingerprint: (_f, limitMs) => new Promise((end) => void looks.push({ limitMs, end })), ticket: async (id) => ({ worktreePath: join(root, id) }) })
    const start = async (id: string): Promise<void> => {
      await mkdir(join(root, id), { recursive: true })
      const e = parseHookEvent('PreToolUse', { session_id: 's', cwd: join(root, id), tool_name: 'Bash', tool_use_id: 'u', tool_input: { command: CHECK } }, 5)
      if (e) await handler(e, id)
    }
    const at = performance.now()
    await Promise.all(['A', 'B', 'C', 'D'].map(start))
    expect(performance.now() - at).toBeLessThan(400)
    await new Promise((r) => setTimeout(r, 150))
    // The first had its time, the second what was left, and the others none.
    expect(looks).toHaveLength(2)
    expect(looks[1]!.limitMs).toBeLessThan(60)
    for (const l of looks) l.end({ tree: 'late' })
    await new Promise((r) => setTimeout(r, 20))
    for (const id of ['A', 'B', 'C', 'D']) for (const e of await store.readEvents(id)) expect(e).not.toHaveProperty('tree')
  })

  it('is shorter than what the server and Claude Code wait, or a look could be written down that began after the check', () => {
    expect(BEFORE_LIMIT_MS).toBeLessThan(WAIT_LIMIT_MS)
    expect(WAIT_LIMIT_MS).toBeLessThan(HOOK_WAIT_MS)
    expect(HOOK_WAIT_MS).toBeLessThan(5000)
  })

  it('never holds any other call, and looks at nothing for it', async () => {
    await hook('PreToolUse', 'ls -la')
    await hook('PostToolUse', 'ls -la')
    await hook('PreToolUse', CHECK, { tool_name: 'Read' })
    expect(looks).toEqual([])
    await vi.waitFor(async () => expect(await log()).toHaveLength(3))
  })

  it('notes of a script with any other name that it runs tests, without a look and without holding it', async () => {
    const texts: Record<string, string> = { everything: 'node a.js && vitest run', dev: 'vite', own: './scripts/test.sh' }
    make({ places: { readText: async () => JSON.stringify({ scripts: texts }) } })
    for (const name of Object.keys(texts)) await hook('PreToolUse', `npm run ${name}`, { tool_use_id: name })
    await vi.waitFor(async () => expect(await seen()).toHaveLength(2))
    const noted = { isTest: true, doubt: 'unknown', dir: '' }
    expect((await seen()).sort((a, b) => (a.toolUseId < b.toolUseId ? -1 : 1))).toMatchObject([{ toolUseId: 'everything', ...noted }, { toolUseId: 'own', ...noted }])
    expect(looks).toEqual([])
  })

  it('looks at nothing when Claude Code is too old to tell of a check that failed: then none can pass', async () => {
    make({ tellsFailures: async () => false })
    await hook('PreToolUse', CHECK)
    expect(looks).toEqual([])
    expect(await seen()).toEqual([])
    make({ tellsFailures: () => Promise.reject(new Error('no answer')), onError: () => undefined })
    await hook('PreToolUse', CHECK)
    expect(looks).toEqual([])
  })

  it('goes on when the look or the log fails', async () => {
    const onError = vi.fn()
    make({ fingerprint: () => Promise.reject(new Error('no')), append: () => Promise.reject(new Error('full')), onError })
    await hook('PreToolUse', CHECK)
    await hook('PostToolUse', CHECK)
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(2))
  })

  it.each([
    ['the folder itself', CHECK, () => folder, ''],
    ['a folder in it', `cd packages/a && ${CHECK}`, () => folder, 'packages/a'],
    ['begun in a folder of it', CHECK, () => join(folder, 'packages', 'a'), 'packages/a'],
    ['the folder, by its whole path', undefined, () => root, ''],
    ['another folder', `cd ../other && ${CHECK}`, () => folder, undefined],
    ['another folder behind a link', `cd link && ${CHECK}`, () => folder, undefined],
    ['the one above it', CHECK, () => root, undefined],
    ['one that begins with the same name', CHECK, () => `${folder}-2`, undefined]
  ])('says where it ran: %s', async (_name, command, cwd, dir) => {
    make({ fingerprint: async () => ({ tree: 'A' }) })
    await hook('PreToolUse', command ?? `cd ${folder} && ${CHECK}`, { cwd: cwd() })
    const [look] = await vi.waitFor(async () => {
      const all = await seen()
      expect(all).toHaveLength(1)
      return all
    })
    // Of a place that is none of the ticket's, a look would say nothing.
    expect(look).toMatchObject({ when: 'start', ...(dir !== undefined && { tree: 'A' }) })
    expect(look?.kind === 'code-seen' ? look.dir : 'none').toBe(dir)
  })

  it('takes no look, before or after, where the app does not see the code, and says why', async () => {
    const run = async (command: string, cwd = folder): Promise<void> => {
      await hook('PreToolUse', command, { cwd })
      await hook('PostToolUse', command, { cwd })
    }
    await mkdir(join(folder, '.claude', 'worktrees', 'agent-1'), { recursive: true })
    await mkdir(join(folder, 'tmp', 'clone'), { recursive: true })
    await run(`cd tmp/clone && ${CHECK}`)
    await run(`${CHECK} --root tmp/clone`)
    await run(CHECK, join(folder, '.claude', 'worktrees', 'agent-1'))
    await new Promise((r) => setTimeout(r, 30))
    expect(looks).toEqual([])
    const all = await seen()
    expect(all).toMatchObject([{ doubt: 'ignored' }, { doubt: 'ignored', dir: '' }, { doubt: 'helperTree' }])
    for (const i of [0, 2]) expect(all[i]).not.toHaveProperty('dir')
  })

  it('notes when another command ran than the one it began with', async () => {
    make({ fingerprint: async () => ({ tree: 'A' }) })
    await hook('PreToolUse', CHECK)
    await hook('PostToolUse', `${CHECK} | tail`)
    await vi.waitFor(async () => expect((await log()).find((e) => e.kind === 'tool-end')).toMatchObject({ isOther: true }))
  })
})

describe('the code as it is now', () => {
  it('is a look that begins after the question, one for all who ask meanwhile', async () => {
    const first = watch.look('T')
    await vi.waitFor(() => expect(looks).toHaveLength(1))
    const second = watch.look('T')
    const third = watch.look('T')
    looks[0]?.end({ tree: 'A' })
    expect(await first).toMatchObject({ tree: 'A' })
    await vi.waitFor(() => expect(looks).toHaveLength(2))
    looks[1]?.end({ tree: 'B' })
    expect(await second).toMatchObject({ tree: 'B' })
    expect(await third).toEqual(await second)
    expect(looks).toHaveLength(2)
  })
  it('says why there is none', async () => {
    make({ fingerprint: async () => ({ problem: 'slow' }) })
    expect(await watch.look('T')).toMatchObject({ problem: 'slow' })
    make({ ticket: async () => ({}) })
    expect(await watch.look('T')).toMatchObject({ problem: 'no-folder' })
    // Of a session that was taken over in a folder without a repo: git has nothing to say there, and it may be a very large one.
    make({ ticket: async () => ({ worktreePath: folder, takenOver: { at: 1, folder, place: 'none' } }) })
    expect(await watch.look('T')).toMatchObject({ problem: 'no-folder' })
    expect(looks).toHaveLength(0)
  })
})

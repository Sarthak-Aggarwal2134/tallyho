// Claude Code's own list of its sessions: how it is asked for, what counts as one, and what is said when it cannot be read.
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { createSessionLister, OTHER_FORM, readSessionList, type SessionList } from '../../src/main/claude/sessionList'
import { createOpenElsewhere, isProcess, openWords, unknownWords } from '../../src/main/sessions/openElsewhere'

const A = '22222222-2222-4222-8222-222222222222'
const B = '33333333-3333-4333-8333-333333333333'
/** As 2.1.358 printed one on 28 December 2026, with invented words. */
const one = { pid: 4711, cwd: '/work/web-shop', kind: 'interactive', startedAt: 1_798_400_000_000, sessionId: A, name: 'faster checkout', status: 'busy' }
/** As its page has one in the background whose process is over. */
const behind = { cwd: '/work/api', kind: 'background', startedAt: 1_798_400_000_000, id: '7c5dcf5d', state: 'blocked', sessionId: B, name: 'tidy the tests' }

describe('what counts as a session', () => {
  it('is each entry with an id, at work, at rest or waiting, and what is new in one is left aside', () => {
    expect(readSessionList(JSON.stringify([one, { ...behind, more: { of: 'tomorrow' } }, { ...one, sessionId: B, status: 'waiting', waitingFor: 'input needed' }, { ...one, sessionId: B, status: 'dreaming', name: 7 }]))).toEqual({
      ok: true,
      isWhole: true,
      unnamed: [],
      sessions: [
        { sessionId: A, cwd: '/work/web-shop', kind: 'interactive', startedAt: one.startedAt, name: 'faster checkout', pid: 4711, status: 'busy' },
        { sessionId: B, cwd: '/work/api', kind: 'background', startedAt: one.startedAt, name: 'tidy the tests', id: '7c5dcf5d' },
        { sessionId: B, cwd: '/work/web-shop', kind: 'interactive', startedAt: one.startedAt, name: 'faster checkout', pid: 4711, status: 'waiting' },
        { sessionId: B, cwd: '/work/web-shop', kind: 'interactive', startedAt: one.startedAt, pid: 4711 }
      ]
    })
    expect(readSessionList('[]')).toEqual({ ok: true, isWhole: true, sessions: [], unnamed: [] })
  })
  it('is none that has no id yet, as nobody could take it up; but where it works is known', () => {
    const young: Partial<typeof one> = { ...one }
    delete young.sessionId
    expect(readSessionList(JSON.stringify([young]))).toEqual({ ok: true, isWhole: true, sessions: [], unnamed: [{ cwd: '/work/web-shop', pid: 4711 }] })
  })
  it('one that cannot be read is known to be missing: an id that is none, a folder that is no path, a process that is no number', () => {
    for (const bad of [{ ...one, sessionId: '--resume' }, { ...one, cwd: 'web-shop' }, { ...one, pid: 'x' }, { ...one, kind: 'cloud' }, 'text', null]) expect(readSessionList(JSON.stringify([behind, bad]))).toMatchObject({ ok: true, isWhole: false, sessions: [{ sessionId: B }] })
  })
  it('is another form when none can be read, or it is no list', () => {
    for (const other of ['', 'No sessions', '{"sessions":[]}', '[{"x":1}]', 'null']) expect(readSessionList(other), other).toEqual({ ok: false, reason: OTHER_FORM })
  })
})

describe('asking for it', () => {
  let root: string
  let file: string
  const says = (s: object): Promise<void> => writeFile(file, JSON.stringify(s))
  const lister = (binary: string | null = join(root, 'claude'), version = '2.1.358') => createSessionLister({ claude: async () => ({ binary, caps: detectCapabilities(version) }), cwd: join(root, 'runs'), env: { ...process.env, FAKE_AGENTS: file, TD_TOKEN: 'secret', TD_PORT: '41990', CLAUDE_CODE_SESSION_ID: 'x' } })
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'td-list-')))
    file = join(root, 'says.json')
    await writeFile(join(root, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dirname, '../fake-claude/fake-claude-agents.mjs')}' "$@"\n`)
    await chmod(join(root, 'claude'), 0o755)
  })
  afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

  it('runs that one command, in a folder of the app, without the token of a session', async () => {
    await says({ list: [one] })
    expect(await lister()(20_000)).toMatchObject({ ok: true, sessions: [{ sessionId: A }] })
    const { runs } = JSON.parse(await readFile(file, 'utf8')) as { runs: Array<{ argv: string[]; cwd: string; env: string[] }> }
    expect(runs.map(({ argv, cwd }) => [argv, cwd])).toEqual([[['agents', '--json'], join(root, 'runs')]])
    for (const name of ['TD_TOKEN', 'TD_PORT', 'CLAUDE_CODE_SESSION_ID']) expect(runs[0]!.env).not.toContain(name)
  })

  it('is one question for all who ask at the same moment, each with its own limit, and a new one later', async () => {
    await says({ list: [one], slow: 900 })
    const list = lister()
    const [first, second, late] = await Promise.all([list(20_000), list(20_000), list(200)])
    expect([first, second]).toEqual([expect.objectContaining({ ok: true }), first])
    expect(late).toEqual({ ok: false, reason: 'Claude Code did not answer in time.' })
    const runs = async (): Promise<number> => ((JSON.parse(await readFile(file, 'utf8')) as { runs: unknown[] }).runs.length)
    expect(await runs()).toBe(1)
    // One that has gone on for a while says nothing of what happened since.
    const slow = list(20_000)
    await new Promise((r) => setTimeout(r, 700))
    await Promise.all([slow, list(20_000)])
    expect(await runs()).toBe(3)
  })

  it('says why it could not, in words of the app alone, and writes nothing of it into a log', async () => {
    const logs = (['log', 'warn', 'error'] as const).map((how) => vi.spyOn(console, how))
    await says({ old: true })
    expect(await lister()(20_000)).toEqual({ ok: false, reason: 'Claude Code could not list its sessions.' })
    await says({ list: 'Welcome to secret-project' })
    expect(await lister()(20_000)).toEqual({ ok: false, reason: OTHER_FORM })
    expect(await lister(null)(20_000)).toEqual({ ok: false, reason: 'Claude Code is not installed.', hasNoList: true })
    expect(await lister(join(root, 'nowhere'))(20_000)).toMatchObject({ ok: false })
    for (const log of logs) expect(log).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  it('is not asked of a version with which that was never tried: nobody knows what it would take the words for', async () => {
    await says({ list: [one] })
    expect(await lister(undefined, '2.1.357')(20_000)).toEqual({ ok: false, reason: 'Claude Code cannot list its sessions before version 2.1.358.', hasNoList: true })
    expect(await createSessionLister({ claude: async () => ({ binary: join(root, 'claude'), caps: null }), cwd: root })(20_000)).toEqual({ ok: false, reason: 'Claude Code cannot list its sessions before version 2.1.358.' })
    expect(JSON.parse(await readFile(file, 'utf8'))).not.toHaveProperty('runs')
  })

  it('waits no longer than it may, also when the program itself is not found in that time', async () => {
    await says({ list: [], slow: 60_000 })
    const began = performance.now()
    expect(await lister()(700)).toEqual({ ok: false, reason: 'Claude Code did not answer in time.' })
    expect(await createSessionLister({ claude: () => new Promise(() => undefined), cwd: root })(300)).toEqual({ ok: false, reason: 'Claude Code did not answer in time.' })
    expect(performance.now() - began).toBeLessThan(3000)
  })
})

describe('whether a conversation is open somewhere else', () => {
  const list = (sessions: object[], isWhole = true, unnamed: Array<{ cwd: string; pid?: number }> = []): SessionList => ({ ok: true, sessions: sessions as never, isWhole, unnamed })
  const ask = (its: SessionList, { alive = [4711], own = [] as number[] } = {}) => {
    const limits: number[] = []
    const look = createOpenElsewhere({ list: async (ms) => (limits.push(ms), its), isThere: (pid) => alive.includes(pid) })
    return look({ sessionId: A, folder: '/work/web-shop' }, (pid) => own.includes(pid)).then((r) => [r, limits] as const)
  }
  const BEGUN = { is: 'unknown', reason: 'A session has just begun in this folder, and does not say yet which conversation it has.' }
  const [isOne, isBehind] = [{ sessionId: A, kind: 'interactive', pid: 4711 }, { sessionId: A, kind: 'background', id: '7c5dcf5d' }]

  it('is asked with a limit of two seconds', async () => expect((await ask(list([])))[1]).toEqual([2000]))
  it.each([
    ['a process that lives', list([isOne]), {}, { is: 'open', kind: 'interactive' }],
    ['one that is over', list([isOne]), { alive: [] }, { is: 'free' }],
    ['the last one of this very ticket', list([isOne]), { own: [4711] }, { is: 'free' }],
    ['one in the background without a process', list([isBehind]), {}, { is: 'open', kind: 'background', id: '7c5dcf5d' }],
    ['two, of which one is over', list([{ ...isOne, pid: 1 }, isOne]), {}, { is: 'open', kind: 'interactive' }],
    ['another conversation', list([{ ...isOne, sessionId: B }]), {}, { is: 'free' }],
    ['another one, beside what cannot be read', list([{ ...isOne, sessionId: B }], false), {}, { is: 'unknown', reason: expect.any(String) as string }],
    ['this one, beside what cannot be read', list([isOne], false), {}, { is: 'open', kind: 'interactive' }],
    ['one that has just begun in the same folder', list([], true, [{ cwd: '/work/web-shop', pid: 4711 }]), {}, BEGUN],
    ['one that has just begun below it', list([], true, [{ cwd: '/work/web-shop/web', pid: 4711 }]), {}, BEGUN],
    ['one that has just begun elsewhere', list([], true, [{ cwd: '/work/web-shop-2', pid: 4711 }]), {}, { is: 'free' }],
    ['one that had just begun and is over', list([], true, [{ cwd: '/work/web-shop', pid: 4711 }]), { alive: [] }, { is: 'free' }],
    ['this one, beside one that has just begun', list([isOne], true, [{ cwd: '/work/web-shop', pid: 4711 }]), {}, { is: 'open', kind: 'interactive' }],
    ['a list that did not come', { ok: false, reason: 'Late.' } as SessionList, {}, { is: 'unknown', reason: 'Late.' }]
  ])('%s', async (_what, its, o, expected) => expect((await ask(its, o))[0]).toEqual(expected))

  it('a process is only asked whether it is there', () => {
    expect(isProcess(process.pid)).toBe(true)
    expect(isProcess(2 ** 22 + 1)).toBe(false)
    const kill = vi.spyOn(process, 'kill')
    isProcess(process.pid)
    expect(kill.mock.calls).toEqual([[process.pid, 0]])
    kill.mockRestore()
  })
  it('the words of a Resume name who could not say it, and nothing that is not there', () => {
    for (const { reason } of [readSessionList('x'), { reason: BEGUN.reason }] as Array<{ reason: string }>) expect(unknownWords(reason)).toMatch(/^Nobody can tell whether this conversation is still open in another terminal\. (Claude Code|A session)\b.*\. If you have closed it there, press Resume again\.$/)
    expect(unknownWords(OTHER_FORM)).not.toMatch(/look again|\. Its? /i)
  })
  it('the words name a line to run only with an id that is one word', () => {
    expect(openWords({ kind: 'interactive' })).toBe('Still open in another terminal. Close it there, then press Resume.')
    expect(readSessionList(JSON.stringify([{ ...behind, id: 'x; rm -rf ~' }]))).toMatchObject({ sessions: [{ sessionId: B }] })
    expect(JSON.stringify(readSessionList(JSON.stringify([{ ...behind, id: 'x; rm -rf ~' }])))).not.toContain('rm -rf')
  })
})

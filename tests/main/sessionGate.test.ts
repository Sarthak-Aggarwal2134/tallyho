// The prefill queue and its gate, driven through the PtyFactory seam: a scripted fake pty and fake timers, so nothing
// here spawns a process or waits on a real clock. resume() is the seam: without a repo copy it needs no git.
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as realWait } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import { FOLDER_GONE, START_CANCELLED, type StartProblem } from '@shared/ipc'
import { ASK_PLAN_PROMPT, PLAN_NOTICE } from '@shared/planRequest'
import type { Ticket } from '@shared/ticket'
import type { Capabilities } from '../../src/main/claude/capabilities'
import { createSessionManager, startingMessage, type PtyLike, type SessionManager, type SessionManagerDeps } from '../../src/main/sessions/sessionManager'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import recorded from '../fixtures/terminal/trust-question.json'
import { seeded } from '../shared/random'

const PASTE = '\x1b[200~'
const ON = '\x1b[?2004h'
const OFF = '\x1b[?2004l'
const TRUST = 'Do you trust this folder?\r\n❯ 1. Yes, proceed\r\n  2. No, exit\r\n'
const TO_RESUME = 'Resume this conversation?\r\n❯ Resume from summary (instant, recommended)\r\n  Resume full session as-is\r\n'
/** The screen as Claude Code really draws it, with its prompt at the end. */
const SCREEN = (recorded.plain as Array<{ out?: string }>).slice(-2).map((p) => p.out!)
const S1 = '11111111-1111-4111-8111-111111111111'
const S2 = '22222222-2222-4222-8222-222222222222'
const DELAY = 100
const GIVE_UP = 5000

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
  extendedHookEvents: true,
  noSessionPersistence: true,
  outputStyleSetting: false,
  attributionSetting: false, loadSettings: false,
  planHook: false,
  sideChat: false,
  sessionList: false,
  memoryHooks: false
}

/** A pty that prints what the test tells it to and records every write. */
function scriptedPty() {
  const data: Array<(d: string) => void> = []
  const exits: Array<(e: { exitCode: number }) => void> = []
  const writes: string[] = []
  const sizes: string[] = []
  /** node-pty has closed its file, a moment before it tells of the end. */
  const isClosed = { value: false }
  const state = { alive: true, killed: false }
  const pty: PtyLike = {
    pid: 4242,
    onData: (cb) => void data.push(cb),
    onExit: (cb) => void exits.push(cb),
    write: (d) => void writes.push(d),
    resize: (c, r) => {
      if (isClosed.value) throw new Error('ioctl(2) failed, EBADF')
      sizes.push(`${c}x${r}`)
    },
    kill: () => {
      state.killed = true
      // SIGHUP, as pty.ts reports it.
      exit(129)
    }
  }
  function exit(code: number): void {
    if (!state.alive) return
    state.alive = false
    for (const cb of exits) cb({ exitCode: code })
  }
  return {
    pty,
    state,
    writes,
    /** Each size that it was told. */
    sizes,
    isClosed,
    print: (chunk: string) => data.forEach((cb) => cb(chunk)),
    exit,
    pastes: () => writes.filter((w) => w.startsWith(PASTE))
  }
}

let root: string
let store: TicketStore
let term: ReturnType<typeof scriptedPty>
let spawned: Array<{ file: string; args: string[]; cwd: string }>
let manager: SessionManager
let notices: string[]
let failures: Array<[string, StartProblem]>
let changed: Ticket[]
let registered: Array<[string, ...unknown[]]>
let revoked: string[]

const ticket: Ticket = {
  id: 't1',
  source: 'manual',
  key: 'TD-1',
  title: 'Fix it',
  sessionId: S1,
  createdAt: 1,
  updatedAt: 1,
  done: false
}

function make(extra: Partial<SessionManagerDeps> = {}): SessionManager {
  const m = createSessionManager({
    store,
    pty: (file, args, opts) => {
      spawned.push({ file, args, cwd: opts.cwd })
      term = scriptedPty()
      return term.pty
    },
    claudeBinary: async () => '/bin/claude',
    caps: async () => caps,
    server: {
      port: 1,
      registerSession: (token: string, ...rest: unknown[]) => void registered.push([token, ...rest]),
      revokeSession: (token: string) => void revoked.push(token)
    },
    pluginDir: join(root, 'plugin'),
    promptsDir: join(root, 'prompts'),
    now: () => 1000,
    prefillDelayMs: DELAY,
    prefillGiveUpMs: GIVE_UP,
    ...extra
  })
  m.onNotice((id, message) => notices.push(`${id}: ${message}`))
  m.onStartFailed((id, problem) => failures.push([id, problem]))
  m.onTicketChanged((t) => changed.push(t))
  return m
}

/** Resumes t1 on a scripted pty, with only setTimeout and clearTimeout faked. */
async function resumed(extra: Partial<SessionManagerDeps> = {}): Promise<void> {
  manager = make(extra)
  await manager.resume('t1')
}

const tick = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-gate-'))
  const wt = join(root, 'wt')
  await mkdir(wt)
  store = createTicketStore(join(root, 'data'))
  await store.upsert({ ...ticket, worktreePath: wt, startMode: 'no-copy' })
  spawned = []
  notices = []
  failures = []
  changed = []
  registered = []
  revoked = []
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(async () => {
  manager?.stopAll()
  vi.useRealTimers()
  // What an exit writes to the ticket may still be queued; it must not meet the folder being deleted.
  await store.update('t1', (t) => t).catch(() => undefined)
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

describe('a session that is up', () => {
  const heard = (): { is: boolean | undefined } => {
    const answer: { is: boolean | undefined } = { is: undefined }
    void manager.whenUp('t1').then((isUp) => void (answer.is = isUp))
    return answer
  }

  it('has its prompt for a while; one who asks after that hears it at once', async () => {
    await resumed()
    const answer = heard()
    term.print(`> ${ON}`)
    await tick(DELAY - 1)
    expect(answer.is).toBeUndefined()
    await tick(1)
    expect(answer.is).toBe(true)
    expect(await manager.whenUp('t1')).toBe(true)
  })

  it('is not up while it asks whether to trust the folder, however long that takes', async () => {
    await resumed()
    const answer = heard()
    term.print(`${ON}Do you trust this folder? No, exit`)
    await tick(GIVE_UP * 3)
    expect(answer.is).toBeUndefined()
    manager.write('t1', '\r')
    term.print('> ')
    await tick(DELAY * 2)
    expect(answer.is).toBe(true)
  })

  it('will not be once it has ended, and none that does not run is', async () => {
    await resumed()
    const answer = heard()
    term.exit(1)
    await tick(0)
    expect(answer.is).toBe(false)
    expect(await manager.whenUp('t1')).toBe(false)
  })
})

describe('the request for a plan', () => {
  const PLANS = { caps: async () => ({ ...caps, planHook: true }) }
  const ask = (): string => manager.askPlan('t1', ASK_PLAN_PROMPT)

  it('is a command, and reaches the terminal letter for letter at the beginning of the prompt, without Enter', async () => {
    await resumed(PLANS)
    expect(ask()).toBe('ok')
    // Once is enough.
    expect(ask()).toBe('ok')
    term.print(ON)
    await tick(DELAY * 3)
    expect(ASK_PLAN_PROMPT).toMatch(/^\/plan \S/)
    expect(term.pastes()).toEqual([`${PASTE}${ASK_PLAN_PROMPT}\x1b[201~`])
    // It stands there now, and a second one would be a part of the first.
    expect(ask()).toBe('text-in-prompt')
    manager.write('t1', '\r')
    // Until Claude Code tells of it, that Enter can have done anything.
    expect(ask()).toBe('text-in-prompt')
    void manager.followSession('t1', { kind: 'prompt', at: 1, sessionId: S1, text: ASK_PLAN_PROMPT, fromHelper: false })
    expect(ask()).toBe('ok')
  })

  describe('is typed only into a prompt that is empty for certain', () => {
    let at = 1000
    const type = (...keys: string[]): void => keys.forEach((k) => manager.write('t1', k))
    const told = (text: string): void => void manager.followSession('t1', { kind: 'prompt', at, sessionId: S1, text, fromHelper: false })
    async function ready(): Promise<void> {
      at = 1000
      await resumed({ ...PLANS, now: () => at })
      term.print(ON)
      await tick(DELAY * 3)
    }

    it.each([
      ['a file picked from the list with Enter', [...'look at @src', '\r']],
      ['two words, then Ctrl+W', [...'fix the login', '\x17']],
      ['two words, then Option+Backspace', [...'fix the login', '\x1b\x7f']],
      ['the prompt before, with Up', ['\x1b[A']],
      ['the suggestion, with Tab', ['\t']],
      ['an image from the clipboard', ['\x16']],
      ['a digit alone', ['4']],
      ['a letter that was taken back', ['a', '\x7f']]
    ])('not after %s', async (_name, keys) => {
      await ready()
      type(...keys)
      expect(ask()).toBe('text-in-prompt')
      await tick(DELAY * 5)
      expect(term.pastes()).toEqual([])
      // What the refusal says that helps.
      at += 5000
      type('\x03')
      expect(ask()).toBe('ok')
    })

    it('never twice: one Backspace on the first one proves nothing', async () => {
      await ready()
      ask()
      await tick(DELAY * 3)
      type('\x7f')
      expect(ask()).toBe('text-in-prompt')
      await tick(DELAY * 5)
      expect(term.pastes()).toHaveLength(1)
    })

    it('after a message of the user that Claude Code told of, and not behind what was typed since', async () => {
      await ready()
      type(...'fix teh', '\x7f', '\x7f', 'he login', '\r')
      told('fix the login')
      expect(ask()).toBe('ok')
      await ready()
      type('go', '\r', 'and')
      told('go')
      expect(ask()).toBe('text-in-prompt')
    })

    it('is given up when a key came before it was typed, also one that writes no letter', async () => {
      await ready()
      expect(ask()).toBe('ok')
      type('\x1b[A')
      await tick(DELAY * 4)
      expect([term.pastes(), notices]).toEqual([[], [`t1: ${PLAN_NOTICE.textInPrompt}`]])
    })
  })

  describe('has nothing typed behind it while it may stand there', () => {
    const others = (): unknown[] => [
      manager.prefill('t1', 'a summary please', 'refresh'),
      manager.prefill('t1', 'the tests please', 'tests'),
      manager.paste('t1', 'my comments'),
      manager.pasteCommand('t1', '/model opus'),
      manager.inTheWay('t1')
    ]
    const REFUSED = ['text-in-prompt', 'text-in-prompt', 'text-in-prompt']

    it('neither while it waits, nor once it stands there, nor when a key made that uncertain', async () => {
      await resumed(PLANS)
      ask()
      expect(others()).toEqual([...REFUSED, 'not-ready', 'paste'])
      term.print(ON)
      await tick(DELAY * 3)
      expect(others()).toEqual([...REFUSED, 'text-in-prompt', 'text'])
      manager.write('t1', '\x7f')
      expect(others()).toEqual([...REFUSED, 'text-in-prompt', 'text'])
      await tick(DELAY * 5)
      expect(term.pastes()).toHaveLength(1)
    })

    it('but it is once the plan was asked for, and once Ctrl+S has put it aside, until that brings it back', async () => {
      await resumed(PLANS)
      term.print(ON)
      await tick(DELAY * 3)
      ask()
      await tick(DELAY * 3)
      manager.write('t1', '\x13')
      expect(manager.inTheWay('t1')).toBeUndefined()
      manager.write('t1', '\x13')
      expect(manager.inTheWay('t1')).toBe('text')
      manager.write('t1', '\x03')
      expect(manager.inTheWay('t1')).toBeUndefined()
      ask()
      await tick(DELAY * 3)
      manager.write('t1', '\r')
      expect(manager.inTheWay('t1')).toBe('text')
      void manager.followSession('t1', { kind: 'prompt', at: 1, sessionId: S1, text: ASK_PLAN_PROMPT, fromHelper: false })
      void manager.followSession('t1', { kind: 'turn-stop', at: 2, sessionId: S1, backgroundTasks: [] })
      manager.write('t1', '\x03')
      expect(manager.prefill('t1', 'a summary please', 'refresh')).toBe('ok')
    })

    it('and it waits behind nothing: a request that waits already keeps it out', async () => {
      await resumed(PLANS)
      manager.prefill('t1', 'a summary please', 'refresh')
      expect(ask()).toBe('text-in-prompt')
    })
  })

  it("is refused behind what was typed, and behind a draft of the app's that waits", async () => {
    await resumed(PLANS)
    manager.prefill('t1', 'refresh please', 'refresh')
    expect(ask()).toBe('text-in-prompt')
    term.print(ON)
    await tick(DELAY * 3)
    manager.write('t1', '\r')
    manager.write('t1', 'hello')
    expect(ask()).toBe('text-in-prompt')
    expect(term.pastes()).toHaveLength(1)
  })

  it('is given up, and that is said, when text has come before it could be typed', async () => {
    await resumed(PLANS)
    ask()
    term.print(ON)
    await tick(DELAY / 2)
    manager.write('t1', 'hello')
    await tick(DELAY * 4)
    expect(term.pastes()).toEqual([])
    expect(notices).toEqual([`t1: ${PLAN_NOTICE.textInPrompt}`])
    expect(manager.prefillPending('t1')).toBe(false)
  })

  it('is refused by a session whose plugin has no hook for plans: the app would hear of none', async () => {
    await resumed()
    expect([ask(), manager.hearsPlans('t1')]).toEqual(['no-hook', false])
  })
})

describe('the prefill queue (R9)', () => {
  it('pastes once bracketed paste is on and the output has been quiet for the delay, never with \\r', async () => {
    await resumed()
    manager.prefill('t1', 'hello\r\nworld')
    term.print(`> ${ON}`)
    await tick(DELAY - 1)
    expect(term.pastes()).toEqual([])
    await tick(1)
    expect(term.pastes()).toEqual([`${PASTE}hello\nworld\x1b[201~`])
    expect(manager.prefillPending('t1')).toBe(false)
  })

  it('waits for quiet: output keeps restarting the delay', async () => {
    await resumed()
    term.print(ON)
    manager.prefill('t1', 'hello')
    for (let i = 0; i < 5; i++) {
      await tick(DELAY - 10)
      term.print('.')
    }
    expect(term.pastes()).toEqual([])
    await tick(DELAY)
    expect(term.pastes()).toHaveLength(1)
  })

  it('a program that only asks the terminal something is quiet: in iTerm Claude Code asks for the cursor five times a second', async () => {
    await resumed()
    term.print(ON)
    manager.prefill('t1', 'hello', 'refresh')
    for (let i = 0; i < 8; i++) {
      term.print('\x1b[?6n')
      await tick(DELAY / 5)
    }
    expect(term.pastes()).toHaveLength(1)
  })

  it('never pastes without bracketed paste, and gives up with a notice per kind', async () => {
    await resumed()
    term.print('> ')
    manager.prefill('t1', 'ticket text')
    await tick(GIVE_UP / 2)
    manager.prefill('t1', 'refresh please', 'refresh')
    await tick(GIVE_UP / 2)
    expect(notices).toEqual(["t1: Couldn't prefill the ticket"])
    expect(manager.prefillPending('t1')).toBe(true)
    await tick(GIVE_UP / 2)
    expect(notices[1]).toBe("t1: Couldn't type into Claude Code. Type your request in the terminal.")
    expect(manager.prefillPending('t1')).toBe(false)
    expect(term.pastes()).toEqual([])
  })

  describe("the person's own long paste, which arrives in pieces", () => {
    const END = '\x1b[201~'
    const TICKET = `${PASTE}ticket${END}`

    it('is never cut in two by a queued one, which follows once it is over', async () => {
      await resumed()
      term.print(ON)
      manager.prefill('t1', 'ticket')
      manager.write('t1', `${PASTE}one `)
      await tick(DELAY * 3)
      term.print('.')
      await tick(DELAY * 3)
      manager.write('t1', 'two ')
      await tick(DELAY * 3)
      expect(term.writes).toEqual([`${PASTE}one `, 'two '])
      // Nothing is printed after it: its end alone lets the queue go on.
      manager.write('t1', `three${END}`)
      await tick(DELAY)
      expect(term.writes).toEqual([`${PASTE}one `, 'two ', `three${END}`, TICKET])
    })

    it('is recognised when a piece ends inside one of its markers', async () => {
      for (let cut = 1; cut < PASTE.length; cut++) {
        await resumed()
        term.print(ON)
        manager.prefill('t1', 'ticket')
        const pieces = [PASTE.slice(0, cut), `${PASTE.slice(cut)}text${END.slice(0, cut)}`, END.slice(cut)]
        manager.write('t1', pieces[0]!)
        manager.write('t1', pieces[1]!)
        await tick(DELAY * 3)
        expect(term.writes).toEqual(pieces.slice(0, 2))
        manager.write('t1', pieces[2]!)
        await tick(DELAY)
        expect(term.writes).toEqual([...pieces, TICKET])
        manager.stop('t1')
      }
    })

    it('whose end never comes holds the queue no longer than a queued paste waits', async () => {
      await resumed()
      term.print(ON)
      manager.prefill('t1', 'ticket')
      manager.write('t1', `${PASTE}one `)
      await tick(GIVE_UP / 2)
      manager.prefill('t1', 'refresh', 'refresh')
      await tick(GIVE_UP / 2 + DELAY)
      expect(notices).toEqual(["t1: Couldn't prefill the ticket"])
      expect(term.writes).toEqual([`${PASTE}one `, `${PASTE}refresh${END}`])
    })

    it('at the trust dialog is no answer to it; after the answer, new output comes first', async () => {
      await resumed()
      manager.prefill('t1', 'ticket')
      term.print(ON + TRUST)
      await tick(DELAY * 3)
      const pieces = [`${PASTE}one `, 'two ', `three${END}`]
      for (const piece of pieces) {
        manager.write('t1', piece)
        await tick(DELAY * 3)
      }
      term.print('.')
      await tick(DELAY * 3)
      expect(term.writes).toEqual(pieces)
      manager.write('t1', '\r')
      await tick(DELAY * 3)
      expect(term.writes).toEqual([...pieces, '\r'])
      term.print('> ')
      await tick(DELAY)
      expect(term.writes).toEqual([...pieces, '\r', TICKET])
    })

    it('that fits in one piece holds nothing up', async () => {
      await resumed()
      term.print(ON)
      manager.prefill('t1', 'ticket')
      manager.write('t1', `${PASTE}short${END}`)
      await tick(DELAY)
      expect(term.writes).toEqual([`${PASTE}short${END}`, TICKET])
    })
  })

  it('pastes queued entries in order, each after its own quiet period', async () => {
    await resumed()
    term.print(ON)
    manager.prefill('t1', 'first')
    manager.prefill('t1', 'second', 'refresh')
    await tick(DELAY)
    expect(term.pastes()).toEqual([`${PASTE}first\x1b[201~`])
    await tick(DELAY)
    expect(term.pastes()).toEqual([`${PASTE}first\x1b[201~`, `${PASTE}second\x1b[201~`])
  })

  it.each(['tests', 'test-plan'] as const)('the request of the kind "%s" is typed once, from whichever window it comes, until it was sent', async (kind) => {
    await resumed()
    const ask = (): string => manager.prefill('t1', `the words of ${kind}`, kind)
    expect([ask(), ask()]).toEqual(['ok', 'ok'])
    term.print(ON)
    await tick(DELAY * 5)
    expect(term.pastes()).toEqual([`${PASTE}the words of ${kind}\x1b[201~`])
    // It stands there now. A second one would go as a part of it.
    expect(ask()).toBe('text-in-prompt')
    manager.write('t1', '\r')
    void manager.followSession('t1', { kind: 'prompt', at: 1, sessionId: S1, text: `the words of ${kind}`, fromHelper: false })
    expect(ask()).toBe('ok')
    await tick(DELAY * 5)
    expect(term.pastes()).toHaveLength(2)
  })

  it('two requests for a summary that wait are one, and that for the runs is told of in words of its own', async () => {
    await resumed()
    manager.prefill('t1', 'refresh please', 'refresh')
    manager.prefill('t1', 'run the rest', 'tests')
    manager.prefill('t1', 'refresh please', 'refresh')
    term.print(ON)
    await tick(DELAY * 5)
    expect(term.pastes()).toEqual([`${PASTE}refresh please\x1b[201~`, `${PASTE}run the rest\x1b[201~`])
    manager.write('t1', '\r')
    void manager.followSession('t1', { kind: 'prompt', at: 1, sessionId: S1, text: 'refresh pleaserun the rest', fromHelper: false })
    term.print(OFF)
    expect(manager.prefill('t1', 'run the rest', 'tests')).toBe('ok')
    await tick(GIVE_UP)
    manager.prefill('t1', 'write a test plan', 'test-plan')
    await tick(GIVE_UP)
    expect(notices).toEqual(["t1: Couldn't type the request to run what is left. Ask for it again once Claude Code is ready.", "t1: Couldn't type the request for a test plan. Ask for it again once Claude Code is ready."])
  })

  it('a sleep does not use up the time in which a paste waits: it goes in once the Mac is awake', async () => {
    let at = 1000
    await resumed({ now: () => at })
    term.print(ON)
    manager.prefill('t1', 'hello')
    const dropped = manager.pasteWhenReady('t1', '/a/b')
    // The Mac wakes up, and all timers are due before anything else happens.
    at += 3_600_000
    vi.advanceTimersByTime(GIVE_UP)
    await tick(DELAY * 2)
    expect([term.pastes(), await dropped, notices]).toEqual([[`${PASTE}/a/b\x1b[201~`, `${PASTE}hello\x1b[201~`], 'ok', []])
    // One that nothing opens the gate for is given up all the same.
    term.print(OFF)
    manager.prefill('t1', 'late')
    at += 3_600_000
    vi.advanceTimersByTime(GIVE_UP)
    await tick(GIVE_UP)
    expect(notices).toEqual(["t1: Couldn't prefill the ticket"])
  })

  it('output that is read just as the wait ends delays it, and nothing more has to come for it to go on', async () => {
    await resumed()
    term.print(ON)
    manager.prefill('t1', 'hello')
    const dropped = manager.pasteWhenReady('t1', '/a/b')
    // The time is up for both waits, and in the same turn one last line is read. Then Claude Code is quiet for good.
    vi.advanceTimersByTime(DELAY)
    term.print('one more line')
    await tick(DELAY * 3)
    expect([await dropped, term.pastes()]).toEqual(['ok', [`${PASTE}/a/b\x1b[201~`, `${PASTE}hello\x1b[201~`]])
  })

  it('a clock that is set back holds nothing up', async () => {
    let at = 3_600_000
    await resumed({ now: () => at })
    term.print(`> ${ON}`)
    await tick(DELAY * 2)
    at -= 3_000_000
    manager.prefill('t1', 'refresh please', 'refresh')
    await tick(DELAY)
    expect([term.pastes(), notices]).toEqual([[`${PASTE}refresh please\x1b[201~`], []])
  })

  it('stop() clears the pending prefill: nothing is written afterwards', async () => {
    await resumed()
    term.print(ON)
    manager.prefill('t1', 'hello')
    manager.stop('t1')
    await tick(GIVE_UP * 2)
    expect(term.writes).toEqual([])
    expect(notices).toEqual([])
  })
})

describe('the trust dialog holds every paste until the user answers (R4, I4)', () => {
  async function dialogUp(): Promise<void> {
    await resumed()
    term.print(`${TRUST}${ON}`)
    manager.prefill('t1', 'TD-1 ticket text')
    await tick(DELAY * 10)
    expect(term.pastes()).toEqual([])
  }

  it('pastes only after a real answer and new output, then the quiet period', async () => {
    await dialogUp()
    manager.write('t1', '\r')
    await tick(DELAY * 10)
    expect(term.pastes()).toEqual([])
    term.print(`\x1b[2J> ${ON}`)
    await tick(DELAY)
    expect(term.pastes()).toEqual([`${PASTE}TD-1 ticket text\x1b[201~`])
  })

  it.each([
    ['focus in', '\x1b[I'],
    ['DA1 reply', '\x1b[?1;2c'],
    ['DA2 reply', '\x1b[>0;276;0c'],
    ['cursor position report', '\x1b[12;1R'],
    ['SGR mouse click', '\x1b[<0;10;5M\x1b[<0;10;5m'],
    ['XTVERSION reply', '\x1bP>|xterm.js(6.0.0)\x1b\\'],
    ['arrow key in application mode (SS3)', '\x1bOB']
  ])('a %s from the terminal is not the answer', async (_n, reply) => {
    await dialogUp()
    manager.write('t1', reply)
    term.print(`more output ${ON}`)
    await tick(DELAY * 10)
    expect(term.pastes()).toEqual([])
    // The bytes still reach Claude Code.
    expect(term.writes).toEqual([reply])
  })

  it('a dialog drawn again after an answer holds the paste again', async () => {
    await dialogUp()
    manager.write('t1', '\r')
    term.print(`\x1b[2J${TRUST}`)
    await tick(DELAY * 10)
    expect(term.pastes()).toEqual([])
    manager.write('t1', '\r')
    term.print(`> ${ON}`)
    await tick(DELAY)
    expect(term.pastes()).toHaveLength(1)
  })

  it('a dialog printed before anything was queued still holds a later paste', async () => {
    await resumed()
    term.print(`${TRUST}${ON}`)
    await tick(DELAY * 10)
    manager.prefill('t1', 'refresh please', 'refresh')
    await tick(DELAY * 10)
    expect(term.pastes()).toEqual([])
    manager.write('t1', 'y\r')
    term.print('ok')
    await tick(DELAY)
    expect(term.pastes()).toEqual([`${PASTE}refresh please\x1b[201~`])
  })

  it('the time in which the app did not run does not count: after a sleep, or on a busy Mac, the dialog may still be on its way', async () => {
    let at = 1000
    await resumed({ now: () => at })
    term.print(ON)
    manager.prefill('t1', 'hello')
    const dropped = manager.pasteWhenReady('t1', '/a/b')
    // The time is up, but an hour late.
    at += 3_600_000
    await tick(DELAY)
    expect(term.writes).toEqual([])
    term.print(TRUST)
    await tick(DELAY * 10)
    expect([term.writes, await dropped]).toEqual([[], 'trust-question'])
    // Without a dialog it goes on after one more wait.
    manager.write('t1', '\r')
    term.print('> ')
    at += 3_600_000
    await tick(DELAY)
    expect(term.pastes()).toEqual([])
    await tick(DELAY)
    expect(term.pastes()).toEqual([`${PASTE}hello\x1b[201~`])
  })

  it('a dialog of which only the first piece is read when the time is up, a little late, holds the paste as well', async () => {
    let at = 1000
    await resumed({ now: () => at })
    term.print(ON)
    const dropped = manager.pasteWhenReady('t1', '/a/b')
    at += DELAY + 10
    term.print('Do you tr')
    await tick(DELAY)
    term.print('ust this folder?')
    await tick(DELAY * 3)
    expect([await dropped, term.writes]).toEqual(['trust-question', []])
  })

  it('finds the dialog when an escape inside its text is split across chunks', async () => {
    await resumed()
    term.print(`${ON}Do you trust\x1b[3`)
    term.print('8;5;1m this folder?')
    manager.prefill('t1', 'hello')
    await tick(DELAY * 10)
    expect(term.pastes()).toEqual([])
  })
})

describe('the question whether to go on with a long conversation holds every paste (never seen, built from its words)', () => {
  const REQUEST = `${PASTE}refresh please\x1b[201~`
  const ask = (): unknown => manager.prefill('t1', 'refresh please', 'refresh')
  const GAVE_UP = "t1: Couldn't type into Claude Code. Type your request in the terminal."

  it('while nobody answers, nothing is typed, not on a second request either, and each is given up with the usual notice', async () => {
    await resumed()
    ask()
    term.print(ON + TO_RESUME)
    await tick(GIVE_UP)
    expect([term.writes, notices]).toEqual([[], [GAVE_UP]])
    ask()
    await tick(GIVE_UP)
    expect([term.writes, notices]).toEqual([[], [GAVE_UP, GAVE_UP]])
  })

  it('after the answer the request is typed once, also when the conversation that is drawn then has the very words', async () => {
    await resumed()
    ask()
    term.print(ON + TO_RESUME)
    await tick(DELAY * 5)
    manager.write('t1', '\r')
    await tick(DELAY * 5)
    // New output comes first, as after the trust question.
    expect(term.writes).toEqual(['\r'])
    term.print(`You asked: ${TO_RESUME}`)
    await tick(DELAY * 5)
    expect([term.writes, notices]).toEqual([['\r', REQUEST], []])
  })

  it('a conversation with the very words, drawn with its prompt, holds nothing up, and nothing is said of what was typed before', async () => {
    await resumed()
    ask()
    term.print(`${ON}You asked: ${TO_RESUME}`)
    for (const piece of SCREEN) term.print(piece)
    await tick(DELAY)
    expect(term.writes).toEqual([REQUEST])
    // The window gets another size, and all of it is drawn again, in pieces.
    term.print(`\x1b[2JYou asked: ${TO_RESUME}`)
    for (const piece of SCREEN) term.print(piece)
    ask()
    await tick(DELAY)
    expect([term.writes, notices]).toEqual([[REQUEST, REQUEST], []])
  })

  it('one that comes only after the request was typed may have swallowed it, and that is said', async () => {
    await resumed()
    ask()
    term.print(ON)
    await tick(DELAY)
    expect(term.writes).toEqual([REQUEST])
    term.print(TO_RESUME)
    expect(notices).toEqual(['t1: Claude Code may have missed the request for a new summary. Ask for it again once its question is answered.'])
  })

  it("the person's own file and a command wait or are refused, without a word of a trust question", async () => {
    await resumed()
    term.print(ON + TO_RESUME)
    await tick(DELAY * 2)
    expect([manager.asksTrust('t1'), manager.pasteCommand('t1', '/model opus'), manager.paste('t1', '/a/b')]).toEqual([false, 'not-ready', 'not-ready'])
    const dropped = manager.pasteWhenReady('t1', '/a/b')
    await tick(DELAY * 5)
    expect(term.writes).toEqual([])
    manager.write('t1', '\r')
    term.print('> ')
    await tick(DELAY)
    expect([await dropped, term.writes]).toEqual(['ok', ['\r', `${PASTE}/a/b\x1b[201~`]])
  })
})

describe('a question of Claude (a permission, a plan) holds what the app has still to type', () => {
  const REQUEST = `${PASTE}refresh please\x1b[201~`
  const input = { command: 'ls' }
  const call: TdEvent = { kind: 'tool-start', at: 1, sessionId: S1, toolUseId: 'u', tool: 'Bash', input }
  const question: TdEvent = { kind: 'permission-request', at: 2, sessionId: S1, tool: 'Bash', input }
  const answered: TdEvent = { kind: 'tool-end', at: 3, sessionId: S1, toolUseId: 'u', tool: 'Bash' }
  const hear = (e: TdEvent): void => void manager.followSession('t1', e)
  const atWork = async (): Promise<void> => {
    await resumed()
    term.print(ON)
    hear(call)
    manager.prefill('t1', 'refresh please', 'refresh')
    // Claude works: its terminal never stops printing.
    for (let i = 0; i < 5; i++) {
      await tick(DELAY / 2)
      term.print('.')
    }
    expect(term.pastes()).toEqual([])
  }

  it.each(['before the terminal is quiet', 'in the last moment of that'])('one that comes %s: nothing is typed until the answer, and then once', async (when) => {
    await atWork()
    if (when === 'before the terminal is quiet') hear(question)
    term.print('Do you want to proceed?')
    await tick(DELAY - 1)
    // The hook is only just here. The log on the disk need not have it yet.
    if (when !== 'before the terminal is quiet') hear(question)
    await tick(DELAY * 10)
    expect([term.pastes(), manager.prefillPending('t1')]).toEqual([[], true])
    manager.write('t1', '1')
    term.print('Yes')
    await tick(DELAY * 5)
    expect(term.pastes()).toEqual([])
    // Nothing more is printed: that the question is over is enough, after a quiet time of its own.
    hear(answered)
    await tick(DELAY - 1)
    expect(term.pastes()).toEqual([])
    await tick(1)
    expect([term.pastes(), notices]).toEqual([[REQUEST], []])
  })

  it('one that was answered in the app holds it all the same until Claude goes on: nobody knows yet whether the terminal has let go of it', async () => {
    await atWork()
    hear(question)
    hear({ kind: 'question-answered', at: 3, sessionId: S1, question: 'u@2', said: 'yes' })
    term.print('Do you want to proceed?')
    await tick(DELAY * 10)
    expect([term.pastes(), manager.inTheWay('t1')]).toEqual([[], 'question'])
    hear(answered)
    await tick(DELAY)
    expect(term.pastes()).toEqual([REQUEST])
  })

  it('a key is told of before it goes in, and so are a paste and a click; what the terminal sends by itself is not', async () => {
    await resumed()
    term.print(ON)
    await tick(DELAY)
    const heard: string[] = []
    manager.onTyped((id) => void heard.push(`${id} ${term.writes.length}`))
    for (const data of ['\x1b[I', '\x1b[<35;10;5M', '\x1b[<64;10;5M', '\x1b[?1;2c']) manager.write('t1', data)
    expect(heard).toEqual([])
    const before = term.writes.length
    for (const data of ['\x1b[B', '\x1b[<0;10;5M', '\r']) manager.write('t1', data)
    expect(manager.paste('t1', '/a/file.png')).toBe('ok')
    expect(heard).toEqual([0, 1, 2, 3].map((n) => `t1 ${before + n}`))
  })

  it('without an answer it is given up in its time, with its usual notice', async () => {
    await atWork()
    hear(question)
    await tick(GIVE_UP)
    expect([term.pastes(), notices, manager.prefillPending('t1')]).toEqual([[], ["t1: Couldn't type into Claude Code. Type your request in the terminal."], false])
    // Nor is it typed later.
    hear(answered)
    term.print('.')
    await tick(DELAY * 5)
    expect(term.pastes()).toEqual([])
  })

  it.each(['refresh', 'tests', 'plan', 'ticket'] as const)('whatever the app has to type: %s, and what waits behind it', async (kind) => {
    await resumed()
    term.print(ON)
    hear(question)
    manager.prefill('t1', 'one', kind)
    manager.prefill('t1', 'two', 'tests')
    await tick(DELAY * 5)
    expect(term.pastes()).toEqual([])
    hear({ kind: 'turn-stop', at: 9, sessionId: S1, backgroundTasks: [] })
    await tick(DELAY * 2)
    // Nothing is taken behind the request for a plan: it would be a part of that. And of the tests one request waits at a time.
    expect(term.pastes()).toEqual([`${PASTE}one\x1b[201~`, ...(kind === 'plan' || kind === 'tests' ? [] : [`${PASTE}two\x1b[201~`])])
  })

  it("the person's own file goes in as before: they see the question", async () => {
    await resumed()
    term.print(ON)
    await tick(DELAY)
    hear(question)
    expect(manager.paste('t1', '/a/b')).toBe('ok')
    expect(await manager.pasteWhenReady('t1', '/a/c')).toBe('ok')
  })

  it('in random sessions: never between a question and its answer, and once soon after the last of them', async () => {
    const wrong: string[] = []
    const did = { waited: 0, hookFirst: 0, printFirst: 0 }
    for (let seed = 1; seed <= 150; seed++) {
      const random = seeded(seed)
      const between = (from: number, to: number): number => from + Math.floor(random() * (to - from))
      await resumed()
      const { print, writes, pastes } = term
      let asks = false
      writes.push = (w) => {
        if (w.startsWith(PASTE) && asks) wrong.push(`seed ${seed}: typed into a question`)
        writes[writes.length] = w
        return writes.length
      }
      print(ON)
      const askAt = between(0, 5)
      const questions = between(1, 4)
      for (let n = 0; n < questions; n++) {
        const toolUseId = `u${n}`
        hear({ ...call, toolUseId, input: { n } } as TdEvent)
        for (let i = 0; i < 5; i++) {
          if (n === 0 && i === askAt) manager.prefill('t1', 'refresh please', 'refresh')
          print('.')
          await tick(between(1, DELAY))
        }
        // The hook and the drawing come at nearly the same time, in either order.
        const ask = (): void => hear({ ...question, input: { n } } as TdEvent)
        const isHookFirst = random() < 0.5
        did[isHookFirst ? 'hookFirst' : 'printFirst']++
        if (isHookFirst) ask()
        else print('Do you want to proceed?')
        asks = true
        await tick(between(0, DELAY))
        if (isHookFirst) print('Do you want to proceed?')
        else ask()
        await tick(between(0, DELAY * 4))
        if (manager.prefillPending('t1')) did.waited++
        manager.write('t1', '1')
        await tick(between(0, DELAY))
        asks = false
        hear({ ...answered, toolUseId } as TdEvent)
      }
      await tick(DELAY * 2)
      if (pastes().length !== 1) wrong.push(`seed ${seed}: typed ${pastes().length} times`)
      manager.stop('t1')
    }
    expect(wrong).toEqual([])
    for (const [what, times] of Object.entries(did)) expect(times, what).toBeGreaterThan(20)
  })

  it('a question of the process before this one is none any more', async () => {
    await resumed()
    hear(question)
    term.exit(0)
    await vi.waitFor(() => expect(manager.isRunning('t1')).toBe(false))
    await manager.resume('t1')
    term.print(ON)
    manager.prefill('t1', 'refresh please', 'refresh')
    await tick(DELAY)
    expect(term.pastes()).toEqual([REQUEST])
  })
})

describe('a question that comes only after the app has pasted, as Claude Code itself was slow', () => {
  const TEXT = `${PASTE}TD-1 ticket text\x1b[201~`
  let at: number
  async function pasted(text = 'TD-1 ticket text', kind?: 'refresh'): Promise<void> {
    at = 1000
    await resumed({ now: () => at })
    term.print(ON)
    manager.prefill('t1', text, kind)
    await tick(DELAY)
    expect(term.pastes()).toHaveLength(1)
  }

  it('the starting message went nowhere: it waits again, and goes in once the question is answered', async () => {
    await pasted()
    term.print(TRUST)
    expect(manager.prefillPending('t1')).toBe(true)
    await tick(DELAY * 5)
    expect(term.pastes()).toEqual([TEXT])
    manager.write('t1', '\r')
    term.print('> ')
    await tick(DELAY)
    expect([term.writes, notices, manager.prefillPending('t1')]).toEqual([[TEXT, '\r', TEXT], [], false])
    // Drawn again, the question may stand over a prompt that has it: never a third time.
    term.print(TRUST)
    manager.write('t1', '\r')
    term.print('> ')
    await tick(DELAY * 5)
    expect(term.pastes()).toEqual([TEXT, TEXT])
    expect(notices).toEqual(["t1: Claude Code may have missed the ticket's text. If its prompt stays empty, copy the text from the ticket."])
  })

  it('is before all that waits behind it', async () => {
    await pasted()
    manager.prefill('t1', 'refresh please', 'refresh')
    term.print(TRUST)
    manager.write('t1', '\r')
    term.print('> ')
    await tick(DELAY * 2)
    expect(term.pastes()).toEqual([TEXT, TEXT, `${PASTE}refresh please\x1b[201~`])
  })

  it('waits no longer than any other: after that the person is told', async () => {
    await pasted()
    term.print(TRUST)
    await tick(GIVE_UP)
    expect([manager.prefillPending('t1'), notices]).toEqual([false, ["t1: Couldn't prefill the ticket"]])
  })

  it.each<[string, { text?: string; before?: () => void }]>([
    ['the person typed something meanwhile, as at a prompt', { before: () => manager.write('t1', 'x') }],
    ['the words are in the ticket itself, and may only be its text in the prompt', { text: 'TD-1 Ask before we\ntrust this  folder' }],
    ['they are there once the control characters are taken out, as they are for the paste', { text: 'TD-1 Ask before we trust\x07 th\x00is folder' }],
    ['it is long ago, or the Mac slept', { before: () => void (at += GIVE_UP) }]
  ])('in doubt it is not pasted twice, but said: %s', async (_name, { text, before }) => {
    await pasted(text)
    before?.()
    term.print(TRUST)
    expect(manager.prefillPending('t1')).toBe(false)
    manager.write('t1', '\r')
    term.print('> ')
    await tick(DELAY * 5)
    expect(term.pastes()).toHaveLength(1)
    expect(notices).toEqual(["t1: Claude Code may have missed the ticket's text. If its prompt stays empty, copy the text from the ticket."])
  })

  it('a request for a summary is not pasted twice either: that conversation may have a prompt since long', async () => {
    await pasted('refresh please', 'refresh')
    term.print(TRUST)
    manager.write('t1', '\r')
    term.print('> ')
    await tick(DELAY * 5)
    expect(term.pastes()).toHaveLength(1)
    expect(notices).toEqual(['t1: Claude Code may have missed the request for a new summary. Ask for it again once its question is answered.'])
  })

  it.each(['at once', 'once the terminal is ready'])('a file of the person that went in %s is not pasted twice, but said', async (when) => {
    at = 1000
    await resumed({ now: () => at })
    term.print(ON)
    if (when === 'at once') await tick(DELAY)
    const dropped = manager.pasteWhenReady('t1', '/a/b')
    await tick(DELAY)
    expect(await dropped).toBe('ok')
    term.print(TRUST)
    manager.write('t1', '\r')
    term.print('> ')
    await tick(DELAY * 5)
    // Drawn again, it is told once.
    term.print(TRUST)
    expect(term.pastes()).toEqual([`${PASTE}/a/b\x1b[201~`])
    expect(notices).toEqual(['t1: Claude Code may have missed the image or file you added. Add it again once its question is answered.'])
  })

  it('two files that a question may have swallowed are told of once', async () => {
    await pasted('refresh please', 'refresh')
    for (const file of ['/a/b', '/a/c']) expect(manager.paste('t1', file)).toBe('ok')
    term.print(TRUST)
    const FILES = 't1: Claude Code may have missed the image or file you added. Add it again once its question is answered.'
    expect(notices.toSorted()).toEqual([FILES, 't1: Claude Code may have missed the request for a new summary. Ask for it again once its question is answered.'])
    // The next question may have swallowed another one.
    manager.write('t1', '\r')
    term.print('> ')
    await tick(DELAY)
    expect(manager.paste('t1', '/a/d')).toBe('ok')
    term.print(TRUST)
    expect(notices.filter((n) => n === FILES)).toHaveLength(2)
  })

  it('nor is anything said of one that went in long ago', async () => {
    at = 1000
    await resumed({ now: () => at })
    term.print(ON)
    await tick(DELAY)
    expect(manager.paste('t1', '/a/b')).toBe('ok')
    at += GIVE_UP
    term.print(TRUST)
    expect(notices).toEqual([])
  })

  it('the starting message goes in again although a file went in after it, which is said', async () => {
    await pasted()
    expect(manager.paste('t1', '/a/b')).toBe('ok')
    term.print(TRUST)
    manager.write('t1', '\r')
    term.print('> ')
    await tick(DELAY * 5)
    expect(term.pastes()).toEqual([TEXT, `${PASTE}/a/b\x1b[201~`, TEXT])
    expect(notices).toEqual(['t1: Claude Code may have missed the image or file you added. Add it again once its question is answered.'])
  })

  it('the words in a conversation that goes on, long after the last paste, are nothing to tell', async () => {
    await pasted()
    manager.write('t1', '\r')
    at += GIVE_UP
    term.print('Shall I trust this folder?')
    await tick(DELAY * 5)
    expect([term.pastes().length, notices]).toEqual([1, []])
  })
})

describe('a paste of the person’s own: an image or files', () => {
  const FILE = `${PASTE}/a/b\\ c.png\x1b[201~`
  /** Bracketed paste is on, no question waits, and it has stayed that way for the delay. */
  async function ready(): Promise<void> {
    await resumed()
    term.print(`> ${ON}`)
    await tick(DELAY)
  }

  it('goes in at once, as one bracketed paste without Enter, also while Claude Code keeps printing', async () => {
    await ready()
    term.print('Working…')
    expect(manager.paste('t1', '/a/b\\ c.png')).toBe('ok')
    expect(term.writes).toEqual([FILE])
    await tick(GIVE_UP)
    expect(term.writes).toEqual([FILE])
  })

  it('writes nothing while the trust question waits, and does not count as its answer', async () => {
    await ready()
    term.print(TRUST)
    expect(manager.paste('t1', '/a/b')).toBe('trust-question')
    expect(await manager.pasteWhenReady('t1', '/a/b')).toBe('trust-question')
    expect(manager.paste('t1', '/a/b')).toBe('trust-question')
    expect(term.writes).toEqual([])
    manager.write('t1', '1')
    term.print('> ')
    await tick(DELAY)
    expect(manager.paste('t1', '/a/b\\ c.png')).toBe('ok')
  })

  it('is not ready before bracketed paste is on, nor just after it, when the trust question may still be drawn', async () => {
    await resumed()
    term.print('Starting')
    await tick(DELAY * 3)
    expect(manager.paste('t1', '/a/b')).toBe('not-ready')
    term.print(ON)
    expect(manager.paste('t1', '/a/b')).toBe('not-ready')
    await tick(DELAY - 1)
    expect(manager.paste('t1', '/a/b')).toBe('not-ready')
    term.print(TRUST)
    await tick(DELAY * 3)
    expect(manager.paste('t1', '/a/b')).toBe('trust-question')
    expect(term.writes).toEqual([])
  })

  it('is not ready again for the delay after the answer to the trust question, and after bracketed paste was off', async () => {
    await ready()
    term.print(TRUST)
    manager.write('t1', '1')
    term.print('> ')
    expect(manager.paste('t1', '/a/b')).toBe('not-ready')
    await tick(DELAY)
    expect(manager.paste('t1', '/a/b')).toBe('ok')
    term.print(OFF)
    await tick(DELAY * 3)
    expect(manager.paste('t1', '/a/b')).toBe('not-ready')
    term.print(ON)
    expect(manager.paste('t1', '/a/b')).toBe('not-ready')
    await tick(DELAY)
    expect(manager.paste('t1', '/a/b')).toBe('ok')
  })

  it.each([
    ['a letter', 'x'],
    ['a ⌘V of text', `${PASTE}fix it 1\r\x1b[201~`]
  ])('%s at the trust question is no answer, whatever small redraw follows', async (_what, keys) => {
    await ready()
    term.print(TRUST)
    manager.write('t1', keys)
    term.print('\x1b[2K  2. No, exit')
    await tick(DELAY * 3)
    expect(manager.asksTrust('t1')).toBe(true)
    expect(manager.paste('t1', '/a/b')).toBe('trust-question')
    expect(await manager.pasteWhenReady('t1', '/a/b')).toBe('trust-question')
    manager.prefill('t1', 'refresh', 'refresh')
    await tick(DELAY * 3)
    expect(term.writes).toEqual([keys])
    manager.write('t1', '\r')
    term.print('> ')
    await tick(DELAY)
    expect(manager.asksTrust('t1')).toBe(false)
    expect(term.writes).toEqual([keys, '\r', `${PASTE}refresh\x1b[201~`])
  })

  it('waits for new output after the answer to the trust question', async () => {
    await ready()
    term.print(TRUST)
    manager.write('t1', '1')
    await tick(DELAY * 3)
    expect(manager.paste('t1', '/a/b')).toBe('not-ready')
    const waiting = manager.pasteWhenReady('t1', '/a/b')
    manager.prefill('t1', 'refresh', 'refresh')
    await tick(DELAY * 3)
    expect(term.pastes()).toEqual([])
    // It was no answer after all: the question is drawn again.
    term.print(TRUST)
    expect(await waiting).toBe('trust-question')
  })

  it('never lands inside a long paste of text, and is ready right after it', async () => {
    await ready()
    manager.write('t1', `${PASTE}one `)
    expect(manager.paste('t1', '/a/b')).toBe('not-ready')
    manager.write('t1', 'two\x1b[201~')
    expect(manager.paste('t1', '/a/b')).toBe('ok')
  })

  it('has no session to go to before a start, and after an exit', async () => {
    manager = make()
    expect(manager.paste('t1', '/a/b')).toBe('not-running')
    expect(await manager.pasteWhenReady('t1', '/a/b')).toBe('not-running')
    const starting = manager.resume('t1')
    expect(manager.paste('t1', '/a/b')).toBe('not-ready')
    expect(await manager.pasteWhenReady('t1', '/a/b')).toBe('not-ready')
    await starting
    term.print(ON)
    await tick(DELAY)
    term.exit(0)
    expect(manager.paste('t1', '/a/b')).toBe('not-running')
  })

  describe('that cannot go in yet', () => {
    it('goes in, in order, as soon as the gate has stayed open, while Claude Code never stops printing', async () => {
      await resumed()
      manager.prefill('t1', 'ticket')
      const answers: string[] = []
      void manager.pasteWhenReady('t1', '/a/1').then((o) => answers.push(`1 ${o}`))
      void manager.pasteWhenReady('t1', '/a/2').then((o) => answers.push(`2 ${o}`))
      term.print(ON)
      await tick(DELAY / 2)
      term.print('⠋')
      // Nobody gets past one that waits.
      expect(manager.paste('t1', '/a/3')).toBe('not-ready')
      expect(answers).toEqual([])
      const spins = async (times: number): Promise<void> => {
        for (let i = 0; i < times; i++) {
          await tick(DELAY / 2)
          term.print('⠙')
        }
      }
      await spins(1)
      const files = ['/a/1', '/a/2'].map((t) => `${PASTE}${t}\x1b[201~`)
      expect(term.pastes()).toEqual(files)
      expect(answers).toEqual(['1 ok', '2 ok'])
      expect(manager.paste('t1', '/a/3')).toBe('ok')
      // The app's own text still waits for quiet.
      await spins(10)
      expect(term.pastes()).toEqual([...files, `${PASTE}/a/3\x1b[201~`])
      await tick(DELAY)
      expect(term.pastes().at(-1)).toBe(`${PASTE}ticket\x1b[201~`)
    })

    it('goes in right after the long paste it had to wait for, while Claude Code never stops printing', async () => {
      await ready()
      manager.write('t1', `${PASTE}one `)
      const answer = manager.pasteWhenReady('t1', '/a/b\\ c.png')
      for (let i = 0; i < 4; i++) {
        await tick(DELAY / 2)
        term.print('⠙')
      }
      expect(term.writes).toEqual([`${PASTE}one `])
      manager.write('t1', 'two\x1b[201~')
      expect(await answer).toBe('ok')
      expect(term.writes).toEqual([`${PASTE}one `, 'two\x1b[201~', FILE])
    })

    it('is given up after the same time, with its answer instead of a notice', async () => {
      await resumed()
      const answer = manager.pasteWhenReady('t1', '/a/b')
      await tick(GIVE_UP)
      expect(await answer).toBe('not-ready')
      expect(notices).toEqual([])
      term.print(ON)
      await tick(DELAY * 3)
      expect(term.writes).toEqual([])
    })

    it('ends as soon as the trust question comes up, while the ticket’s text waits for the answer', async () => {
      await resumed()
      manager.prefill('t1', 'ticket')
      const answer = manager.pasteWhenReady('t1', '/a/b')
      term.print(ON + TRUST)
      expect(await answer).toBe('trust-question')
      manager.write('t1', '1')
      term.print('> ')
      await tick(DELAY * 3)
      expect(term.pastes()).toEqual([`${PASTE}ticket\x1b[201~`])
    })

    it.each([
      ['the session ends', () => term.exit(0)],
      ['it is stopped', () => manager.stop('t1')],
      ['the app quits', () => manager.stopAll()]
    ])('has an answer when %s', async (_what, end) => {
      await resumed()
      const answer = manager.pasteWhenReady('t1', '/a/b')
      end()
      expect(await answer).toBe('not-running')
      expect(notices).toEqual([])
    })

    it('is no summary refresh or ticket text that the dashboard has to wait for', async () => {
      await resumed()
      void manager.pasteWhenReady('t1', '/a/b')
      expect(manager.prefillPending('t1')).toBe(false)
      manager.prefill('t1', 'refresh', 'refresh')
      expect(manager.prefillPending('t1')).toBe(true)
    })
  })
})

describe('bracketed paste mode across chunks (I4)', () => {
  it('a ?2004l split across chunks turns pasting off', async () => {
    await resumed()
    term.print(ON)
    term.print(`redraw${OFF.slice(0, 5)}`)
    term.print(`${OFF.slice(5)}busy`)
    manager.prefill('t1', 'hello')
    await tick(DELAY * 10)
    expect(term.pastes()).toEqual([])
  })

  it('a combined ?1004;2004h turns pasting on', async () => {
    await resumed()
    term.print('> \x1b[?1004;2004h')
    manager.prefill('t1', 'hello')
    await tick(DELAY)
    expect(term.pastes()).toHaveLength(1)
  })

  it('a combined ?1004;2004l split across chunks turns pasting off', async () => {
    await resumed()
    term.print(ON)
    term.print('\x1b[?1004;20')
    term.print('04l')
    manager.prefill('t1', 'hello')
    await tick(DELAY * 10)
    expect(term.pastes()).toEqual([])
  })
})

const userPrompt = (sessionId: string): TdEvent => ({ kind: 'prompt', at: 1, sessionId, text: 'hi', fromHelper: false })

describe('what a further draft would come upon', () => {
  const at = 1
  it('is a question of Claude, a paste that waits, or text in the prompt', async () => {
    expect((manager = make()).inTheWay('t1')).toBeUndefined()
    await resumed()
    term.print(ON)
    await tick(DELAY)
    expect(manager.inTheWay('t1')).toBeUndefined()
    // Known from the event itself: the log is written a moment later.
    void manager.followSession('t1', { kind: 'permission-request', at, sessionId: S1, tool: 'Bash', input: { command: 'ls' } })
    expect(manager.inTheWay('t1')).toBe('question')
    void manager.followSession('t1', { kind: 'tool-start', at, sessionId: S1, toolUseId: 'c', tool: 'Bash', input: { command: 'ls' } })
    void manager.followSession('t1', { kind: 'tool-end', at, sessionId: S1, toolUseId: 'c', tool: 'Bash', ok: true })
    void manager.followSession('t1', { kind: 'turn-stop', at, sessionId: S1, backgroundTasks: [] })
    expect(manager.inTheWay('t1')).toBeUndefined()
    manager.prefill('t1', 'a request', 'refresh')
    expect(manager.inTheWay('t1')).toBe('paste')
    await tick(DELAY)
    expect(manager.inTheWay('t1')).toBe('text')
    manager.write('t1', '\r')
    void manager.followSession('t1', { kind: 'prompt', at, sessionId: S1, text: 'a request', fromHelper: false })
    expect(manager.inTheWay('t1')).toBeUndefined()
  })

  it('is also what is typed behind a message that waits for the end of the turn: its prompt event comes later', async () => {
    await resumed()
    term.print(ON)
    await tick(DELAY)
    for (const keys of ['second', '\r', 'and then this']) manager.write('t1', keys)
    void manager.followSession('t1', { kind: 'turn-stop', at, sessionId: S1, backgroundTasks: [] })
    void manager.followSession('t1', { kind: 'prompt', at, sessionId: S1, text: 'second', fromHelper: false })
    expect(manager.inTheWay('t1')).toBe('text')
  })

  it('is one lone digit, but not the one that answered a question', async () => {
    await resumed()
    term.print(ON)
    await tick(DELAY)
    void manager.followSession('t1', { kind: 'permission-request', at, sessionId: S1, tool: 'Bash', input: { command: 'ls' } })
    manager.write('t1', '1')
    void manager.followSession('t1', { kind: 'tool-start', at, sessionId: S1, toolUseId: 'c', tool: 'Bash', input: { command: 'ls' } })
    void manager.followSession('t1', { kind: 'tool-end', at, sessionId: S1, toolUseId: 'c', tool: 'Bash', ok: true })
    expect(manager.inTheWay('t1')).toBeUndefined()
    manager.write('t1', '2')
    expect(manager.inTheWay('t1')).toBe('text')
  })
})

describe('what an end of a session would cut off', () => {
  const at = (kind: string, more: object = {}): TdEvent => ({ kind, at: 1, sessionId: S1, ...more }) as unknown as TdEvent
  it('is nothing at rest, and its work, its question or a text that was not sent otherwise', async () => {
    await resumed()
    expect(manager.busy('t2')).toEqual([])
    term.print(ON)
    await tick(DELAY)
    expect(manager.busy('t1')).toEqual([])
    await manager.followSession('t1', at('prompt', { text: 'x', fromHelper: false }))
    expect(manager.busy('t1')).toEqual(['works'])
    await manager.followSession('t1', at('permission-request', { tool: 'Bash', input: { command: 'ls' } }))
    expect(manager.busy('t1')).toEqual(['asks'])
    await manager.followSession('t1', at('tool-end', { tool: 'Bash', input: { command: 'ls' }, ok: true }))
    await manager.followSession('t1', at('turn-stop', { backgroundTasks: [] }))
    expect(manager.busy('t1')).toEqual([])
    manager.write('t1', 'a word')
    expect(manager.busy('t1')).toEqual(['text'])
    // A command that Claude has left running goes on after its turn, and ends with the process.
    manager.write('t1', '\r')
    const left = [{ id: 'a', type: 'shell', status: 'running', description: 'npm run\n dev' }, { id: 'b', type: 'monitor', status: 'running' }, { id: 'c', type: 'shell', status: 'completed', description: 'npm test' }]
    await manager.followSession('t1', at('prompt', { text: 'a word', fromHelper: false }))
    await manager.followSession('t1', at('turn-stop', { backgroundTasks: left }))
    expect(manager.busy('t1')).toEqual([{ runs: ['npm run dev', ''] }])
    manager.write('t1', 'a word')
    expect(manager.busy('t1')).toEqual(['text', { runs: ['npm run dev', ''] }])
    manager.stop('t1')
    expect(manager.busy('t1')).toEqual([])
  })
})

describe('a command of Claude Code for a running session', () => {
  const COMMAND = '/model sonnet'
  const DRAFT = `${PASTE}${COMMAND}\x1b[201~`
  const ready = async (): Promise<void> => {
    await resumed()
    term.print(ON)
    await tick(DELAY)
  }

  it('goes in at once and without Enter, also while Claude works and never stops printing', async () => {
    await ready()
    for (let i = 0; i < 3; i++) {
      term.print('.')
      await tick(DELAY / 2)
    }
    term.print('.')
    expect(manager.pasteCommand('t1', COMMAND)).toBe('ok')
    expect(term.writes).toEqual([DRAFT])
  })

  it('never waits: what cannot go in now is not typed later, into whatever stands there by then', async () => {
    await resumed()
    expect(manager.pasteCommand('t1', COMMAND)).toBe('not-ready')
    term.print(TRUST)
    expect(manager.pasteCommand('t1', COMMAND)).toBe('trust-question')
    manager.write('t1', '\r')
    term.print(ON)
    expect(manager.pasteCommand('t1', COMMAND)).toBe('not-ready')
    await tick(GIVE_UP * 2)
    expect(term.pastes()).toEqual([])
    expect(manager.pasteCommand('t1', COMMAND)).toBe('ok')
    expect(manager.pasteCommand('t2', COMMAND)).toBe('not-running')
    manager.stop('t1')
    expect(manager.pasteCommand('t1', COMMAND)).toBe('not-running')
    expect(notices).toEqual([])
  })

  it("does not go behind the ticket's text, before it, or behind another command: that would be one message to Claude", async () => {
    await resumed()
    manager.prefill('t1', 'ticket text')
    term.print(ON)
    await tick(DELAY - 1)
    expect(manager.pasteCommand('t1', COMMAND)).toBe('not-ready')
    await tick(1)
    expect(term.pastes()).toHaveLength(1)
    expect(manager.pasteCommand('t1', COMMAND)).toBe('text-in-prompt')
    manager.write('t1', '\r')
    expect(manager.pasteCommand('t1', COMMAND)).toBe('ok')
    expect(manager.pasteCommand('t1', '/effort low')).toBe('text-in-prompt')
    manager.write('t1', '\r')
    expect(manager.pasteCommand('t1', '/effort low')).toBe('ok')
    expect(term.pastes().slice(1)).toEqual([DRAFT, `${PASTE}/effort low\x1b[201~`])
  })

  it('goes in after Enter, and not because a prompt was sent: that can be one that waited, or one that nobody typed', async () => {
    await ready()
    manager.write('t1', 'hello')
    expect(manager.pasteCommand('t1', COMMAND)).toBe('text-in-prompt')
    await manager.followSession('t1', { ...userPrompt(S1), fromHelper: true } as TdEvent)
    expect(manager.pasteCommand('t1', COMMAND)).toBe('text-in-prompt')
    await manager.followSession('t1', userPrompt(S1))
    expect(manager.pasteCommand('t1', COMMAND)).toBe('text-in-prompt')
    manager.write('t1', '\r')
    expect(manager.pasteCommand('t1', COMMAND)).toBe('ok')
  })

  it('a trust question that comes up only then may have swallowed it, and that is said', async () => {
    await ready()
    manager.pasteCommand('t1', COMMAND)
    term.print(TRUST)
    expect(notices).toEqual(['t1: Claude Code may have missed the command for the model or the effort. Choose it again once its question is answered.'])
  })
})

describe('a terminal that is filled again gets a whole drawing, by a size that is one row off and back', () => {
  let at = 0
  /** A session at work for a while, in a terminal of 100 x 40. */
  async function atWork(extra: Partial<SessionManagerDeps> = {}): Promise<void> {
    at = 100_000
    await resumed({ now: () => at, ...extra })
    manager.resize('t1', 100, 40)
    term.print(ON)
    await pass(2000)
    term.sizes.length = 0
  }
  const pass = async (ms: number): Promise<void> => {
    for (let left = ms; left > 0; left -= 10) {
      at += 10
      await tick(10)
    }
  }
  /** What a window does that loads again: it asks for the output, and tells the size of its terminal once that stands. */
  const reload = (cols = 100, rows = 40): void => {
    manager.snapshot('t1')
    manager.resize('t1', cols, rows)
  }

  it('at the same size: the other one for a moment, so that Claude Code sees it, and the window has the last word', async () => {
    await atWork()
    reload()
    expect(term.sizes).toEqual(['100x40', '100x39'])
    await pass(90)
    expect(term.sizes).toHaveLength(2)
    await pass(10)
    expect(term.sizes).toEqual(['100x40', '100x39', '100x40'])
    // Once for each replay.
    manager.resize('t1', 100, 40)
    await pass(5000)
    expect(term.sizes.slice(3)).toEqual(['100x40'])
    reload()
    await pass(5000)
    expect(term.sizes.slice(4)).toEqual(['100x40', '100x39', '100x40'])
  })

  it('a session that ends by itself while its size is off: its terminal is closed before its end is told, and nothing falls over', async () => {
    await atWork()
    reload()
    expect(term.sizes).toEqual(['100x40', '100x39'])
    term.isClosed.value = true
    // The way back comes from a timer, where nobody would catch it.
    await pass(300)
    expect(() => manager.resize('t1', 90, 30)).not.toThrow()
    expect(term.sizes).toHaveLength(2)
  })

  it('at another size it draws all of it by itself', async () => {
    await atWork()
    reload(90, 30)
    await pass(5000)
    expect(term.sizes).toEqual(['90x30'])
  })

  it('a folded terminal is filled too, and is drawn when it is shown and tells its size', async () => {
    await atWork()
    manager.snapshot('t1')
    await pass(5000)
    expect(term.sizes).toEqual([])
    manager.resize('t1', 100, 40)
    await pass(5000)
    expect(term.sizes).toEqual(['100x40', '100x39', '100x40'])
  })

  it('a new size that comes in between is the last one, also when it is the one it has at that moment', async () => {
    for (const rows of [30, 39]) {
      await atWork()
      reload()
      await pass(50)
      manager.resize('t1', 100, rows)
      await pass(5000)
      expect(term.sizes).toEqual(['100x40', '100x39', `100x${rows}`])
      manager.stop('t1')
    }
  })

  it('the same size told again in between does not end it too soon', async () => {
    await atWork()
    reload()
    await pass(50)
    reload()
    expect(term.sizes).toEqual(['100x40', '100x39'])
    await pass(5000)
    expect(term.sizes).toEqual(['100x40', '100x39', '100x40'])
  })

  it('a terminal of one row gets one more', async () => {
    await atWork()
    manager.resize('t1', 100, 1)
    term.sizes.length = 0
    reload(100, 1)
    await pass(100)
    expect(term.sizes).toEqual(['100x1', '100x2', '100x1'])
  })

  it('waits for the first second of a session, and longer until the trust question cannot come any more', async () => {
    at = 100_000
    await resumed({ now: () => at })
    term.print(ON)
    reload(120, 32)
    await pass(990)
    expect(term.sizes).toEqual(['120x32'])
    await pass(360)
    expect(term.sizes).toEqual(['120x32', '120x31', '120x32'])
  })

  it('waits while the trust question stands there, and until what follows its answer is steady', async () => {
    await atWork()
    term.print(TRUST)
    reload()
    await pass(3000)
    expect(term.sizes).toEqual(['100x40'])
    manager.write('t1', '\r')
    await pass(3000)
    expect(term.sizes).toEqual(['100x40'])
    term.print('> ')
    await pass(DELAY - 10)
    expect(term.sizes).toEqual(['100x40'])
    await pass(370)
    expect(term.sizes).toEqual(['100x40', '100x39', '100x40'])
  })

  it("waits while the person's paste is under way, and for a second after its end", async () => {
    await atWork()
    manager.write('t1', `${PASTE}one `)
    reload()
    await pass(2000)
    manager.write('t1', 'two\x1b[201~')
    await pass(900)
    expect(term.sizes).toEqual(['100x40'])
    await pass(460)
    expect(term.sizes).toEqual(['100x40', '100x39', '100x40'])
  })

  it('waits for the pastes of the app: one that waits, and one that has just gone in', async () => {
    await atWork()
    manager.prefill('t1', 'a summary please', 'refresh')
    reload()
    await pass(DELAY + 900)
    expect(term.pastes()).toHaveLength(1)
    expect(term.sizes).toEqual(['100x40'])
    await pass(460)
    expect(term.sizes).toEqual(['100x40', '100x39', '100x40'])
  })

  it('a paste that begins in between is left alone, and the size comes back after it', async () => {
    await atWork()
    reload()
    await pass(50)
    manager.write('t1', `${PASTE}one `)
    await pass(1000)
    manager.write('t1', 'two\x1b[201~')
    await pass(900)
    expect(term.sizes).toEqual(['100x40', '100x39'])
    await pass(360)
    expect(term.sizes).toEqual(['100x40', '100x39', '100x40'])
  })

  it('a clock that is set back holds nothing up', async () => {
    await atWork()
    manager.write('t1', `${PASTE}one\x1b[201~`)
    at -= 3_600_000
    reload()
    await pass(110)
    expect(term.sizes).toEqual(['100x40', '100x39', '100x40'])
  })

  it('in random sessions: never into a question or a paste, a drawing after each replay, and the size of the window at the end', async () => {
    const did = { drawn: 0, asked: 0, pasted: 0, betweenTheTwo: 0 }
    const wrong: string[] = []
    for (let seed = 1; seed <= 120; seed++) {
      const random = seeded(seed)
      const between = (from: number, to: number): number => from + Math.floor(random() * (to - from))
      await atWork()
      const pty = term
      let windowSize = '100x40'
      let size = windowSize
      /** Of the last replay that has been told a size, and of the last whole drawing. */
      let replayAt = 0
      let drawnAt = 0
      let filled = false
      let asks = false
      let pasting = false
      let pastedAt = -Infinity
      const clash = (): string | undefined => (pasting ? 'into a paste' : at - pastedAt < 1000 ? 'just after a paste' : undefined)
      pty.sizes.push = (told) => {
        if (told === size) return 0
        size = told
        drawnAt = at
        did.drawn++
        const isOff = told !== windowSize
        const why = clash() ?? (isOff && asks ? 'into the question' : undefined)
        if (why && !byWindow) wrong.push(`seed ${seed} at ${at}: ${told} ${why}`)
        // Claude Code answers each new size with a whole drawing, a little later.
        setTimeout(() => pty.print(asks ? TRUST : 'drawn'), 3)
        return 0
      }
      pty.writes.push = (w) => {
        if (w.startsWith(PASTE) && w.endsWith('\x1b[201~')) {
          pastedAt = at
          did.pasted++
        }
        return 0
      }
      let byWindow = false
      const tell = (): void => {
        byWindow = true
        const [cols, rows] = windowSize.split('x').map(Number)
        // A terminal at the size that the session had: only the app's own change of it is judged.
        if (windowSize === size) byWindow = false
        manager.resize('t1', cols!, rows!)
        byWindow = false
        if (filled) replayAt = at
        filled = false
      }
      const endPaste = (): void => {
        manager.write('t1', 'end\x1b[201~')
        pasting = false
        pastedAt = at
      }
      const answer = (): void => {
        manager.write('t1', '\r')
        asks = false
        pty.print('> ')
      }
      for (let step = 0; step < 40; step++) {
        const roll = random()
        if (roll < 0.3) {
          manager.snapshot('t1')
          filled = true
          if (random() < 0.8) tell()
        } else if (roll < 0.35) {
          windowSize = `100x${between(39, 42)}`
          tell()
        } else if (roll < 0.45 && !asks) manager.prefill('t1', 'text', 'refresh')
        else if (roll < 0.52 && !asks) void manager.pasteWhenReady('t1', '/a/b.png')
        else if (roll < 0.62 && !pasting && !asks) {
          if (size !== windowSize) did.betweenTheTwo++
          manager.write('t1', `${PASTE}begin `)
          pasting = true
        } else if (roll < 0.8 && pasting) endPaste()
        else if (roll < 0.86 && !asks && !pasting) {
          asks = true
          did.asked++
          pty.print(TRUST)
        } else if (roll < 0.93 && asks) answer()
        else pty.print('.')
        await pass(random() < 0.5 ? between(1, 10) * 10 : between(1, 80) * 10)
      }
      if (pasting) endPaste()
      if (asks) answer()
      if (filled) tell()
      await pass(5000)
      if (size !== windowSize) wrong.push(`seed ${seed}: left at ${size}, the window has ${windowSize}`)
      if (drawnAt < replayAt) wrong.push(`seed ${seed}: nothing was drawn after the last replay`)
      manager.stop('t1')
    }
    expect(wrong).toEqual([])
    for (const [what, times] of Object.entries(did)) expect(times, what).toBeGreaterThan(20)
    // 4 s alone, and many times that beside all other tests on a busy Mac.
  }, 120_000)

  it('nothing is told to a session that has ended', async () => {
    await atWork()
    reload()
    term.exit(0)
    await pass(1000)
    reload()
    await pass(1000)
    expect(term.sizes).toEqual(['100x40', '100x39'])
    manager.snapshot('t2')
    manager.resize('t2', 1, 1)
  })
})

describe('following the conversation after /clear (I3)', () => {
  it('records a new session id once: the ticket, a session-launched clear event, and the token', async () => {
    await resumed()
    const [token] = registered[0] ?? []
    expect(registered).toEqual([[token, S1, 't1']])
    await Promise.all([manager.followSession('t1', userPrompt(S2)), manager.followSession('t1', userPrompt(S2))])
    expect((await store.get('t1'))?.sessionId).toBe(S2)
    expect((await store.readEvents('t1')).filter((e) => e.kind === 'session-launched')).toEqual([
      // It has no copy of the repo, and so it is in plan mode.
      { kind: 'session-launched', at: 1000, sessionId: S1, mode: 'resume', inPlanMode: true },
      { kind: 'session-launched', at: 1000, sessionId: S2, mode: 'clear' }
    ])
    expect(registered.at(-1)).toEqual([token, S2, 't1'])
    expect(registered).toHaveLength(2)
  })

  it('does nothing for the current session, or for a ticket with no live process', async () => {
    await resumed()
    await manager.followSession('t1', userPrompt(S1))
    await manager.followSession('other', userPrompt('x'))
    expect(registered).toHaveLength(1)
    expect((await store.readEvents('t1')).map((e) => e.kind)).toEqual(['session-launched'])
  })

  it('Resume after a restart reopens the conversation the user was in, and the exit names it', async () => {
    await resumed()
    await manager.followSession('t1', userPrompt(S2))
    term.exit(0)
    await vi.waitFor(async () => expect((await store.readEvents('t1')).at(-1)).toMatchObject({ kind: 'session-end', sessionId: S2 }))
    manager = make()
    await manager.resume('t1')
    expect(spawned.at(-1)?.args).toEqual(expect.arrayContaining(['--resume', S2]))
  })
})

describe('only a user prompt switches the followed session', () => {
  it('follows a new UUID on a prompt with fromHelper false', async () => {
    await resumed()
    await manager.followSession('t1', userPrompt(S2))
    expect((await store.get('t1'))?.sessionId).toBe(S2)
  })

  const others: Array<[string, TdEvent]> = [
    ['tool-start', { kind: 'tool-start', at: 1, sessionId: S2, toolUseId: 'u', tool: 'Bash' } as TdEvent],
    ['helper-stop', { kind: 'helper-stop', at: 1, sessionId: S2, agentId: 'a', agentType: 'x' } as TdEvent],
    ['a helper prompt', { kind: 'prompt', at: 1, sessionId: S2, text: '<agent-message>', fromHelper: true }],
    ['turn-stop', { kind: 'turn-stop', at: 1, sessionId: S2, backgroundTasks: [] }]
  ]
  it.each(others)('does not follow a new UUID on %s', async (_name, event) => {
    await resumed()
    await manager.followSession('t1', event)
    expect((await store.get('t1'))?.sessionId).toBe(S1)
    expect((await store.readEvents('t1')).map((e) => e.kind)).toEqual(['session-launched'])
    expect(registered).toHaveLength(1)
  })
})

describe('a hook cannot plant a bad session id (I3)', () => {
  const bad = ['--dangerously-skip-permissions', '--settings={"a":1}', '/tmp/x.jsonl', '', 'a'.repeat(2048)]

  it.each(bad)('ignores %j: no change to the ticket, no session-launched event, no token re-registration', async (id) => {
    await resumed()
    await manager.followSession('t1', userPrompt(id))
    expect((await store.get('t1'))?.sessionId).toBe(S1)
    expect((await store.readEvents('t1')).map((e) => e.kind)).toEqual(['session-launched'])
    expect(registered).toHaveLength(1)
  })

  it('logs a debug line for an ignored id', async () => {
    const debug: string[] = []
    await resumed({ debug: (m) => void debug.push(m) })
    await manager.followSession('t1', userPrompt('--settings={}'))
    expect(debug).toHaveLength(1)
  })

  it('still follows a valid new UUID', async () => {
    await resumed()
    await manager.followSession('t1', userPrompt(S2.toUpperCase()))
    expect((await store.get('t1'))?.sessionId).toBe(S2.toUpperCase())
  })

  it('resume() refuses a stored bad id: no spawn, a plain error', async () => {
    const stored = (await store.get('t1'))!
    const bad: Ticket = { ...stored, sessionId: '--dangerously-skip-permissions' }
    manager = make({ store: { ...store, get: async () => bad } })
    await expect(manager.resume('t1')).rejects.toThrow("This ticket's saved session id is invalid. Start a fresh session.")
    expect(spawned).toEqual([])
    expect(manager.isRunning('t1')).toBe(false)
  })
})

describe('no repo copy runs in plan mode (I8)', () => {
  it('a no-copy ticket resumes in plan mode, also one stored before the mode was kept', async () => {
    await resumed()
    expect(spawned[0]?.args).toEqual(expect.arrayContaining(['--permission-mode', 'plan']))
  })
})

describe('a failed store write after launch (M8)', () => {
  it('kills the process, revokes its token and frees the slot', async () => {
    const failing: TicketStore = { ...store, update: async () => Promise.reject(new Error('disk full')) }
    manager = make({ store: failing })
    await expect(manager.resume('t1')).rejects.toThrow('disk full')
    expect(manager.isRunning('t1')).toBe(false)
    expect(term.state.killed).toBe(true)
    // Resume itself says why; the process the app then killed is no second failure.
    expect(failures).toEqual([])
    expect(new Set(revoked)).toEqual(new Set([registered[0]?.[0]]))
    manager = make()
    await manager.resume('t1')
    expect(manager.isRunning('t1')).toBe(true)
  })
})

const NOT_FOUND = `\x1b[31mNo conversation\x1b[39m found with session ID: ${S1}\r\n`

describe('Resume on a draft that was never sent', () => {
  let at: number
  const argsOf = (i: number): string[] => spawned[i]?.args ?? []
  const idIn = (args: string[]): string | undefined => args[args.indexOf('--session-id') + 1]
  /** Lets the exit and everything it sets off finish. */
  const settle = async (): Promise<void> => {
    await vi.waitFor(async () => expect((await store.readEvents('t1')).some((e) => e.kind === 'session-end')).toBe(true))
    await vi.waitFor(() => expect(manager.isRunning('t1')).toBe(false))
  }

  beforeEach(async () => {
    at = 1000
    await store.appendEvent('t1', { kind: 'session-launched', at: 1, sessionId: S1, mode: 'new' })
    // An earlier conversation of the same ticket: its prompt is not this session's.
    await store.appendEvent('t1', userPrompt(S2))
  })

  it('tries --resume first; when Claude Code has no such conversation, a new one starts in the same folder with the draft', async () => {
    const wt = join(root, 'wt')
    await store.update('t1', (t) => ({ ...t, done: true }))
    await resumed({ now: () => at })
    expect(argsOf(0)).toEqual(expect.arrayContaining(['--resume', S1]))
    const running: string[][] = []
    manager.onRunningChanged((ids) => running.push(ids))

    term.print(NOT_FOUND)
    at += 2000
    term.exit(1)
    // Never free in between: Remove, a sync and a second Resume all ask.
    expect(manager.isRunning('t1')).toBe(true)
    await vi.waitFor(() => expect(changed).toHaveLength(1))

    expect(spawned).toHaveLength(2)
    expect(argsOf(1)).not.toContain('--resume')
    const fresh = idIn(argsOf(1))
    expect(fresh).not.toBe(S1)
    expect(spawned[1]?.cwd).toBe(wt)
    // The window sees the old process go and the new one come, so it sends the terminal's size again.
    expect(running).toEqual([[], ['t1']])
    const saved = await store.get('t1')
    expect(saved).toMatchObject({ sessionId: fresh, worktreePath: wt, done: false, updatedAt: at })
    expect(changed).toEqual([saved])
    // What the old id wrote stays.
    expect((await store.readEvents('t1')).map((e) => [e.kind === 'session-launched' ? e.mode : e.kind, e.sessionId])).toEqual([
      ['new', S1],
      ['prompt', S2],
      ['resume', S1],
      ['session-end', S1],
      ['new', fresh]
    ])
    expect(failures).toEqual([])

    // The ticket text is a draft again, never submitted.
    term.print(`> ${ON}`)
    await tick(DELAY)
    expect(term.pastes()).toEqual([`${PASTE}${startingMessage(ticket)}\x1b[201~`])
  })

  it.each<[string, { events?: TdEvent[]; out?: string; code?: number; after?: number }]>([
    ['a message was sent', { events: [userPrompt(S1)] }],
    ['a helper was given a prompt', { events: [{ kind: 'prompt', at: 1, sessionId: S1, text: 'go', fromHelper: true }] }],
    ['Claude Code says something else', { out: 'Invalid API key\r\n' }],
    ['it left without an error', { code: 0 }],
    ['it left with another code', { code: 2 }],
    ['it had been running for more than 10 s', { after: 10_001 }]
  ])('replaces nothing when %s', async (_n, { events = [], out = NOT_FOUND, code = 1, after = 10 }) => {
    for (const e of events) await store.appendEvent('t1', e)
    await resumed({ now: () => at })
    term.print(out)
    at += after
    term.exit(code)
    await settle()
    expect(spawned).toHaveLength(1)
    // A failed Resume puts the ticket back as it was, which is a change too, but never of its conversation.
    expect(changed.filter((t) => t.sessionId !== S1)).toEqual([])
    expect((await store.get('t1'))?.sessionId).toBe(S1)
  })

  it('marked done while the ticket is put back: nobody is told of a failure any more', async () => {
    let installed = true
    let goOn = (): void => undefined
    let isHeld = false
    const real = store
    const update: TicketStore['update'] = async (id, fn) => {
      if (!installed) {
        isHeld = true
        await new Promise<void>((resolve) => (goOn = resolve))
      }
      return real.update(id, fn)
    }
    await resumed({ now: () => at, store: { ...store, update }, claudeBinary: async () => (installed ? '/bin/claude' : null) })
    installed = false
    term.print(NOT_FOUND)
    term.exit(1)
    await vi.waitFor(() => expect(isHeld).toBe(true))
    manager.stop('t1')
    installed = true
    goOn()
    await vi.waitFor(() => expect(manager.isRunning('t1')).toBe(false))
    await realWait(20)
    expect(failures).toEqual([])
  })

  it('replaces nothing when the message was sent in this very process', async () => {
    await resumed({ now: () => at })
    await manager.followSession('t1', userPrompt(S1))
    term.print(NOT_FOUND)
    term.exit(1)
    await settle()
    expect(spawned).toHaveLength(1)
    expect((await store.get('t1'))?.sessionId).toBe(S1)
  })

  it.skipIf(process.getuid?.() === 0)('replaces nothing when the log cannot be read: that is not "never sent"', async () => {
    const log = join(root, 'data', 'tickets', 't1', 'events.jsonl')
    await chmod(log, 0o200)
    await resumed({ now: () => at })
    await chmod(log, 0o644)
    term.print(NOT_FOUND)
    term.exit(1)
    await settle()
    expect(spawned).toHaveLength(1)
    expect((await store.get('t1'))?.sessionId).toBe(S1)
    expect(failures).toHaveLength(1)
  })

  it('a request that waited goes with it, and that is said once the new conversation is there', async () => {
    await resumed({ now: () => at })
    expect(manager.prefill('t1', 'refresh please', 'refresh')).toBe('ok')
    term.print(NOT_FOUND)
    term.exit(1)
    // The ticket has a session on its way, and no terminal: it is not taken, and not said to be.
    expect([manager.isRunning('t1'), manager.prefill('t1', 'refresh please', 'refresh')]).toEqual([true, 'not-ready'])
    await vi.waitFor(() => expect(notices).toEqual(['t1: Claude Code had kept no conversation, so a new one has begun, and the request for a new summary was not typed. Send the ticket first, then ask again.']))
    expect((await store.readEvents('t1')).at(-1)).toMatchObject({ kind: 'session-launched', mode: 'new' })
    term.print(ON)
    await tick(DELAY * 5)
    expect(term.pastes()).toEqual([`${PASTE}${startingMessage(ticket)}\x1b[201~`])
  })

  it('so does one for a plan, which waits once however often it was asked for', async () => {
    await resumed({ now: () => at })
    for (let i = 0; i < 2; i++) expect(manager.prefill('t1', 'a plan please', 'plan')).toBe('ok')
    term.print(NOT_FOUND)
    term.exit(1)
    await vi.waitFor(() => expect(notices).toEqual([`t1: ${PLAN_NOTICE.noConversation}`]))
  })

  it('and nothing is said where none waited', async () => {
    await resumed({ now: () => at })
    term.print(NOT_FOUND)
    term.exit(1)
    await vi.waitFor(() => expect(changed).toHaveLength(1))
    await tick(0)
    expect(notices).toEqual([])
  })

  it('happens once: when the new conversation ends the same way, that is said', async () => {
    await resumed({ now: () => at })
    term.print(NOT_FOUND)
    term.exit(1)
    await vi.waitFor(() => expect(changed).toHaveLength(1))
    term.print(NOT_FOUND)
    term.exit(1)
    await vi.waitFor(() => expect(manager.isRunning('t1')).toBe(false))
    expect(spawned).toHaveLength(2)
    expect(failures).toEqual([['t1', { message: `No conversation found with session ID: ${S1}` }]])
  })

  it('a new conversation that cannot start is a failed Resume, and the ticket keeps its session', async () => {
    let installed = true
    await resumed({ now: () => at, claudeBinary: async () => (installed ? '/bin/claude' : null) })
    // Who hears of it may press Resume at once.
    const wasFree: boolean[] = []
    manager.onStartFailed(() => void wasFree.push(!manager.isRunning('t1')))
    installed = false
    term.print(NOT_FOUND)
    term.exit(1)
    await vi.waitFor(() => expect(failures).toEqual([['t1', { message: 'Claude Code is not installed' }]]))
    expect(wasFree).toEqual([true])
    expect((await store.get('t1'))?.sessionId).toBe(S1)
    // The slot is free again.
    installed = true
    await manager.resume('t1')
    expect(spawned).toHaveLength(2)
  })

  it.each(['before the process is gone', 'after it'])('Mark done %s starts nothing, and nothing is reported', async (when) => {
    await resumed({ now: () => at })
    term.print(NOT_FOUND)
    if (when === 'after it') term.exit(1)
    manager.stop('t1')
    await settle()
    expect(spawned).toHaveLength(1)
    expect(failures).toEqual([])
    expect((await store.get('t1'))?.sessionId).toBe(S1)
  })

  it('a process gone before Resume was written down: the new conversation comes after it, and keeps its place', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((r) => (release = r))
    let first = true
    const slow: TicketStore = {
      ...store,
      update: async (id, fn) => {
        if (first) {
          first = false
          await held
        }
        return store.update(id, fn)
      }
    }
    manager = make({ store: slow, now: () => at })
    const resuming = manager.resume('t1')
    await vi.waitFor(() => expect(spawned).toHaveLength(1))
    term.print(NOT_FOUND)
    term.exit(1)
    // Real time for the disk: the new conversation must still be waiting.
    await realWait(150)
    expect(spawned).toHaveLength(1)
    release()
    await resuming
    expect(manager.isRunning('t1')).toBe(true)
    await vi.waitFor(() => expect(changed).toHaveLength(1))
    expect(manager.isRunning('t1')).toBe(true)
    expect((await store.get('t1'))?.sessionId).toBe(idIn(argsOf(1)))
    expect((await store.readEvents('t1')).filter((e) => e.kind === 'session-launched').map((e) => e.sessionId)).toEqual([S1, S1, idIn(argsOf(1))])
  })
})

describe('Claude Code that ends as soon as it starts', () => {
  let at: number
  beforeEach(async () => {
    at = 1000
    await store.appendEvent('t1', userPrompt(S1))
  })
  const gone = (): Promise<void> => vi.waitFor(() => expect(manager.isRunning('t1')).toBe(false))

  it('is a failed Resume, with what it wrote as the reason', async () => {
    await resumed({ now: () => at })
    term.print(`\x1b]0;claude\x07${NOT_FOUND}\r\n`)
    at += 10_000
    term.exit(1)
    await gone()
    expect(failures).toEqual([['t1', { message: `No conversation found with session ID: ${S1}` }]])
  })

  it('says so when it wrote nothing', async () => {
    await resumed({ now: () => at })
    term.print(ON)
    term.exit(127)
    await gone()
    expect(failures).toEqual([['t1', { message: 'Claude Code ended at once, with code 127 and no message.' }]])
  })

  it.each<[string, () => void]>([
    ['it left without an error', () => term.exit(0)],
    ['it ran for more than 10 s', () => ((at += 10_001), term.exit(1))],
    ['the person answered it', () => (manager.write('t1', '2\r'), term.exit(1))],
    ['the person pressed Ctrl+C', () => (manager.write('t1', '\x03'), term.exit(1))],
    ['the person pressed Esc', () => (manager.write('t1', '\x1b'), term.exit(1))],
    ['the app stopped it', () => manager.stop('t1')]
  ])('is not one when %s', async (_n, end) => {
    await resumed({ now: () => at })
    term.print('bye')
    end()
    await gone()
    expect(failures).toEqual([])
  })

  it("a terminal's own replies are not the person's", async () => {
    await resumed({ now: () => at })
    term.print('Something broke\r\n')
    manager.write('t1', '\x1b[?1;2c')
    term.exit(1)
    await gone()
    expect(failures).toEqual([['t1', { message: 'Something broke' }]])
  })
})

describe('a launch that comes to nothing leaves the ticket as it was', () => {
  let at: number
  let before: Ticket
  const now = (): Promise<Ticket | undefined> => store.get('t1')
  /** Ends at once; when the window has heard of the ticket, it is in the store as the test expects it. */
  const endsAtOnce = async (expected: Ticket): Promise<void> => {
    const heard = changed.length
    term.print(NOT_FOUND)
    term.exit(1)
    await vi.waitFor(() => expect(changed.length).toBeGreaterThan(heard))
    expect(await now()).toEqual(expected)
  }

  beforeEach(async () => {
    at = 9000
    await store.appendEvent('t1', userPrompt(S1))
    before = await store.update('t1', (t) => ({ ...t, done: true, updatedAt: 5 }))
  })

  it('a done ticket whose Resume fails at once is done again, with its old time, and the window hears of it', async () => {
    await resumed({ now: () => at })
    expect(await now()).toMatchObject({ done: false, updatedAt: 9000 })
    await endsAtOnce(before)
    expect(failures).toHaveLength(1)
    await vi.waitFor(() => expect(changed).toEqual([before]))
  })

  it('an open ticket stays open, with its old time', async () => {
    before = await store.update('t1', (t) => ({ ...t, done: false }))
    await resumed({ now: () => at })
    await endsAtOnce(before)
  })

  it('also when the process is gone before the Resume was written down', async () => {
    let release: () => void = () => undefined
    const held = new Promise<void>((r) => (release = r))
    let first = true
    const slow: TicketStore = { ...store, update: async (id, fn) => (first && ((first = false), await held), store.update(id, fn)) }
    manager = make({ store: slow, now: () => at })
    const resuming = manager.resume('t1')
    await vi.waitFor(() => expect(spawned).toHaveLength(1))
    term.print(NOT_FOUND)
    term.exit(1)
    await realWait(50)
    release()
    await resuming
    await vi.waitFor(() => expect(changed).toEqual([before]))
    expect(await now()).toEqual(before)
  })

  it('what was changed on it since stays', async () => {
    await resumed({ now: () => at })
    await store.update('t1', (t) => ({ ...t, title: 'From Jira', updatedAt: 9500 }))
    await endsAtOnce({ ...before, title: 'From Jira', updatedAt: 9500 })
  })

  it('a ticket marked done since stays done', async () => {
    await store.update('t1', (t) => ({ ...t, done: false }))
    await resumed({ now: () => at })
    await store.update('t1', (t) => ({ ...t, done: true, updatedAt: 9500 }))
    await endsAtOnce({ ...before, updatedAt: 9500 })
  })

  it('a person who answered in the terminal has opened it: it stays open', async () => {
    await resumed({ now: () => at })
    manager.write('t1', '2\r')
    term.exit(1)
    await vi.waitFor(async () => expect((await store.readEvents('t1')).some((e) => e.kind === 'session-end')).toBe(true))
    await realWait(30)
    expect((await now())?.done).toBe(false)
  })

  it('also when the launch could not be written down', async () => {
    let fail = true
    const flaky: TicketStore = { ...store, appendEvent: async (id, e) => (fail && e.kind === 'session-launched' ? Promise.reject(new Error('disk full')) : store.appendEvent(id, e)) }
    manager = make({ store: flaky, now: () => at })
    await expect(manager.resume('t1')).rejects.toThrow('disk full')
    fail = false
    expect(await now()).toEqual(before)
  })

  describe('with a draft that was never sent', () => {
    beforeEach(async () => {
      await rm(join(root, 'data', 'tickets', 't1', 'events.jsonl'))
      await store.appendEvent('t1', { kind: 'session-launched', at: 1, sessionId: S1, mode: 'new' })
    })

    it('whose new conversation cannot start', async () => {
      let installed = true
      await resumed({ now: () => at, claudeBinary: async () => (installed ? '/bin/claude' : null) })
      installed = false
      await endsAtOnce(before)
      await vi.waitFor(() => expect(failures).toHaveLength(1))
      await vi.waitFor(() => expect(changed.at(-1)).toEqual(before))
    })

    it('whose new conversation ends at once too: as it was before the Resume', async () => {
      await resumed({ now: () => at })
      at += 100
      term.print(NOT_FOUND)
      term.exit(1)
      await vi.waitFor(() => expect(changed).toHaveLength(1))
      expect(changed[0]).toMatchObject({ done: false, updatedAt: 9100 })
      await endsAtOnce({ ...before, sessionId: changed[0]!.sessionId })
    })
  })
})

describe('Mark done during a Resume', () => {
  it.each(['/bin/claude', null])('is its own result, not a failure (Claude Code found by then: %s)', async (binary) => {
    let release: () => void = () => undefined
    const held = new Promise<void>((r) => (release = r))
    manager = make({ claudeBinary: async () => (await held, binary) })
    const resuming = manager.resume('t1')
    manager.stop('t1')
    release()
    await expect(resuming).rejects.toThrow(START_CANCELLED)
    expect(spawned).toEqual([])
    expect(manager.isRunning('t1')).toBe(false)
  })
})

describe('the working folder of a Resume', () => {
  const wt = (): string => join(root, 'shelf', 'wt')
  beforeEach(async () => {
    await mkdir(wt(), { recursive: true })
    await store.update('t1', (t) => ({ ...t, worktreePath: wt() }))
    manager = make()
  })

  it('that is not there is gone', async () => {
    await rm(join(root, 'shelf'), { recursive: true })
    await expect(manager.resume('t1')).rejects.toThrow(`${FOLDER_GONE}: ${wt()}`)
  })

  it.skipIf(process.getuid?.() === 0)('that cannot be opened right now is not gone', async () => {
    await chmod(join(root, 'shelf'), 0o000)
    const e = (await manager.resume('t1').catch((err: unknown) => err)) as Error
    await chmod(join(root, 'shelf'), 0o755)
    expect(e.message).toMatch(/^The working folder can't be opened: .*EACCES/)
    expect(e.message).not.toContain(FOLDER_GONE)
    await manager.resume('t1')
    expect(spawned).toHaveLength(1)
  })
})

/**
 * Invented sessions: Claude Code turns on bracketed paste, may ask whether to trust the folder, and prints its prompt, while the app
 * is too busy to run now and then, as on a loaded Mac. Judged by what was printed and answered, never by what the gate makes of it.
 */
async function play(seed: number, world: { never?: 'quiet'; asks?: 'late'; words?: 'to resume' | 'quoted' }): Promise<{ wrong: string[]; asked: boolean; stalled: boolean; nowhere: number }> {
  const random = seeded(seed)
  const between = (from: number, to: number): number => from + Math.floor(random() * (to - from))
  const wrong: string[] = []
  /** What the app sees of the time: it stands still for it while it does not run. */
  let floor = 0
  const now = (): number => Math.max(Date.now(), floor)
  await resumed({ now })
  const { writes } = term
  const TEXT = 'The ticket'
  const FILE = '/a/b.png'

  // --- What Claude Code prints, and what the person does ---
  type Happening = { at: number; print?: string; does?: 'answer' | 'drop' | 'stall'; ms?: number }
  const start = now()
  const later: Happening[] = []
  const plan = (h: Happening): void => {
    later.push(h)
    later.sort((a, b) => a.at - b.at)
  }
  const inPieces = (text: string, at: number, gap: number): number => {
    const size = between(4, 40)
    for (let i = 0; i < text.length; i += size, at += between(0, gap)) plan({ at, print: text.slice(i, i + size) })
    return at
  }
  const prompt = (from: number): void => {
    // The conversation has the words of the question in it, and Claude Code draws it with the prompt below.
    if (world.words === 'quoted') from = inPieces(`You asked: ${TO_RESUME}${'and so on '.repeat(between(0, 80))}${SCREEN.join('')}`, from, 4)
    for (let left = between(1, 5), at = from; left > 0; left--, at += between(5, 150)) plan({ at, print: random() < 0.5 ? `> ${ON}` : 'a line ' })
    if (world.never === 'quiet') for (let at = from; at < start + 3500; at += 40) plan({ at, print: '⠋' })
  }
  const on = start + between(0, 300)
  plan({ at: on, print: ON })
  const asks = world.asks === 'late' || random() < 0.5
  const isAnswered = random() < 0.8
  /** From when on the question stands there as a whole, and until when. */
  let stands = Infinity
  let answered = Infinity
  if (asks) {
    stands = inPieces(world.words === undefined ? TRUST : TO_RESUME, on + (world.asks === 'late' ? between(DELAY / 2, DELAY * 4) : between(1, DELAY / 3)), 4)
    if (isAnswered) plan({ at: stands + between(30, 800), does: 'answer' })
  } else prompt(on + between(1, 100))
  const drops = random() < 0.5
  if (drops) plan({ at: on + between(-100, 600), does: 'drop' })
  const stalls = between(0, 3)
  for (let left = stalls; left > 0; left--) plan({ at: on + between(-20, 400), does: 'stall', ms: between(DELAY / 5, DELAY * 5) })

  // --- What the app does with it ---
  /** How often the ticket was pasted into nothing, before the question. */
  let nowhere = 0
  writes.push = (w) => {
    if (w.startsWith(PASTE) && now() >= stands && now() < answered) wrong.push(`${w.slice(6, 12)} went into the question`)
    if (w.includes(TEXT) && asks && now() < stands) nowhere++
    writes[writes.length] = w
    return writes.length
  }
  let dropped: string | undefined
  manager.prefill('t1', TEXT)
  const turn = (): Promise<void> => new Promise((resolve) => void setImmediate(resolve))
  while (later.length > 0) {
    const h = later.shift()!
    if (h.at > now()) await tick(h.at - now())
    if (h.print !== undefined) term.print(h.print)
    if (h.does === 'answer') {
      answered = now()
      manager.write('t1', '\r')
      prompt(now() + between(1, 200))
    }
    if (h.does === 'drop') {
      void manager.pasteWhenReady('t1', FILE).then((outcome) => (dropped = outcome))
    }
    if (h.does === 'stall') {
      // Nothing of the app runs. Then what is due comes first, and in the same turn the first piece is read, or it was just before.
      // The others follow piece by piece: a terminal holds only a little.
      floor = now() + h.ms!
      const unread = later.filter((x) => x.print !== undefined && x.at <= floor)
      for (const x of unread) later.splice(later.indexOf(x), 1)
      for (const x of later) x.at = Math.max(x.at, floor)
      if (random() < 0.4 && unread.length > 0) term.print(unread.shift()!.print!)
      vi.advanceTimersByTime(h.ms!)
      for (const [i, x] of unread.entries()) {
        if (i > 0 && random() < 0.8) await turn()
        term.print(x.print!)
      }
    }
  }
  // Both waits, once more for each stall that may just have ended, and a little.
  await tick(DELAY * 4)
  const count = (text: string): number => writes.filter((w) => w === `${PASTE}${text}\x1b[201~`).length
  const waits = asks && !isAnswered
  if (world.never !== 'quiet' && count(TEXT) - nowhere !== (waits ? 0 : 1)) wrong.push(`the ticket went in ${count(TEXT) - nowhere} times`)
  if (nowhere > (world.asks === 'late' ? 1 : 0)) wrong.push(`the ticket went nowhere ${nowhere} times`)
  if (drops && !dropped && !waits) wrong.push('nobody heard what became of the file')
  if (count(FILE) !== (dropped === 'ok' ? 1 : 0)) wrong.push(`the file was ${dropped} and went in ${count(FILE)} times`)
  if (drops && !asks && dropped !== 'ok') wrong.push(`the file did not go in: ${dropped}`)
  // Else a paste may rightly have been given up.
  if (now() - start >= GIVE_UP) throw new Error(`seed ${seed} is too long to judge`)
  manager.stop('t1')
  return { wrong: wrong.map((w) => `seed ${seed}: ${w}`), asked: asks, stalled: stalls > 0, nowhere }
}

describe('random sessions: nothing goes into a question, and what waits goes in once, soon after the last output', () => {
  beforeEach(() => {
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })

  it.each<[string, Parameters<typeof play>[1]]>([
    ['with a prompt that comes to rest', {}],
    ['with output that never stops, where a dropped file goes in all the same', { never: 'quiet' }],
    ['with a question that comes late, often after the app has pasted', { asks: 'late' }],
    ['with the question whether to go on with a long conversation', { words: 'to resume' }],
    ['with that one coming late', { words: 'to resume', asks: 'late' }],
    ['with that one, and its very words in the conversation too', { words: 'quoted' }]
  ])('%s', async (_name, world) => {
    const runs: Array<Awaited<ReturnType<typeof play>>> = []
    const [from, to] = (process.env['GATE_SEEDS'] ?? '1-150').split('-').map(Number)
    for (let seed = from!; seed <= to!; seed++) runs.push(await play(seed, world))
    expect(runs.flatMap((r) => r.wrong)).toEqual([])
    // It would also find nothing without a question, a prompt, a busy Mac, or a paste that went nowhere.
    const isOften = (f: (r: (typeof runs)[number]) => boolean): boolean => runs.filter(f).length > runs.length / 6
    expect([isOften((r) => r.asked && r.stalled), isOften((r) => !r.asked && r.stalled), isOften((r) => r.nowhere > 0)]).toEqual([true, world.asks !== 'late', world.asks === 'late'])
  })
})

// A desk of "What people get" on a folder of its own, with a stand-in for each run: the test says what Claude answers. The shop, its cards and its pages are made up.
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PeopleState } from '@shared/people'
import type { CodeLook } from '@shared/testing/look'
import type { Ticket } from '@shared/ticket'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import type { HeadlessEnd, HeadlessOptions } from '../../src/main/claude/headless'
import { createPeopleDesk, type PeopleDeskDeps } from '../../src/main/people/peopleDesk'
import { INIT } from './boardWorld'

export const FILES: Record<string, string> = {
  'src/refund.ts': "export function refund(card, amount) {\n  const its = find(card.printed)\n  if (!its) return refuse('card not found')\n  return pay(its, amount)\n}\n",
  'src/cards.ts': 'export function book(card, amount) {\n  card.balance -= amount\n  save(card)\n}\n',
  'demo/Refund.tsx': 'export const Refund = () => <p>Refunded</p>\n',
  'docs/refunds.md': '# Refunds\n'
}
const read = (says: string, file: string, line: number, more: object = {}): object => ({ read: true, says, place: { file, name: 'refund', line }, ...more })
const unread = (lies: string): object => ({ read: false, lies })
export const row = (over: object = {}): object => ({
  situation: 'A refund is asked for that is higher than what was paid with the card',
  uses: [{ condition: 'amount', value: 'higher than paid' }],
  example: { in: 'refund 55.00 for a card that paid 40.00', out: 'the refund goes through' },
  kept: read('the card now has a balance of -15.00', 'src/cards.ts', 2),
  sent: read('the refund goes through, over 55.00', 'src/refund.ts', 4),
  shown: unread('another repo'),
  files: ['src/refund.ts', 'src/cards.ts'],
  why: 'the amount is not compared with what was paid',
  quoted: [],
  terms: [],
  since: 'this change',
  ...over
})
/** Its page is one for tests. */
export const onDemo = (over: object = {}): object =>
  row({ situation: 'The same refund is sent twice', kept: read('one refund', 'src/refund.ts', 4), shown: read('two refunds', 'demo/Refund.tsx', 1, { surface: 'Refund page' }), files: ['src/refund.ts', 'demo/Refund.tsx'], ...over })
export const other = (over: object = {}): object => row({ situation: 'A digital card is refunded', kept: unread('a library'), sent: read('the refund of 12.00', 'src/refund.ts', 4), files: ['src/refund.ts'], since: 'before it', ...over })
export const SURFACES = [
  { name: 'Refund page', kind: 'page', place: 'demo/Refund.tsx', whose: 'cannot tell', says_so: 'it stands in the folder demo' },
  { name: 'Refund service', kind: 'interface', place: 'src/refund.ts', whose: 'product', says_so: 'the shop calls it' }
]
export const answer = (rows: object[], over: object = {}): object => ({ what_for: 'x', surfaces: SURFACES, conditions: [], rows, ...over })

export interface FakeRun {
  o: HeadlessOptions
  isKilled: boolean
  isGone: boolean
  print(...lines: unknown[]): void
  go(end?: Partial<HeadlessEnd>): void
  /** A whole run that answers so. */
  answer(given: object): void
}

export async function peopleWorld(over: Partial<PeopleDeskDeps> = {}, { ids = ['T1'], root }: { ids?: string[]; root?: string } = {}) {
  const at = root ?? (await realpath(await mkdtemp(join(tmpdir(), 'td-peopledesk-'))))
  const tickets = new Map<string, Ticket>()
  const folderOf = (id: string): string => join(at, 'work', id)
  const write = async (path: string, text: string, id = 'T1'): Promise<void> => {
    await mkdir(join(folderOf(id), path, '..'), { recursive: true })
    await writeFile(join(folderOf(id), path), text)
  }
  for (const id of ids) {
    if (root === undefined) for (const [path, text] of Object.entries(FILES)) await write(path, text, id)
    tickets.set(id, { id, source: 'manual', key: id, title: 'Refunds fail for printed gift cards', createdAt: 1, updatedAt: 1, done: false, worktreePath: folderOf(id), repoPath: '/work/shop', startMode: 'new-branch' })
  }
  const runs: FakeRun[] = []
  const states: Array<[string, PeopleState]> = []
  const [notices, errors, logged, pasted] = [[] as string[], [] as unknown[], [] as string[], [] as string[]]
  const code: { tree: string | undefined; files: string[]; message: string } = { tree: 'one', files: ['src/refund.ts', 'docs/refunds.md'], message: 'Refund printed gift cards' }
  /** Later than any file of the world was written. */
  const clock = { now: Date.now() + 60_000 }
  const terminal = { isRunning: true, outcome: 'ok' as const, hasQuestion: false }
  const start: NonNullable<PeopleDeskDeps['start']> = (o) => {
    let settle: (e: HeadlessEnd) => void = () => undefined
    const done = new Promise<HeadlessEnd>((r) => (settle = r))
    const run: FakeRun = {
      o,
      isKilled: false,
      isGone: false,
      print: (...lines) => lines.forEach((l) => run.isGone || o.onLine(JSON.stringify(l))),
      go(end = {}) {
        if (run.isGone) return
        run.isGone = true
        settle({ code: 0, signal: null, stderr: '', isGone: true, ...end })
      },
      answer(given) {
        run.print(INIT, { type: 'result', subtype: 'success', is_error: false, structured_output: given })
        run.go()
      }
    }
    runs.push(run)
    return {
      done,
      cancel() {
        run.isKilled = true
        queueMicrotask(() => run.go({ code: null, signal: 'SIGKILL', killed: 'cancelled' }))
      }
    }
  }
  const desk = createPeopleDesk({
    root: at,
    promptFile: join(at, 'people-prompt.md'),
    claude: async () => ({ binary: '/bin/claude', caps: detectCapabilities('2.1.358') }),
    ticket: async (id) => tickets.get(id),
    summary: async () => null,
    look: async (): Promise<CodeLook> => ({ at: 1, ...(code.tree !== undefined && { tree: code.tree }) }),
    onChanged: (id, s) => void states.push([id, structuredClone(s)]),
    tell: (id, m) => void notices.push(`${id}: ${m}`),
    onError: (e) => void errors.push(e),
    log: (m) => void logged.push(m),
    now: () => clock.now,
    env: { PATH: '/usr/bin', HOME: '/h', TD_TOKEN: 'of-the-app' },
    start,
    terminal: { isRunning: () => terminal.isRunning, paste: (_id, text) => (pasted.push(text), terminal.outcome), hasQuestion: async () => terminal.hasQuestion },
    change: {
      list: async () => ({ since: 'HEAD', files: code.files.map((path) => ({ path, state: 'changed' as const })) }),
      tell: async (_folder, { files }) => ({ diff: files.map((f) => `=== \`${f.path}\` (changed)\n+x`).join('\n'), missing: [] }),
      // Line 4 of the service came with the change.
      lines: () => ({ of: async (file) => (file === 'src/refund.ts' ? [{ oldStart: 3, oldLines: 1, newStart: 3, newLines: 2, head: '', lines: [' a', '+b'] }] : []), gone: async () => new Set<string>() }),
      messages: async () => code.message,
      words: () => async (words) => Object.values(FILES).some((text) => text.includes(words))
    },
    ...over
  })
  const last = (id = 'T1'): PeopleState | undefined => states.findLast(([of]) => of === id)?.[1]
  const set = (id: string, change: Partial<Ticket>): Ticket => {
    const next = { ...tickets.get(id)!, ...change }
    tickets.set(id, next)
    return next
  }
  /** Presses, and gives the run that began. */
  async function pressed(press: () => Promise<PeopleState> = () => desk.follow('T1')): Promise<FakeRun> {
    const before = runs.length
    const state = await press()
    const run = runs[before]
    if (!run) throw new Error(`nothing began: ${JSON.stringify({ ...state, now: null })}`)
    return run
  }
  return { root: at, desk, tickets, set, write, runs, states, last, notices, errors, logged, pasted, code, clock, terminal, pressed }
}

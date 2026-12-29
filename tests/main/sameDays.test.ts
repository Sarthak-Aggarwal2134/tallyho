// Random days of tickets in one repo, with real git, beside a plain model of what each has changed: they start, edit the same files or others,
// commit, move a file, take in what main has, are done and are opened again. What the desk tells at the end of a turn has to be what the model says.
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { SameFile } from '@shared/sameFile'
import type { Ticket } from '@shared/ticket'
import { createPairReader } from '../../src/main/same/readPairs'
import { createSameDesk } from '../../src/main/same/sameDesk'

const DAYS = Number(process.env['SEEDS'] ?? 6)
const FIRST = Number(process.env['FIRST'] ?? 1)
const STEPS = 26
const FILES = ['a.ts', 'b.ts', 'c.ts']
/** Where a ticket can move the first of them. */
const MOVED = 'lib/a.ts'
const PATHS = [...FILES, MOVED]
/** Lines of each file that somebody may change, so far from each other that git takes them apart. */
const PLACES = [5, 15, 25, 35]

const exec = promisify(execFile)
const git = async (cwd: string, ...args: string[]): Promise<void> =>
  void (await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd }))

/** What stands at each place of each file; '' as at the beginning, and null for a file that is not there. */
type Code = Record<string, string[] | null>
const START: Code = { ...Object.fromEntries(FILES.map((f) => [f, PLACES.map(() => '')])), [MOVED]: null }
const textOf = (places: string[]): string => Array.from({ length: 40 }, (_, i) => `${places[PLACES.indexOf(i + 1)] || `line ${i + 1}`}\n`).join('')
const copy = (code: Code): Code => structuredClone(code)

interface AtWork {
  ticket: Ticket
  code: Code
  /** Which state of main its branch has in it. */
  began: number
  isDirty: boolean
}

let root: string
let repo: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-same-days-')))
  repo = join(root, 'repo')
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))

/** What the model says of two tickets: by file, the word about the lines, or nothing when nobody can say. */
function shared(one: AtWork, two: AtWork, mains: Code[]): Record<string, string> {
  const found: Record<string, string> = {}
  const base = mains[Math.min(one.began, two.began)]!
  for (const file of PATHS) {
    const [b, x, y, mainOfOne, mainOfTwo] = [base[file]!, one.code[file]!, two.code[file]!, mains[one.began]![file]!, mains[two.began]![file]!]
    const differs = (p: string[] | null, q: string[] | null): boolean => JSON.stringify(p) !== JSON.stringify(q)
    if (!differs(x, mainOfOne) || !differs(y, mainOfTwo) || !differs(x, b) || !differs(y, b)) continue
    // One that is not there on a side, or was not there before, can have come from elsewhere or gone there.
    if (!b || !x || !y || !mainOfOne || !mainOfTwo) {
      found[file] = 'unknown'
      continue
    }
    const clash = (p: string[], q: string[]): boolean => p.some((v, i) => v !== b[i] && q[i] !== b[i] && v !== q[i])
    if (!differs(x, y)) found[file] = 'unknown'
    else if (!clash(x, y)) found[file] = 'other'
    // One of them clashes with what the other has from main: whose lines these are, nobody can say.
    else found[file] = clash(x, mainOfTwo) || clash(y, mainOfOne) ? 'unknown' : 'same'
  }
  return found
}

it.each(Array.from({ length: DAYS }, (_, i) => FIRST + i))('day %i', async (seed) => {
  let state = seed * 2654435761
  const random = (n: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9) | 0
    return ((state ^ (state >>> 13)) >>> 0) % n
  }
  await mkdir(repo, { recursive: true })
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, '.gitignore'), '.claude/\n')
  for (const f of FILES) await writeFile(join(repo, f), textOf(START[f]!))
  await git(repo, 'add', '-A')
  await git(repo, 'commit', '-qm', 'first')
  const mains: Code[] = [copy(START)]
  const all: AtWork[] = []
  const told = new Map<string, SameFile>()
  let looksOver = 0
  const read = createPairReader({ limitMs: 20_000, root })
  const desk = createSameDesk({
    ticket: async (id) => all.find((t) => t.ticket.id === id)?.ticket,
    tickets: async () => all.map((t) => t.ticket),
    readPairs: (...args) => read(...args).finally(() => void setTimeout(() => looksOver++)),
    readAway: async () => [],
    saveAway: async () => undefined,
    onChanged: (view) => void told.set(view.ticketId, view),
    // No look takes any time here, so none has to wait after it.
    now: () => 0,
    onError: (e) => {
      throw e
    }
  })
  const log: string[] = []
  const pick = (): AtWork | undefined => all[random(Math.max(all.length, 1))]
  const change = (t: AtWork, more: Partial<Ticket>): void => {
    t.ticket = { ...t.ticket, ...more }
    desk.onTicket(t.ticket)
  }
  const edit = async (folder: string, code: Code, who: string, step: number): Promise<void> => {
    const there = PATHS.filter((f) => code[f])
    const [file, at] = [there[random(there.length)]!, random(PLACES.length)]
    // Now and then two do the very same, or somebody takes a change back.
    code[file]![at] = ['', 'alike', `${who} ${step}`, `${who} ${step}`, `${who} ${step}`][random(5)]!
    await writeFile(join(folder, file), textOf(code[file]!))
    log.push(`${who} edits ${file} at ${at}: "${code[file]![at]!}"`)
  }

  for (let step = 0; step < STEPS; step++) {
    const what = random(13)
    const t = pick()
    if ((what === 0 && all.length < 4) || all.length < 2) {
      const id = `T-${all.length + 1}`
      const folder = join(repo, '.claude', 'worktrees', id)
      await git(repo, 'worktree', 'add', '-q', '-b', id.toLowerCase(), folder, 'main')
      all.push({ ticket: { id, source: 'manual', key: id, title: id, createdAt: 0, updatedAt: 0, done: false, repoPath: repo, worktreePath: folder, branch: id.toLowerCase(), startMode: 'new-branch' }, code: copy(mains.at(-1)!), began: mains.length - 1, isDirty: false })
      log.push(`${id} starts`)
    } else if (what === 1) {
      const next = copy(mains.at(-1)!)
      await edit(repo, next, 'main', step)
      await git(repo, 'commit', '-qam', `main ${step}`).then(() => mains.push(next), () => undefined)
    } else if (what === 2 && t && t.began < mains.length - 1) {
      // Only where git can: a clash of a ticket with main is nothing to look at here.
      const [from, to] = [mains[t.began]!, mains.at(-1)!]
      // With a file that was moved here and changed there, git finds its own way.
      const isClash = FILES.some((f) => (t.code[f] === null ? JSON.stringify(to[f]) !== JSON.stringify(from[f]) : PLACES.some((_, i) => t.code[f]![i] !== from[f]![i] && to[f]![i] !== from[f]![i] && t.code[f]![i] !== to[f]![i])))
      if (isClash) continue
      if (t.isDirty) await git(t.ticket.worktreePath!, 'add', '-A')
      if (t.isDirty) await git(t.ticket.worktreePath!, 'commit', '-qm', `before ${step}`).catch(() => undefined)
      await git(t.ticket.worktreePath!, 'merge', '-q', '--no-edit', 'main')
      for (const f of FILES) if (t.code[f]) t.code[f] = t.code[f].map((v, i) => (v !== from[f]![i] ? v : to[f]![i]!))
      Object.assign(t, { began: mains.length - 1, isDirty: false })
      log.push(`${t.ticket.id} takes in main`)
    } else if (what === 3 && t) {
      change(t, { done: !t.ticket.done })
      log.push(`${t.ticket.id} is ${t.ticket.done ? 'done' : 'open again'}`)
    } else if (what === 4 && t?.isDirty) {
      await git(t.ticket.worktreePath!, 'add', '-A')
      await git(t.ticket.worktreePath!, 'commit', '-qm', `work ${step}`).catch(() => undefined)
      t.isDirty = false
      log.push(`${t.ticket.id} commits`)
    } else if (what === 12 && t?.code['a.ts']) {
      const folder = t.ticket.worktreePath!
      await mkdir(join(folder, 'lib'), { recursive: true })
      await rename(join(folder, 'a.ts'), join(folder, MOVED))
      Object.assign(t.code, { [MOVED]: t.code['a.ts'], 'a.ts': null })
      t.isDirty = true
      log.push(`${t.ticket.id} moves a.ts`)
    } else if (t) {
      await edit(t.ticket.worktreePath!, t.code, t.ticket.id, step)
      t.isDirty = true
    }

    // The turn of one of them is over.
    const of = pick()
    if (!of) continue
    const before = looksOver
    desk.onEvent(of.ticket.id, { kind: 'turn-stop', at: step, sessionId: 's', backgroundTasks: [] } as unknown as TdEvent)
    if (!of.ticket.done) await expect.poll(() => looksOver, { timeout: 20_000, interval: 5 }).toBe(before + 1)
    await new Promise((r) => setTimeout(r, 10))
    const wanted = Object.fromEntries(
      all.flatMap((x) => {
        const files = x === of || x.ticket.done || of.ticket.done ? {} : shared(of, x, mains)
        return Object.keys(files).length > 0 ? [[x.ticket.id, files]] : []
      })
    )
    const said = Object.fromEntries((told.get(of.ticket.id)?.others ?? []).map((o) => [o.ticketId, Object.fromEntries(o.files.map((f) => [f.path, f.lines ?? 'unknown']))]))
    expect(said, `day ${seed}, ${of.ticket.id}:\n${log.join('\n')}`).toEqual(wanted)
    // The other one of each pair was told the same.
    for (const [id, files] of Object.entries(wanted)) expect(Object.fromEntries(told.get(id)!.others.find((o) => o.ticketId === of.ticket.id)!.files.map((f) => [f.path, f.lines ?? 'unknown'])), log.join('\n')).toEqual(files)
    // Nothing is said of one that is done.
    for (const view of told.values()) for (const o of view.others) expect(all.find((x) => x.ticket.id === o.ticketId)!.ticket.done, log.join('\n')).toBe(false)
  }
}, 120_000)

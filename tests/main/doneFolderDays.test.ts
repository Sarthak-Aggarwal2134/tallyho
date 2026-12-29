// Random days with real git, in throwaway repos: tickets are marked done, taken back, opened in the middle of it, resumed; files are written, staged,
// committed, pushed, sent through a filter; repos are made inside, commits rebased on no branch; two tickets have one folder; the app quits in the middle.
// Beside it stand books of what was written, kept with plain files and git's own words and by none of the app's functions. After each step all of it has to
// be somewhere still.
import { execFile } from 'node:child_process'
import { access, chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, afterEach, expect, it } from 'vitest'
import { DONE_FOLDER } from '@shared/doneFolder'
import type { Ticket } from '@shared/ticket'
import { reopened } from '@shared/todo'
import { createDoneDesk, type DoneDesk } from '../../src/main/git/doneDesk'
import { createRemover, type Remover } from '../../src/main/git/removeFolder'
import type { SessionManager } from '../../src/main/sessions/sessionManager'
import { markDone } from '../../src/main/watcher/slackTicket'
import { sessionWorld, type World } from './sessionWorld'

const SEEDS = Number(process.env['SEEDS'] ?? 4)
const FIRST = Number(process.env['FIRST'] ?? 1)
const STEPS = 36

const exec = promisify(execFile)
const git = async (cwd: string, ...args: string[]): Promise<string> => (await exec('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, maxBuffer: 1e8 })).stdout
const isThere = (path: string): Promise<boolean> => access(path).then(() => true, () => false)
const quiet = (work: Promise<unknown>): Promise<unknown> => work.catch(() => undefined)
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

let w: World
/** Folders that nobody may read, for a while. */
const closed = new Set<string>()
afterEach(async () => {
  for (const f of closed) await quiet(chmod(f, 0o700))
  closed.clear()
  await w.end()
})

/** What the days have come to, over all of them: a rule that is never put to the test holds by itself. */
const seen: Record<string, number> = {}
const count = (what: string): void => void (seen[what] = (seen[what] ?? 0) + 1)
afterAll(() => {
  if (process.env['SEEDS']) console.log(JSON.stringify(seen, null, 1))
})

it.each(Array.from({ length: SEEDS }, (_, i) => FIRST + i))('day %i: nothing that was written is ever gone', async (seed) => {
  let state = seed * 7919
  const random = (n: number): number => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
    return Math.floor((state / 0x7fffffff) * n) % n
  }
  const pick = <T,>(all: readonly T[]): T => all[random(all.length)]!

  w = await sessionWorld()
  await writeFile(join(w.repo, '.gitignore'), '.claude/\n*.env\nnode_modules/\nnotes/\nbuild/\n')
  // As nbstripout does it: what a notebook has printed never gets into a commit.
  await writeFile(join(w.repo, '.gitattributes'), '*.nb filter=strip\n')
  await git(w.repo, 'config', 'filter.strip.clean', 'grep -v ^output')
  await git(w.repo, 'config', 'filter.strip.smudge', 'cat')
  await writeFile(join(w.repo, 'n.nb'), 'code\n')
  await mkdir(join(w.repo, 'pkg'))
  await writeFile(join(w.repo, 'pkg', 'a.txt'), 'a')
  await git(w.repo, 'add', '.')
  await git(w.repo, 'commit', '-m', 'ignore')
  await git(w.root, 'init', '--bare', '-b', 'main', 'origin.git')
  await git(w.repo, 'remote', 'add', 'origin', join(w.root, 'origin.git'))
  await git(w.repo, 'push', '-u', 'origin', 'main')
  await writeFile(join(w.repo, 'same.env'), 'the same everywhere')
  const place = (key: string): string => join(w.repo, '.claude', 'worktrees', key)
  // In a third of the days A and C have one folder, as two tickets with one key do.
  const isShared = seed % 3 === 0
  const folderOf: Record<string, string> = { a: place('A'), b: place('B'), c: place(isShared ? 'A' : 'C') }
  const branchOf: Record<string, string> = { a: 'a', b: 'b', c: isShared ? 'a' : 'c' }
  for (const key of isShared ? ['a', 'b'] : ['a', 'b', 'c']) await git(w.repo, 'worktree', 'add', '-b', key, folderOf[key]!, 'main')
  for (const [i, id] of ['a', 'b', 'c'].entries()) await w.ticket(id, { worktreePath: folderOf[id]!, branch: branchOf[id]!, startMode: 'new-branch', sessionId: `${i + 1}1111111-1111-4111-8111-111111111111` })
  // In half of the days the repo has a clean-up command. In the folder it takes only what is made again, and outside of it something that is not.
  const outside = join(w.root, 'outside')
  const commands = ['one', 'two'].map((name) => `rm -rf node_modules; echo ${name} >> '${outside}'`)
  const setCommand = (command: string | undefined): Promise<void> => w.settings(command === undefined ? {} : { setupCommand: 'mkdir -p node_modules && echo x > node_modules/setup', cleanupCommand: command })
  await setCommand(random(2) === 0 ? commands[0] : undefined)

  /** The books: files that only their folder has, by path, and all commits that were made. */
  const files = new Map<string, string>()
  const commits = new Set<string>()
  /** How often the user has said yes to each clean-up command, with its words before him. */
  const agreed = new Map<string, number>()
  const agree = (command: string | undefined): void => void (command !== undefined && agreed.set(command, (agreed.get(command) ?? 0) + 1))
  /** Tickets that he opened while their folder went, or right after that. */
  const reopenedLate = new Set<string>()
  /** Folders with a cache of pytest in them, which keeps none. */
  const withCache = new Set<string>()
  /** Folders in which an editor saves once the app has looked at all of it. */
  const savesLate = new Set<string>()
  /** What was done so far, and which tickets were open all the while in the step before. */
  const done: string[] = []
  const open = new Map<string, boolean>()
  let n = 0
  let isSomebodyIn: string | undefined

  let manager!: SessionManager
  let desk!: DoneDesk
  let remover!: Remover
  let timers: Array<() => void> = []
  const underWay: Array<Promise<unknown>> = []
  function begin(): void {
    const mine: Array<() => void> = []
    timers = mine
    const its = w.manager()
    manager = its
    remover = createRemover({
      store: w.store,
      sessions: its,
      withoutSide: (_ids, work) => work(),
      whoIsIn: { claude: async (folder) => (folder === isSomebodyIn ? 'Claude Code is open in it in a terminal' : undefined), programs: async () => undefined },
      changed: (t) => d.onTicket(t),
      now: () => Date.now()
    })
    const d = createDoneDesk({
      choice: async () => (await w.store.readSettings({ fresh: true })).doneFolder,
      remover: {
        mayGo: remover.mayGo,
        removeOf: (id, isStill, told) =>
          remover.removeOf(
            id,
            async () => {
              if (savesLate.delete(folderOf[id]!)) await book(folderOf[id]!, 'local.env', `late ${++n}`)
              return isStill()
            },
            told
          )
      },
      makeAgain: its.makeAgain,
      onTicket: (t) => d.onTicket(t),
      onChanged: (id, s) => {
        if (s?.is === 'gone' && withCache.delete(folderOf[id]!)) count('gone with a cache of pytest')
        if (s) count(s.is === 'stays' ? `stays: ${s.why.replace(/^\d+ (?=files? )/, '').replace(/(?<=^only this folder has ).+(?=, which)/, 'files').replace(/commit \w+/, 'commit').slice(0, 60)}` : s.is)
      },
      setTimer: (fn) => {
        mine.push(fn)
        return () => void mine.splice(mine.indexOf(fn), mine.includes(fn) ? 1 : 0)
      },
      onError: (e) => {
        throw e
      }
    })
    desk = d
    its.onTicketChanged((t) => d.onTicket(t))
  }
  begin()

  /** The page can have been open since before a change in Settings. */
  const pressButton = (id: string): Promise<unknown> => {
    const told = pick([undefined, ...commands])
    agree(told)
    return desk.removeNow(id, told)
  }
  const stateOf = (id: string): string | undefined => desk.list().find((x) => x.ticketId === id)?.state.is
  /** By news; by "Reopen" and "Undo" the desk calls it. */
  const reopen = async (id: string): Promise<Ticket> => {
    const t = await w.store.update(id, (cur) => reopened(cur, Date.now()))
    if (stateOf(id) === 'going') reopenedLate.add(id)
    desk.onTicket(t)
    return t
  }
  const undo = async (id: string): Promise<unknown> => {
    if (stateOf(id) === 'gone') reopenedLate.add(id)
    return desk.undo(id, () => reopen(id))
  }
  const markIt = async (id: string): Promise<{ marked: Promise<void> }> => {
    const t = await w.store.update(id, (cur) => markDone(cur, Date.now()))
    open.delete(id)
    manager.stop(id)
    desk.onTicket(t)
    return { marked: desk.marked(id) }
  }
  const answer = (id: string, isYes: boolean): void => {
    const state = desk.list().find((x) => x.ticketId === id)?.state
    if (isYes && state?.is === 'asks') agree(state.runs)
    desk.answer(id, isYes)
  }
  const settled = async (): Promise<void> => {
    await Promise.all(underWay.splice(0))
    while (desk.ending()) await desk.ending()
    for (let i = 0; i < 1500 && desk.list().some((x) => x.state.is === 'comes-back' || x.state.is === 'going'); i++) await pause(10)
  }
  const write = async (folder: string, path: string, text: string): Promise<void> => {
    await mkdir(dirname(join(folder, path)), { recursive: true })
    await writeFile(join(folder, path), text)
  }
  /** Only this folder has it from now on. */
  const book = async (folder: string, path: string, text: string): Promise<void> => {
    await write(folder, path, text)
    files.set(join(folder, path), text)
  }
  /** As pytest, mypy and ruff do it: git has a line for each thing in the folder, and none for the folder. */
  const writeCache = async (folder: string, name: string): Promise<void> => {
    await write(folder, `${name}/.gitignore`, '*\n')
    await write(folder, `${name}/CACHEDIR.TAG`, 'Signature: 8a477f597d28d172789f06886806bc55\n')
    await write(folder, `${name}/v/x`, `${n}`)
  }
  /** git itself puts another notebook there when it changes the branch, and that is not the app's doing. */
  const seeNotebook = async (folder: string): Promise<void> => {
    const path = join(folder, 'n.nb')
    if (files.has(path)) files.set(path, await readFile(path, 'utf8').catch(() => 'GONE'))
  }
  const forget = (from: string): void => {
    for (const path of [...files.keys()]) if (path.startsWith(`${from}/`)) files.delete(path)
  }

  /** What only this folder has after it, each in another way. */
  const leftBehind: Record<string, (id: string, folder: string) => Promise<unknown>> = {
    'an ignored file': (_id, folder) => book(folder, pick(['local.env', `notes/${n}.md`, 'notes/deep/x', `notes/build/${n}.md`, 'notes/node_modules/x']), `ignored ${++n}`),
    'an editor saves in the last moment': async (_id, folder) => void savesLate.add(folder),
    'a notebook runs, and is committed': async (_id, folder) => {
      await book(folder, 'n.nb', `code ${++n}\noutput ${n}\n`)
      await commit(folder)
      if (random(2) === 0) await git(folder, 'push', '-u', 'origin', 'HEAD')
    },
    'a repo of its own inside': async (_id, folder) => {
      const at = pick(['node_modules/lib', 'build/_deps/lib', 'pkg', '.ruff_cache/lib'])
      if (at.startsWith('.ruff_cache')) await writeCache(folder, '.ruff_cache')
      await mkdir(join(folder, at), { recursive: true })
      await git(join(folder, at), 'init', '-b', 'main')
      await write(folder, `${at}/own.txt`, `${++n}`)
      await git(join(folder, at), 'add', '-A')
      await git(join(folder, at), 'commit', '-m', `own ${n}`)
      // The commit has it, and the repo around this one sees nothing.
      await rm(join(folder, at, 'own.txt'))
      files.set(join(folder, at, '.git', 'HEAD'), await readFile(join(folder, at, '.git', 'HEAD'), 'utf8'))
    },
    'notes in a folder that only has the name of a cache': async (_id, folder) => {
      await write(folder, '.mypy_cache/.gitignore', '*\n')
      await book(folder, '.mypy_cache/notes.md', `notes ${++n}`)
    },
    'a folder that nobody may read': async (_id, folder) => {
      await write(folder, 'closed/f', 'x')
      await chmod(join(folder, 'closed'), 0)
      closed.add(join(folder, 'closed'))
    },
    'a rebase on no branch, and back': async (id, folder) => {
      await git(folder, 'switch', branchOf[id]!)
      await write(folder, `mine-${++n}.txt`, 'x')
      await commit(folder)
      await git(folder, 'push', '-u', 'origin', 'HEAD')
      await git(w.repo, 'commit', '--allow-empty', '-m', `main goes on ${n}`)
      await git(folder, 'switch', '--detach')
      await git(folder, 'rebase', 'main')
      const made = (await git(folder, 'rev-parse', 'HEAD')).trim()
      commits.add(made)
      onNone.push(made)
      await git(folder, 'switch', branchOf[id]!)
      await seeNotebook(folder)
    }
  }
  /** Commits that may be on no branch. */
  const onNone: string[] = []
  const tidyUp = async (folder: string): Promise<void> => {
    for (const id of onNone.splice(0)) await git(w.repo, 'tag', `kept-${id}`, id)
    if (closed.delete(join(folder, 'closed'))) await chmod(join(folder, 'closed'), 0o700)
    files.delete(join(folder, 'local.env'))
    for (const path of ['local.env', 'notes', 'closed', 'node_modules/lib', 'build/_deps', 'pkg/.git', '.mypy_cache', '.ruff_cache']) {
      forget(join(folder, path))
      await rm(join(folder, path), { recursive: true, force: true, maxRetries: 5 })
    }
    if (!files.has(join(folder, 'n.nb'))) return
    files.delete(join(folder, 'n.nb'))
    await git(folder, 'show', 'HEAD:n.nb').then((text) => write(folder, 'n.nb', text))
    await git(folder, 'add', 'n.nb')
  }

  /** What the user, Claude and time can do to one ticket. Those with `folder` need it to be there. */
  const acts: Array<[name: string, weight: number, needsFolder: boolean, run: (id: string, folder: string) => Promise<unknown>]> = [
    [
      'mark done',
      9,
      false,
      async (id) => {
        const { marked } = await markIt(id)
        if (random(3) > 0) await marked
        else underWay.push(marked)
      }
    ],
    [
      'opened in the middle of it',
      3,
      true,
      async (id) => {
        await (await markIt(id)).marked
        if (stateOf(id) === 'asks') answer(id, true)
        timers.splice(0).forEach((fn) => fn())
        await pause(random(1500))
        if (random(2) === 0) await undo(id)
        else await reopen(id)
      }
    ],
    ['time passes', 8, false, async () => void timers.splice(0).forEach((fn) => fn())],
    ['time passes, and it is over', 6, false, async () => (timers.splice(0).forEach((fn) => fn()), settled())],
    ['undo, or reopen', 5, false, undo],
    ['opened by news', 1, false, reopen],
    [
      'resume',
      3,
      false,
      async (id) => {
        try {
          desk.onTicket(await manager.resume(id))
          count('resumed')
        } catch (e) {
          if (!String(e).includes('folder is gone')) return
          const look = await manager.lookAtFolder(id)
          if (look.is !== 'gone') return
          const r = await manager.restore(id, look.seal)
          if (!r.ok) return
          desk.onTicket(r.ticket)
          count('restored')
        }
      }
    ],
    ['the session ends', 3, false, async (id) => manager.stop(id)],
    ['yes, or no', 4, false, async (id) => answer(id, random(4) > 0)],
    ['the button in Worktrees', 2, false, pressButton],
    ['another clean-up command, or none', 1, false, () => setCommand(pick([undefined, ...commands]))],
    ['another setting', 1, false, async () => w.store.writeSettings({ ...(await w.store.readSettings()), doneFolder: random(3) === 0 ? pick(DONE_FOLDER) : 'remove' })],
    [
      'a quit',
      1,
      false,
      async () => {
        desk.stop()
        manager.stopAll()
        await desk.ending()
        begin()
        count('quit')
      }
    ],
    ['somebody opens a terminal there, or closes it', 1, false, async (_id, folder) => void (isSomebodyIn = isSomebodyIn === undefined ? folder : undefined)],
    ['an edit', 1, true, (_id, folder) => book(folder, 'a.txt', `edit ${++n}`)],
    ['a new file', 1, true, (_id, folder) => book(folder, `new-${++n}.txt`, `new ${n}`)],
    ...Object.entries(leftBehind).map(([name, run]): [string, number, boolean, typeof run] => [name, 1, true, run]),
    [
      'all is pushed, one thing is left behind, and the ticket is done',
      8,
      true,
      async (id, folder) => {
        await tidyUp(folder)
        await quiet(git(folder, 'switch', branchOf[id]!))
        await seeNotebook(folder)
        await commit(folder)
        await git(folder, 'push', '-u', 'origin', 'HEAD')
        const what = random(4) === 0 ? 'nothing' : pick(Object.keys(leftBehind))
        done.push(what)
        await leftBehind[what]?.(id, folder)
        await (await markIt(id)).marked
        // Settings are open beside it, and the page with the button can be older than they are.
        if (random(3) === 0) await setCommand(pick(commands))
        if (random(4) === 0) await pressButton(id)
        if (stateOf(id) === 'asks') answer(id, true)
        timers.splice(0).forEach((fn) => fn())
        await settled()
      }
    ],
    ['one that the main checkout has too', 2, true, (_id, folder) => write(folder, 'same.env', 'the same everywhere')],
    ['pytest writes its cache', 3, true, async (_id, folder) => (await writeCache(folder, '.pytest_cache'), void withCache.add(folder))],
    ['what a build and a package manager write', 3, true, async (_id, folder) => (await write(folder, 'node_modules/x/i.js', `${n}`), await write(folder, 'build/out.o', `${n}`))],
    ['git add', 1, true, (_id, folder) => git(folder, 'add', '-A')],
    ['he tidies up', 5, true, (_id, folder) => tidyUp(folder)],
    ['a commit', 5, true, (_id, folder) => commit(folder)],
    [
      'a commit on no branch, and back',
      1,
      true,
      async (id, folder) => {
        await commit(folder)
        await git(folder, 'switch', '--detach')
        await write(folder, `loose-${++n}.txt`, 'x')
        await commit(folder)
        onNone.push((await git(folder, 'rev-parse', 'HEAD')).trim())
        if (random(3) === 0) return
        await git(folder, 'switch', branchOf[id]!)
        await seeNotebook(folder)
        if (random(2) === 0) await git(folder, 'push', '-u', 'origin', 'HEAD')
      }
    ],
    ['back on its branch', 3, true, async (id, folder) => (await git(folder, 'switch', branchOf[id]!), seeNotebook(folder))],
    [
      'its branch is merged on the server, and deleted there',
      1,
      true,
      async (id, folder) => {
        await git(folder, 'push', '-u', 'origin', 'HEAD')
        await git(folder, 'push', 'origin', `:${branchOf[id]!}`)
        await git(folder, 'fetch', '--prune')
        await commit(folder)
      }
    ],
    ['another branch gets what is loose', 1, true, (_id, folder) => git(folder, 'branch', `kept-${++n}`)],
    ['a push', 7, true, (_id, folder) => git(folder, 'push', '-u', 'origin', 'HEAD')]
  ]
  async function commit(folder: string): Promise<void> {
    await git(folder, 'add', '-A')
    await git(folder, 'commit', '--allow-empty', '-m', `work ${++n}`)
    commits.add((await git(folder, 'rev-parse', 'HEAD')).trim())
    // Written down by git from here on, if it has the very same. What it ignores it has not, nor what its filter left out.
    for (const [path, text] of [...files]) {
      if (!path.startsWith(`${folder}/`)) continue
      if ((await git(folder, 'show', `HEAD:${path.slice(folder.length + 1)}`).catch(() => undefined)) === text) files.delete(path)
    }
  }

  const drawn = acts.flatMap((act) => Array<typeof act>(act[1]).fill(act))
  let last = ''
  for (let step = 0; step < STEPS; step++) {
    const id = pick(['a', 'b', 'c'])
    const folder = folderOf[id]!
    const [name, , needsFolder, run] = pick(drawn)
    // Nobody writes into a folder in the very moment in which git deletes it.
    if (needsFolder || name === 'an edit') await settled()
    if (needsFolder && !(await isThere(join(folder, '.git')))) continue
    done.push(`${name} (${id})`)
    const before = new Map(await Promise.all(Object.values(folderOf).map(async (f) => [f, await isThere(f)] as const)))
    await quiet(run(id, folder))
    if (random(3) === 0) await pause(random(120))

    const day = `day ${seed}: ${done.join(', ')}`
    for (const [path, text] of files) expect(await readFile(path, 'utf8').catch(() => 'GONE'), `${path} after ${day}`).toBe(text)
    // What the clean-up command deletes outside of the folder goes only after a yes to that command.
    const ran = (await readFile(outside, 'utf8').catch(() => '')).split('\n')
    for (const [i, name] of ['one', 'two'].entries()) expect(ran.filter((l) => l === name).length, `${name} after ${day}`).toBeLessThanOrEqual(agreed.get(commands[i]!) ?? 0)
    // Who opens a ticket while its folder goes has it back, or is told why not.
    if (reopenedLate.size > 0) await settled()
    for (const late of reopenedLate) {
      count('opened late')
      if (stateOf(late) !== 'not-back' && !(await w.store.get(late))!.done) expect([late, await isThere(join(folderOf[late]!, '.git'))], day).toEqual([late, true])
    }
    reopenedLate.clear()
    // git never stops half way, with the worktree forgotten and the rest of it still there.
    if (closed.size > 0 && !desk.ending()) {
      const known = await git(w.repo, 'worktree', 'list', '--porcelain')
      for (const f of closed) expect([f, known.includes(`worktree ${dirname(f)}\n`)], day).toEqual([f, true])
    }
    // A session never sits in a folder that is gone.
    for (const f of manager.folders()) if (!desk.ending() && desk.list().every((x) => x.state.is !== 'comes-back')) expect([f.key, await isThere(f.path)], day).toEqual([f.key, true])
    // The folder of a ticket that was open all the while is where it was.
    if (!desk.ending()) {
      for (const t of await w.store.listAll()) {
        if (open.get(t.id) === true && !t.done && before.get(t.worktreePath!)) expect([t.key, await isThere(t.worktreePath!)], day).toEqual([t.key, true])
        open.set(t.id, !t.done)
      }
    } else open.clear()

    const list = await git(w.repo, 'worktree', 'list')
    if (list === last && step < STEPS - 1) continue
    if (last !== '' && list.split('\n').length < last.split('\n').length) count('went')
    last = list
    // What git itself calls lost: no branch, no log and no folder leads there any more.
    const lost = (await git(w.repo, 'fsck', '--unreachable', '--connectivity-only', '--no-progress')).split('\n').flatMap((l) => (l.startsWith('unreachable commit ') ? [l.slice('unreachable commit '.length)] : []))
    expect(lost.filter((c) => commits.has(c)), day).toEqual([])
  }
  await settled()
  desk.stop()
}, 180_000)

it('the days come to what they are for', () => {
  // With the seeds that run each time.
  expect(seen['went'] ?? 0).toBeGreaterThan(0)
  expect(seen['resumed'] ?? 0).toBeGreaterThan(0)
  expect(Object.keys(seen).filter((k) => k.startsWith('stays')).length).toBeGreaterThan(1)
})

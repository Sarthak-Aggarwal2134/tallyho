// Which code is in a folder now, as one short text: the same text only for the same code. git makes it from all files that it does
// not ignore, on a copy of its index. No file of the repo is written, no lock of it is taken, and no program that it names runs. Only of
// an index in two parts git itself puts a new time on the shared one, as each `git status` does.
import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { OLD_LOOK_MARK } from '@shared/oldNames'
import { git } from '../git/git'
import { codeOf } from '../store/files'

/** `tree`: the fingerprint. Without one it was too slow, there was more than MAX_BYTES to copy, or git could not do it, as in the middle of a checkout. */
export type Fingerprint = { tree: string } | { problem: 'slow' | 'failed' | 'big' }

/** Where the app puts the folders of the tickets, inside the repo: the code of other tickets is none of this folder's. */
const OTHER_TICKETS = ':(exclude,top).claude/worktrees'
const MAX_OUTPUT = 256 * 1024 * 1024
const MAX_DEPTH = 5
const GITLINK = '160000'
/** The empty tree, by the format of the repo's ids: read as the source of the attributes, it stands for "none". */
const EMPTY_TREE: Record<string, string> = {
  sha1: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  sha256: '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321'
}

/**
 * What a repo or the user can have set that would write into the repo, run a program, or hide a change: hooks, the file monitor, an
 * index in two parts, a sparse checkout, line ends that are made alike, times and rights that are not looked at.
 */
const SETTINGS = [
  'core.hooksPath=/dev/null',
  'core.fsmonitor=false',
  'core.untrackedCache=false',
  'core.splitIndex=false',
  'core.sparseCheckout=false',
  'index.sparse=false',
  'core.ignoreStat=false',
  'core.trustctime=true',
  'core.checkStat=default',
  'core.fileMode=true',
  'core.autocrlf=false',
  'core.attributesFile=/dev/null',
  'core.looseCompression=0',
  'core.fsync=none',
  'add.ignoreErrors=false',
  'advice.addEmbeddedRepo=false'
]

/** With one of these an edit of the line ends, or of more, makes no other file for git. No option turns off `.git/info/attributes`. */
const HIDES_EDITS = /^(?:text|crlf|ident|(?:text|crlf|eol|working-tree-encoding)=.*)$/

/** git copies each new and each changed file. More than this is not looked at: it would be written again at each look. */
export const MAX_BYTES = 100 * 1024 * 1024

/** The folder of a look holds copies of files that are not committed. This in it says that the app made it. */
export const LOOK_MARK = { file: 'tallyho-look', text: 'A look of Tallyho at the code of a ticket. It goes when the look is over.\n' }
const PREFIX = 'td-code-'
const OLD_MS = 3_600_000

class TooSlow extends Error {}
class TooBig extends Error {}

/** Removes what a look left behind when the app ended in the middle of it. Never rejects. */
export async function removeOldLooks(root = tmpdir()): Promise<void> {
  for (const name of await readdir(root).catch(() => [])) {
    if (!name.startsWith(PREFIX)) continue
    const path = join(root, name)
    try {
      // The name alone proves nothing, and one that is young can be a look that runs in another copy of the app.
      if (!(await lstat(path)).isDirectory()) continue
      const { file, text } = (await readdir(path)).includes(OLD_LOOK_MARK.file) ? OLD_LOOK_MARK : LOOK_MARK
      const mark = join(path, file)
      if (!(await lstat(mark)).isFile()) continue
      if ((await stat(mark)).mtimeMs > Date.now() - OLD_MS || (await readFile(mark, 'utf8')) !== text) continue
      await rm(path, { recursive: true, force: true, maxRetries: 3 })
    } catch {
      // It has no mark, or belongs to somebody else.
    }
  }
}

const nulList = (text: string): string[] => text.split('\0').filter((s) => s !== '')

/**
 * Copies the index with its own time, cut to the second. git looks into each file that is as new as its index, as its time says
 * nothing then: with the time of the copy an edit right after a `git add` would not be seen.
 */
async function copyIndex(from: string, to: string): Promise<void> {
  try {
    // The time first: an index that is replaced meanwhile is only newer than it.
    const { mtimeMs } = await stat(from)
    await copyFile(from, to)
    const before = Math.floor(mtimeMs / 1000)
    await utimes(to, before, before)
  } catch (e) {
    // A repo without a commit has none.
    if (codeOf(e) !== 'ENOENT') throw e
  }
}

/**
 * What turns off the programs of these settings, by their names: of the hooks in the config (`hook.<name>.command`), which `core.hooksPath` does not
 * reach, and of the filters, of which that of Git LFS writes into the repo.
 */
export const programsOff = (names: string[]): Array<[name: string, value: string]> =>
  names.flatMap((name): Array<[string, string]> => {
    const hook = /^hook\.([\s\S]+)\.[^.]+$/.exec(name)?.[1]
    if (hook !== undefined) return [[`hook.${hook}.enabled`, 'false']]
    if (!/^filter\.[\s\S]*\.(?:clean|process|smudge|required)$/i.test(name)) return []
    return [[name, /required$/i.test(name) ? 'false' : '']]
  })

/** The same as settings for `-c`. Throws for a name that this cannot carry: then there is no look. */
function withoutPrograms(names: string[]): string[] {
  const off = programsOff(names)
  if (off.some(([name]) => name.includes('='))) throw new Error('A program in the config of git cannot be turned off')
  return [...new Set(off.map((pair) => pair.join('=')))]
}

const isMissing = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(codeOf(e))
/** False when there is none, and also where a plain folder stands in the place of a submodule. */
const isRepo = (path: string): Promise<boolean> =>
  stat(join(path, '.git')).then(() => true, (e: unknown) => {
    if (isMissing(e)) return false
    throw e
  })

interface Look {
  /** The top of the checkout. */
  top: string
  /** Runs git on the copy of the index. */
  mine(args: string[], input?: string): Promise<string>
}
/** One line for each file: `H 100644 <id> 0\t<path>`. */
const pathOf = (line: string): string => line.slice(line.indexOf('\t') + 1)
const isLink = (line: string): boolean => line.slice(2).startsWith(`${GITLINK} `)

/** A folder of a look. Whoever makes one takes it away. */
export async function newLookFolder(root = tmpdir()): Promise<string> {
  const temp = await mkdtemp(join(root, PREFIX))
  try {
    await writeFile(join(temp, LOOK_MARK.file), LOOK_MARK.text)
  } catch (e) {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined)
    throw e
  }
  return temp
}

/** Begins a look in `temp`: with a copy of the index, and a folder for objects, in which nothing of the repo is known. */
async function openLook(folder: string, until: number, temp: string, objects: string): Promise<Look> {
  const run = (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}, input?: string): Promise<string> => {
    const timeoutMs = until - performance.now()
    if (timeoutMs <= 0) return Promise.reject(new TooSlow())
    return git(cwd, args, { env: { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', ...env }, maxBuffer: MAX_OUTPUT, timeoutMs, ...(input !== undefined && { input }) })
  }
  const [where, programs] = await Promise.all([
    run(folder, ['rev-parse', '--show-toplevel', '--git-path', 'index', '--show-object-format', '--git-path', 'info/attributes']),
    // Exits with 1 when there is none.
    run(folder, ['config', '--null', '--name-only', '--get-regexp', '^(filter|hook)\\.']).catch((e: { exitCode?: number }) => {
      if (e.exitCode === 1) return ''
      throw e
    })
  ])
  const [top = '', index = '', format = '', ownAttributes = ''] = where.split('\n')
  const attributes = EMPTY_TREE[format]
  if (top === '' || attributes === undefined) throw new Error('git did not say where the repository is')
  const settings = [...SETTINGS, ...withoutPrograms(nulList(programs))].flatMap((s) => ['-c', s])
  const attributeLines = await readFile(resolve(folder, ownAttributes), 'utf8').catch((e: unknown) => {
    if (isMissing(e)) return ''
    throw e
  })
  if (attributeLines.split('\n').some((l) => !l.trimStart().startsWith('#') && l.trim().split(/\s+/).slice(1).some((a) => HIDES_EDITS.test(a)))) throw new Error('.git/info/attributes hides edits')
  const ownIndex = join(temp, 'index')
  await copyIndex(resolve(folder, index), ownIndex)
  await mkdir(objects, { recursive: true })
  const env = {
    GIT_INDEX_FILE: ownIndex,
    // Those of the repo stay unknown to it: git would put a new time on each that it needs again.
    GIT_OBJECT_DIRECTORY: objects,
    GIT_ATTR_SOURCE: attributes,
    GIT_ATTR_NOSYSTEM: '1'
  }
  return { top, mine: (args, input) => run(top, [...settings, ...args], env, input) }
}

/**
 * Puts the files as they are now into the copy of the index: all of them, or these. `budget`: how much may still be copied, also for the
 * repos inside.
 */
async function addNow({ top, mine }: Look, until: number, budget: { left: number }, only?: readonly string[]): Promise<void> {
  const literal = (paths: readonly string[]): string[] => paths.map((path) => `:(top,literal)${path}`)
  const these = only ? ['--', ...literal(only)] : []
  const all = ['.', OTHER_TICKETS]
  const changedFiles = (): Promise<string> => mine(['diff-files', '--name-only', '--ignore-submodules=all', '-z', ...these])
  const [known, added, changed] = await Promise.all([mine(['ls-files', '-v', '-s', '-z', ...these]), mine(['ls-files', '-o', '--exclude-standard', '-z', '--', ...(only ? literal(only) : all)]), changedFiles()])
  const files = nulList(known)
  // A file can be marked as "assume that it has not changed", or as left out: git would not look at it.
  const marked = files.filter((line) => !line.startsWith('H '))
  if (marked.length > 0) {
    const paths = [...new Set(marked.map(pathOf))].join('\0') + '\0'
    await mine(['update-index', '--no-assume-unchanged', '-z', '--stdin'], paths)
    await mine(['update-index', '--no-skip-worktree', '-z', '--stdin'], paths)
  }
  const sizeOf = async (paths: string[]): Promise<number> => {
    let size = 0
    for (let i = 0; i < paths.length; i += 500) {
      const sizes = await Promise.all(paths.slice(i, i + 500).map((path) => lstat(join(top, path)).then((s) => (s.isFile() ? s.size : 0), () => 0)))
      size += sizes.reduce((a, b) => a + b, 0)
      if (performance.now() > until) throw new TooSlow()
    }
    return size
  }
  const newSize = await sizeOf(nulList(added))
  // Quick, but it also names files with another time and the same content. Only when it is too much with them does git read them.
  let changedSize = await sizeOf(nulList(marked.length > 0 ? await changedFiles() : changed))
  if (newSize + changedSize > budget.left) changedSize = await sizeOf([...new Set(nulList(await mine(['ls-files', '-m', '-z', ...these])))])
  budget.left -= newSize + changedSize
  if (budget.left < 0) throw new TooBig()
  // Into each repo inside this one git would go by itself to see whether it was edited, with the programs of that one's config.
  const links = files.filter(isLink).map(pathOf)
  // One that is neither known nor there is an error to `add`, and one that is ignored is none of the ticket's.
  const there = only && literal([...new Set([...files.map(pathOf), ...nulList(added)])].filter((path) => !links.includes(path)))
  if (there?.length === 0) return
  const repos = only ? [] : await Promise.all(links.map(async (link) => ((await isRepo(join(top, link))) ? [`:(exclude,top,literal)${link}`] : [])))
  await mine(['add', '-A', '--', ...(there ?? all), ...repos.flat()])
}

/** `budget`: how much may still be copied, also for the repos inside. */
async function treeOf(folder: string, until: number, depth: number, budget: { left: number }, root: string): Promise<string> {
  const temp = await newLookFolder(root)
  try {
    const look = await openLook(folder, until, temp, join(temp, 'objects'))
    await addNow(look, until, budget)
    const [now, written] = await Promise.all([look.mine(['ls-files', '-v', '-s', '-z']), look.mine(['write-tree', '--missing-ok'])])
    const links = nulList(now).filter(isLink).map(pathOf)
    const tree = written.trim()
    if (links.length === 0) return tree

    // Of a repo inside this one git knows only the commit, not what was edited since.
    if (depth >= MAX_DEPTH) throw new Error('Too many repositories inside each other')
    const sum = createHash('sha256').update(tree)
    for (const link of links) {
      const at = join(look.top, link)
      sum.update(`\0${link}\0${(await isRepo(at)) ? await treeOf(at, until, depth + 1, budget, root) : ''}`)
    }
    return sum.digest('hex')
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
  }
}

/** A file as git would have it: its rights, and the id of what is in it. */
export interface FileState {
  mode: string
  id: string
}

/**
 * These files as they are in the folder now, committed or not, by the same look as the fingerprint. One that is not there, or that git ignores,
 * is left out. What is new or changed is written into `objects`, a folder of the caller's own, and what git has already is not. Rejects when
 * there is no telling, also after `limitMs`.
 */
export async function filesNow(folder: string, paths: readonly string[], objects: string, limitMs: number, root = tmpdir()): Promise<Map<string, FileState>> {
  const until = performance.now() + limitMs
  const temp = await newLookFolder(root)
  try {
    const look = await openLook(folder, until, temp, objects)
    await addNow(look, until, { left: MAX_BYTES }, paths)
    const now = nulList(await look.mine(['ls-files', '-s', '-z', '--', ...paths.map((path) => `:(top,literal)${path}`)]))
    return new Map(now.map((line) => [pathOf(line), { mode: line.slice(0, 6), id: line.split(' ')[1]! }]))
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
  }
}

/** Never rejects. After `limitMs` it gives up. `root`: where it may put its copies. */
export async function fingerprint(folder: string, limitMs: number, root = tmpdir()): Promise<Fingerprint> {
  const until = performance.now() + limitMs
  try {
    return { tree: await treeOf(folder, until, 0, { left: MAX_BYTES }, root) }
  } catch (e) {
    if (e instanceof TooBig) return { problem: 'big' }
    return { problem: performance.now() >= until ? 'slow' : 'failed' }
  }
}

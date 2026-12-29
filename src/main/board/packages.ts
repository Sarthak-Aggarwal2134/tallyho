// The code of the libraries that a ticket's repo has installed: which folders it is in, and whose a file in them is. Nothing else on this Mac is
// looked at: a file counts only when it really lies in such a folder, and the folder in the ticket's own, in its repo, or in Go's cache of modules, and
// there only in a module that `go.mod` names. The version is the installed one, never what somebody says.
import { readdir, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { showUnseenName } from '@shared/sanitize'
import { insideFolder, isOfGit, readCappedText } from '../untrustedFile'

interface Module {
  name: string
  version: string
}
/** `ways`: how it can be named, from the root of the repo or whole. `beside`: the folder that has it, from the root of the repo. */
export type PackageFolder = { is: 'python' | 'node'; root: string; ways: string[]; beside: string } | { is: 'go'; root: string; modules: Module[] }
export interface Library {
  name: string
  version?: string
}
export interface InPackages {
  /** Where it really is. */
  path: string
  /** Inside of the folder of packages. */
  file: string
  library: Library
}

const MAX_NAME = 1000
/** Folders on the way to a changed file, as each part of a large repo can have its own packages. */
const MOST_FOLDERS = 40
const MOST_MODULES = 2000
const MOST_LISTS = 1000
const MAX_BYTES = { list: 4 * 1024 * 1024, settings: 1024 * 1024 }
const VERSION = /^[\w.+-]{1,40}$/

const realOf = (path: string): Promise<string | undefined> => realpath(path).catch(() => undefined)
const namesIn = (path: string): Promise<string[]> => readdir(path).catch(() => [])
const textOf = async (path: string, most: number): Promise<string> => {
  const read = await readCappedText(path, most, '')
  return read.ok ? read.text : ''
}
const versionOf = (v: unknown): { version?: string } => (typeof v === 'string' && VERSION.test(v) ? { version: v } : {})

/** The folders of these files and those around them, the deepest first, and the whole at last. */
function waysTo(files: readonly string[]): string[] {
  const all = new Set<string>()
  for (const file of files) for (let dir = dirname(normalize(file)); dir !== '.' && dir !== '/' && !dir.startsWith('..'); dir = dirname(dir)) all.add(dir)
  const depth = (dir: string): number => dir.split('/').length
  return [...[...all].toSorted((a, b) => depth(b) - depth(a)).slice(0, MOST_FOLDERS), '.']
}

const [NAME, VERSION_OF] = [String.raw`([\w~-]+(?:\.[\w~-]+)+(?:\/[\w.~-]+)*)`, String.raw`(v[\w.+-]+)`]
const NEEDED = new RegExp(`^${NAME}\\s+${VERSION_OF}$`)
const REPLACED = new RegExp(`^${NAME}(?:\\s+${VERSION_OF})?\\s*=>`)
/** The lines of one word of a `go.mod` or a `go.work`, each alone or in a block. */
function linesOfMod(text: string): Array<[word: string, line: string]> {
  let block: string | undefined
  return text.split(/\r?\n/).flatMap((row): Array<[string, string]> => {
    const line = row.replace(/\/\/.*$/, '').trim()
    if (block !== undefined) {
      if (line === ')') block = undefined
      return block === undefined || line === '' ? [] : [[block, line]]
    }
    const [, word = '', rest = ''] = /^(\w+)\s*(.*)$/.exec(line) ?? []
    if (rest === '(') block = word
    return rest === '(' || word === '' ? [] : [[word, rest]]
  })
}
/** Those that it needs, without what it replaces or leaves out: of these another code runs. `work`: the `go.work` beside it can replace some too. */
function modulesOf(mod: string, work: string): Module[] {
  const [lines, more] = [linesOfMod(mod), linesOfMod(work)]
  const not = [...lines, ...more].flatMap(([word, line]) => {
    const m = word === 'replace' ? REPLACED.exec(line) : word === 'exclude' ? NEEDED.exec(line) : null
    return m ? [{ name: m[1]!, version: m[2] }] : []
  })
  const needed = lines.flatMap(([word, line]): Module[] => {
    const m = word === 'require' ? NEEDED.exec(line) : null
    return m ? [{ name: m[1]!, version: m[2]! }] : []
  })
  return needed.slice(0, MOST_MODULES).filter((m) => !not.some((n) => n.name === m.name && (n.version === undefined || n.version === m.version)))
}

interface Where {
  /** The ticket's folder, and the main one of its repo: a worktree often has no packages of its own. */
  folder: string
  repo: string
  /** Files of the change, from the root of the folder. */
  files: readonly string[]
  env: NodeJS.ProcessEnv
  home: string
}
/** Those that are there, the nearest to the change first. */
export async function packageFolders({ folder, repo, files, env, home }: Where): Promise<PackageFolder[]> {
  const tops = [...new Set((await Promise.all([folder, repo].map(realOf))).filter((t) => t !== undefined))]
  const found = new Map<string, PackageFolder>()
  const modules: Module[] = []
  const take = async (top: string, beside: string, inside: string, is: 'python' | 'node'): Promise<void> => {
    const way = join(beside, inside)
    const root = await realOf(join(top, way))
    if (root === undefined || !tops.some((t) => insideFolder(t, root)) || !(await stat(root)).isDirectory()) return
    const known = found.get(root)
    const its = known && known.is !== 'go' ? known : { is, root, ways: [root], beside }
    its.ways.push(way, join(top, way), ...[folder, repo].map((t) => join(t, way)))
    found.set(root, its)
  }
  for (const top of tops)
    for (const way of waysTo(files)) {
      const dir = join(top, way)
      await take(top, way, 'node_modules', 'node')
      for (const name of ['.venv', 'venv']) for (const python of (await namesIn(join(dir, name, 'lib'))).filter((n) => n.startsWith('python')).slice(0, 4)) await take(top, way, join(name, 'lib', python, 'site-packages'), 'python')
      const work = way === '.' ? '' : await textOf(join(top, 'go.work'), MAX_BYTES.settings)
      modules.push(...modulesOf(await textOf(join(dir, 'go.mod'), MAX_BYTES.settings), work + (await textOf(join(dir, 'go.work'), MAX_BYTES.settings))))
    }
  const cache = modules.length > 0 ? await realOf(env['GOMODCACHE'] || join(env['GOPATH']?.split(':')[0] || join(home, 'go'), 'pkg/mod')) : undefined
  return [...found.values(), ...(cache === undefined ? [] : [{ is: 'go' as const, root: cache, modules }])]
}

/** Whether a path says by itself that it leads into packages. */
export const isInPackages = (file: string): boolean => /(^|\/)(node_modules|site-packages)\//.test(file) || file.includes('/pkg/mod/')

/** The file there, by no link out of the folder. */
async function fileIn(root: string, name: string): Promise<string | undefined> {
  const path = resolve(root, name)
  if (!insideFolder(root, path)) return undefined
  const real = await realOf(path)
  return real !== undefined && insideFolder(root, real) && !isOfGit(relative(root, real)) && (await stat(real)).isFile() ? real : undefined
}

async function nodeLibrary(root: string, file: string): Promise<Library> {
  // One package can have its own packages in it.
  const inner = file.lastIndexOf('node_modules/')
  const [outside, rest] = inner < 0 ? ['', file] : [file.slice(0, inner + 'node_modules/'.length), file.slice(inner + 'node_modules/'.length)]
  const name = rest.split('/').slice(0, rest.startsWith('@') ? 2 : 1).join('/')
  const its = await fileIn(root, `${outside}${name}/package.json`)
  try {
    return { name, ...versionOf(its && (JSON.parse(await textOf(its, MAX_BYTES.settings)) as { version?: unknown }).version) }
  } catch {
    return { name }
  }
}

const plainName = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-')
/** The package that has the file in its list: its name is often another one than that of the folder. */
async function pythonLibrary(root: string, file: string, said: string | undefined): Promise<Library> {
  const top = file.split('/')[0]!
  const all = (await namesIn(root)).flatMap((dir) => {
    const m = /^(.+)-([^-]+)\.dist-info$/.exec(dir)
    return m ? [{ dir, name: m[1]!, version: m[2]! }] : []
  })
  const isLikely = (name: string): boolean => [said ?? '', top].some((n) => plainName(n) === plainName(name))
  for (const { dir, name, version } of [...all.filter((d) => isLikely(d.name)), ...all.filter((d) => !isLikely(d.name))].slice(0, MOST_LISTS)) {
    const list = await fileIn(root, `${dir}/RECORD`)
    if (list !== undefined && `\n${await textOf(list, MAX_BYTES.list)}`.includes(`\n${file},`)) return { name, ...versionOf(version) }
  }
  return { name: top.replace(/\.py$/, '') }
}

/** Go writes a capital letter as "!" and the small one, as not every disk tells them apart. */
const onDisk = (name: string): string => name.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`)
const byName = (path: string): string => path.replace(/!([a-z])/g, (_, c: string) => c.toUpperCase())
async function inModules({ root, modules }: Extract<PackageFolder, { is: 'go' }>, given: string): Promise<InPackages | undefined> {
  const file = byName(given)
  // The longest name first: one module can lie in the folder of another.
  for (const { name, version } of modules.toSorted((a, b) => b.name.length - a.name.length)) {
    const rest = [`${name}@${version}/`, `${name}/`].flatMap((start) => (file.startsWith(start) ? [file.slice(start.length)] : []))[0]
    const top = rest === undefined ? undefined : await realOf(join(root, `${onDisk(name)}@${onDisk(version)}`))
    if (rest === undefined || top === undefined || !insideFolder(root, top)) continue
    const path = await fileIn(top, rest)
    if (path !== undefined) return { path, file: `${name}/${rest}`, library: { name, version } }
  }
  return undefined
}

/** What stands behind the first folder of packages in a path, and that folder. */
function parted(file: string): { place: string; rest: string } | undefined {
  const parts = file.split('/')
  const at = parts.findIndex((p, i) => p === 'node_modules' || p === 'site-packages' || (p === 'mod' && parts[i - 1] === 'pkg'))
  return at < 0 || at === parts.length - 1 ? undefined : { place: parts.slice(0, at + 1).join('/'), rest: parts.slice(at + 1).join('/') }
}

/**
 * `given`: the whole path, from the root of the repo, or from the folder of packages on. The place that it names counts, and no other one that has a package
 * of this name. `said`: the name of the package by Claude, which only helps to look. `kept`: the library that a board has; only that one is found again.
 */
export async function findInPackages(folders: readonly PackageFolder[], given: string, said?: string, kept?: Library): Promise<InPackages | undefined> {
  if (given === '' || given.length > MAX_NAME || showUnseenName(given) !== given) return undefined
  const file = normalize(given)
  const split = parted(file)
  const own = folders.filter((f) => f.is !== 'go')
  const read = async (folder: (typeof own)[number], name: string): Promise<Array<InPackages & { beside: string }>> => {
    const path = isAbsolute(name) ? undefined : await fileIn(folder.root, name)
    return path === undefined ? [] : [{ path, file: name, library: folder.is === 'node' ? await nodeLibrary(folder.root, name) : await pythonLibrary(folder.root, name, said), beside: folder.beside }]
  }
  /** By its whole way first, the longest one, as one folder can lie in another; then as it stands on a board; then by the end of the way. */
  const named = own.flatMap((folder) => folder.ways.filter((w) => file.startsWith(`${w}/`)).map((w) => ({ folder, name: file.slice(w.length + 1), long: w.length }))).toSorted((a, b) => b.long - a.long)
  const byEnd = split && !isAbsolute(file) ? own.filter((f) => f.ways.some((w) => w.endsWith(`/${split.place}`))).map((folder) => ({ folder, name: split.rest })) : []
  const isRight = ({ library }: InPackages): boolean => kept === undefined || (library.name === kept.name && (kept.version === undefined || library.version === kept.version))
  for (const { folder, name } of named) for (const found of await read(folder, name)) if (isRight(found)) return found
  for (const tries of [own.map((folder) => ({ folder, name: file })), byEnd]) {
    const [first, ...others] = (await Promise.all(tries.map(({ folder, name }) => read(folder, name)))).flat().filter(isRight)
    // The nearest one to the change, but not of two that lie beside each other: nobody knows which one runs.
    if (first) return others.some((o) => o.library.version !== first.library.version && o.beside !== '.' && o.beside !== first.beside && !first.beside.startsWith(`${o.beside}/`)) ? undefined : first
  }
  for (const folder of folders) {
    if (folder.is !== 'go') continue
    for (const name of isAbsolute(file) ? (insideFolder(folder.root, file) ? [relative(folder.root, file)] : split ? [split.rest] : []) : [file, ...(split ? [split.rest] : [])]) {
      const found = await inModules(folder, name)
      if (found && isRight(found)) return found
    }
  }
  return undefined
}

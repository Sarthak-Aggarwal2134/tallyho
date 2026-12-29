// What the tool `code` answers Claude: the five questions in few words, for a reader who pays for each. It runs in the process of the index.
// All that a repo has written goes through `clean()`: a name can neither begin a line of its own nor open a block. And no list looks whole and is not.
import { type CodeIndex, type Definition, definitionOf, findDefinitions, isIn, lastPart, membersOf, nearTo, openCallsOf, outlineOf, pathBetween, type Scope, type Search, type Step, type Unread, type Use, type Users, usersOf, usersWords, usesOf } from '@shared/codeIndex'
import type { CodeAsk, Told } from '@shared/codeTool'
import { plainLine, plainText } from '@shared/sanitize'
import { shorten } from '@shared/text'

/** So many places, users or names in one answer. */
const MOST = 25
/** Lines of code with `find`, for all that it found together. */
const MAX_LINES = 40
const MAX_LINE_CHARS = 200
/** Of so many with one name each gets its answer; of more they are listed, and Claude says which. */
const MAX_ASKED = 3
/** With `find` of a member of an interface or a type: so many of those that fill it are named. */
const MAX_FILLERS = 5
/** Ends of a way that are tried, on each side. */
const MAX_ENDS = 5
const MAX_NAMES = 6
/** With `users` and `uses`: so many places of an answer have their line of code behind them, and so many of those that no link explains. */
const MAX_SHOWN = 15
const MAX_SHOWN_OPEN = 5
const MAX_SHOWN_CHARS = 110
/** With `users`: beyond those with their line, so many places are listed by number, or so many characters of them, whichever is reached first. */
const MAX_LISTED = 120
const MAX_LISTED_CHARS = 4_000

/** The folder that a question is about, as it is at this moment. */
export interface Folder {
  index: CodeIndex
  /** Where it lies, by each name that it has: Claude writes whole paths now and then. */
  roots: readonly string[]
  search(own: Definition, users: Users, within: string): Promise<Search>
  /** Lines of a file that the index has, 1-based; undefined when it is gone. */
  lines(file: string, from: number, to: number): string[] | undefined
  /** All lines of a file as the index has read it; undefined when it is another one by now. */
  asRead(file: string): string[] | undefined
}

/** Places of one file of an answer, or of one kind. Which of them get their line is known only when the whole answer is: `written()`. */
interface Places {
  head: string
  rows: Row[]
  end?: string
  /** So many more places of one definition get their line, where several are answered: one object for all of its lists. */
  share?: { left: number }
}
/** `name at 4, 5note`: `file` is the one that has the lines. */
interface Row {
  name: string
  at: string
  note: string
  file: string
  lines: readonly number[]
  /** All numbers are said, however many. */
  isWhole?: true
  /** The numbers alone: such a place never gets its line. */
  isBare?: true
}
/** A line that stands, places, or what is counted of a definition's users, with the places that no link explains. */
type Part = string | Places | { users: Users; scope?: Scope }
  | { unexplained: Search }

/** Words of a repo, or Claude's own said back: on one line, without a fence, and with no tag that reads as one of Claude Code's. */
const clean = (s: string, max = 160): string => shorten(plainText(s.slice(0, 4000)), max).replaceAll('`', "'").replace(/<(?=\/|$|[a-z]+(?:[-:][a-z]+)+[\s>/])/gi, '‹')
/** A path stands at the begin of a line, and is given back to be asked with: it is not cut short of its end. */
const pathWords = (path: string): string => clean(path, 400).replace(/^[<#>-]/, "'$&")
const CALLED: ReadonlySet<Definition['kind']> = new Set(['function', 'method', 'constructor'])
const nameOf = (d: Definition): string => `${clean(d.name, 80)}${CALLED.has(d.kind) ? '()' : ''}`
const count = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`
/** Those of a language or a framework that hold tests: they come last, as there are often many and they say the least. */
const isTest = (path: string): boolean => /(?:^|[/._-])(?:tests?|specs?|__tests__)(?:[/._-]|$)/i.test(path)

class Refusal extends Error {}

export async function tell(folder: Folder, ask: CodeAsk): Promise<Told> {
  if (folder.index.definitions.length === 0) return { text: 'This folder has no code that the index can read: search as usual.', hasNoCode: true }
  try {
    return { text: written(folder, await answer(folder, ask)).join('\n') }
  } catch (e) {
    if (e instanceof Refusal) return { text: e.message }
    throw e
  }
}

async function answer(f: Folder, ask: CodeAsk): Promise<Part[]> {
  const { index } = f
  const within = ask.in === undefined ? '' : pathOf(f, ask.in)
  const name = ask.name.trim()

  switch (ask.ask) {
    case 'outline':
      return outline(f, pathOf(f, name))
    case 'find': {
      const { found, isNear } = pick(f, name)
      const own = found.filter((d) => isIn(d.file, within)).toSorted((a, b) => Number(isTest(a.file)) - Number(isTest(b.file)))
      const where = within && ` in ${pathWords(within)}`
      if (own.length === 0) return none(f, name, where)
      if (isNear) return [`No definition is called ${clean(name, 80)}${where}. Names with it:`, ...listed(own.slice(0, 10)), ...(own.length > 10 ? [`${own.length - 10} more.`] : [])]
      if (own.length <= MAX_ASKED) return shown(f, own, within)
      return [`${own.length} definitions are called ${clean(name, 80)}${where}:`, ...listed(own.slice(0, MOST)), ...more(own.slice(MOST).map((d) => d.file), within, '')]
    }
    case 'users':
    case 'uses': {
      const file = isFile(f, name)
      if (file !== undefined) return ask.ask === 'uses' ? used(index, file, `${pathWords(file)} uses:`, within) : takenIn(index, file, within)
      const own = which(f, name)
      if (typeof own === 'string') return [own]
      if (own.length > MAX_ASKED) return [`${own.length} definitions are called ${clean(name, 80)}. Ask again with the place of one as name:`, ...own.slice(0, MOST).map(at), ...more(own.slice(MOST).map((d) => d.file), '', '')]
      const answers = await Promise.all(own.map((d) => (ask.ask === 'uses' ? used(index, d.id, `${at(d)} uses:`, within) : usedBy(f, d, within, own.length))))
      return answers.flatMap((lines, i) => (i === 0 ? lines : ['', ...lines]))
    }
    case 'path': {
      if (ask.to === undefined || ask.to.trim() === '') return ['A path needs both ends: name and to.']
      const [from, to] = [name, ask.to.trim()].map((x) => isFile(f, x) ?? which(f, x))
      return way(index, from!, to!)
    }
  }
}

// What a question means

/** A folder or a file as the index names it. Nothing is ever opened by it: it only chooses among what the index has. */
function pathOf({ roots }: Folder, given: string): string {
  let path = given.trim()
  for (const root of roots) if (path === root || path.startsWith(`${root}/`)) path = path.slice(root.length + 1)
  path = path.replace(/^(?:\.\/+)+/, '').replace(/\/+$/, '')
  if (path === '.') return ''
  if (path.startsWith('/') || (path === '' && given.trim().startsWith('/') && !roots.includes(given.trim().replace(/\/+$/, ''))) || path.split('/').includes('..')) throw new Refusal(`Only this folder can be asked about, and ${pathWords(given)} is not in it.`)
  return path
}

function isFile(f: Folder, name: string): string | undefined {
  if (!/[./]/.test(name)) return undefined
  const path = f.roots.some((r) => name.startsWith(`${r}/`)) || name.startsWith('./') ? pathOf(f, name) : name
  return f.index.files.some((x) => x.path === path) ? path : undefined
}

/** Definitions by what Claude calls them: a name, one with what is around it, an id, or a place as the answers have it. */
function pick(f: Folder, given: string): { found: Definition[]; isNear?: true } {
  const { index } = f
  const place = /^(.+):(\d+)(?:-\d+)?$/s.exec(given)
  const file = place ? isFile(f, place[1]!) : undefined
  if (file !== undefined) {
    const line = Number(place![2])
    const { definitions } = outlineOf(index, file)
    const first = definitions.filter((d) => d.line === line)
    if (first.length > 0) return { found: first }
    // The innermost one around it.
    const around = definitions.filter((d) => d.line <= line && line <= d.end).at(-1)
    return { found: around ? [around] : [] }
  }
  const name = given.replace(/\(.*\)$/s, '').replaceAll('::', '.')
  // `Store#load`, but not the id of a definition, which has its file before the sign.
  const { found, isNear } = findDefinitions(index, /[./].*#/.test(name) || definitionOf(index, name) ? name : name.replaceAll('#', '.'), 1000)
  return { found, ...(isNear && { isNear }) }
}

/** Those that a question is about; or why there is none, in a line. */
function which(f: Folder, name: string): Definition[] | string {
  const { found, isNear } = pick(f, name)
  if (found.length > 0 && !isNear) return found
  return isNear ? `No definition is called ${clean(name, 80)}. Names with it: ${found.slice(0, 10).map(at).join('; ')}.` : none(f, name, '').join('\n')
}

function none({ index }: Folder, name: string, where: string): string[] {
  const last = lastPart(name)
  const files = Object.hasOwn(index.words, last) ? index.words[last]! : []
  const isLess = index.files.filter((x) => x.language === undefined).length
  const all = `${count(index.files.length, 'file')}${isLess > 0 ? `, ${isLess} of them without rules for ${isLess === 1 ? 'its' : 'their'} language` : ''}${notWhole(index.unread)}`
  return [
    `No definition is called ${clean(name, 80)}${where}, and none has it in its name: ${all}. Search for it as a word.`,
    ...(files.length > 0 ? [`The word stands in ${files.slice(0, 5).map(pathWords).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}.`] : [])
  ]
}

/** How many files the index did not read, or not whole; nothing for those that have no rules, which `files` counts. */
function notWhole(unread: readonly Unread[]): string {
  const files = new Set(unread.filter((u) => u.why !== 'language').map((u) => u.file)).size
  return files > 0 ? `, and ${files} that could not be read or not whole` : ''
}

// The lines of an answer

/** `src/a/b.ts:120 load() in Store`. */
function at(d: Definition): string {
  return `${pathWords(d.file)}:${d.line} ${nameOf(d)}${ownerWords(d)}`
}
function ownerWords(d: Definition): string {
  if (d.owner === undefined) return ''
  const around = d.owner.slice(d.owner.indexOf('#') + 1).replace(/~\d+/g, '')
  return ` in ${clean(around, 80)}`
}
const listed = (all: readonly Definition[]): string[] => all.map((d) => `${pathWords(d.file)}:${d.line} ${clean(d.signature) || nameOf(d)}${ownerWords(d)}`)

/** The folders of files that an answer has left out, of which one question shows as much as it can: those with most first. */
function foldersOf(files: readonly string[], within: string): Array<[string, number]> {
  const start = within === '' ? 0 : within.split('/').length
  const split = (own: readonly string[], depth: number): Array<[string, number]> => {
    const folders = new Map<string, string[]>()
    for (const file of own) {
      const folder = file.split('/').slice(0, -1).slice(0, depth).join('/')
      folders.set(folder, [...(folders.get(folder) ?? []), file])
    }
    return [...folders].flatMap(([folder, its]): Array<[string, number]> => (its.length > MOST && its.some((file) => file.split('/').length > depth + 1) ? split(its, depth + 1) : [[folder, its.length]]))
  }
  // What lies beside the folders cannot be asked for alone.
  return split(files, start + 1).filter(([folder]) => folder !== within && folder !== '').sort((a, b) => b[1] - a[1])
}

/** What an answer has left out, by folders: the next question gets one of them. */
function more(files: readonly string[], within: string, what: string): string[] {
  if (files.length === 0) return []
  const folders = foldersOf(files, within)
  if (folders.length === 0) return [`${files.length} more${what}: search there for the name.`]
  return [`${files.length} more${what}: ask with in: ${folders.slice(0, 8).map(([folder, n]) => `${pathWords(folder)} (${n})`).join(', ')}${folders.length > 8 ? ', …' : ''}.`]
}

/** The places that a list of users has no room for: how many, and the folder to ask for next. `files`: one for each place. */
function moreUses(files: readonly string[], within: string): string[] {
  if (files.length === 0) return []
  const [most] = foldersOf(files, within)
  return [`${files.length.toLocaleString('en-US')} more: ${most ? `ask with in: ${pathWords(most[0])} (${most[1].toLocaleString('en-US')} of them)` : 'search there for the name'}.`]
}

/**
 * Each with its lines. A long class says more by its members, and of a long function the names of what stands further down in it. A member of an
 * interface or a type has no work of its own: what fills it follows, with its lines when it is one.
 */
function shown(f: Folder, own: readonly Definition[], within: string): string[] {
  let left = MAX_LINES
  const code = (d: Definition): string[] => {
    const head = `${pathWords(d.file)}:${d.line}${d.end > d.line ? `-${d.end}` : ''} ${d.kind} ${nameOf(d)}${ownerWords(d)}`
    const length = d.end - d.line + 1
    const members = length > MAX_LINES ? membersOf(f.index, d.id) : []
    if (members.length > 0 && !CALLED.has(d.kind)) return [head, ...members.slice(0, MAX_LINES).map((m) => `${m.line} ${clean(m.signature) || nameOf(m)}`), ...(members.length > MAX_LINES ? [`${members.length - MAX_LINES} more: ask for the outline of the file.`] : [])]
    // Of several the first can take it all: the others still say where they are.
    if (left <= 0) return [`${head}: ${clean(d.signature)}`]
    const lines = f.lines(d.file, d.line, d.line + Math.min(length, left) - 1) ?? []
    left -= lines.length
    const rest = length - lines.length
    const further = members.filter((m) => m.line >= d.line + lines.length)
    return [head, ...lines.map((line, i) => `${d.line + i}|${shorten(plainLine(line.slice(0, 2000).replace(/\t/g, '  ')), MAX_LINE_CHARS)}`), ...(rest > 0 ? [`${rest} more lines: read ${pathWords(d.file)} from line ${d.line + lines.length}.${further.length > 0 ? ` In them: ${further.slice(0, 30).map((m) => `${nameOf(m)} ${m.line}`).join(', ')}${further.length > 30 ? ` and ${further.length - 30} more` : ''}.` : ''}`] : [])]
  }
  return own.flatMap((d) => [...code(d), ...filling(f.index, d, within, code)])
}

const isShape = (index: CodeIndex, d: Definition): boolean => {
  const kind = d.owner === undefined ? undefined : definitionOf(index, d.owner)?.kind
  return kind === 'interface' || kind === 'type'
}

function filling(index: CodeIndex, own: Definition, within: string, code: (d: Definition) => string[]): string[] {
  if (!isShape(index, own)) return []
  // What only says the same member again, in an interface built on this one, does no work.
  const all = usersOf(index, own.id).filledBy.filter((d) => !isShape(index, d))
  const inside = all.filter((d) => isIn(d.file, within))
  const work = inside.filter((d) => !isTest(d.file) || isTest(own.file))
  const [only] = work
  const counted = [
    ...(work.length > MAX_FILLERS ? [`${work.length - MAX_FILLERS} more`] : []),
    ...(inside.length > work.length ? [`${inside.length - work.length} in tests`] : []),
    ...(all.length > inside.length ? [`${all.length - inside.length} outside of ${pathWords(within)}`] : [])
  ]
  return [
    ...(only ? ['Does the work:', ...(work.length === 1 ? code(only) : listed(work.slice(0, MAX_FILLERS)))] : []),
    ...(counted.length > 0 ? [`${counted.join(', ')}.`] : [])
  ]
}

/** By file, in the order of the list: `src/a.ts: start() 4, 5; stop() in Desk 12`. Lines without a name stand outside of all definitions. */
function byFile(uses: readonly Use[]): Places[] {
  const files = new Map<string, Use[]>()
  for (const use of uses) files.set(use.file, [...(files.get(use.file) ?? []), use])
  return [...files].map(([file, own]) => ({ head: pathWords(file), rows: own.map((u): Row => ({ name: nameIn(u), at: '', note: '', file, lines: u.lines, isWhole: true })) }))
}
const nameIn = (u: Use): string => (u.by ? `${nameOf(u.by)}${ownerWords(u.by)} ` : '')
/** Of tests the file and the numbers say enough. */
function byNumbers(uses: readonly Use[]): Places[] {
  const files = new Map<string, number[]>()
  for (const use of uses) files.set(use.file, [...(files.get(use.file) ?? []), ...use.lines])
  return [...files].map(([file, lines]) => ({ head: pathWords(file), rows: [{ name: '', at: '', note: '', file, lines: lines.sort((a, b) => a - b), isWhole: true, isBare: true }] }))
}

/**
 * The room for the places of one definition, of the `of` that are answered. It is asked use by use and takes as many lines of each as fit: the
 * first ones will show their code, and count for neither limit. Once a place did not fit, none does, so that the list has no holes.
 */
function room(of: number): (use: Use, isNewFile: boolean, isBare: boolean) => number {
  let shown = Math.floor(MAX_SHOWN / of)
  let places = Math.floor(MAX_LISTED / of)
  let chars = Math.floor(MAX_LISTED_CHARS / of)
  let isFull = false
  return (use, isNewFile, isBare) => {
    let head = (isNewFile ? pathWords(use.file).length + 3 : 0) + (isBare ? 0 : nameIn(use).length + 2)
    let taken = 0
    for (const line of use.lines) {
      if (isFull) break
      const cost = head + `${line}`.length + 2
      if (!isBare && shown > 0) shown--
      else if (places > 0 && cost <= chars) {
        places--
        chars -= cost
      } else {
        isFull = true
        break
      }
      head = 0
      taken++
    }
    return taken
  }
}
/** `hidden`: so many of them are said already. */
const linesOf = (lines: readonly number[], hidden = 0, isWhole = false): string => {
  const most = isWhole ? lines.length : 8 - hidden
  return `${lines.slice(0, most).join(', ')}${lines.length > most ? ` and ${lines.length - most} more` : ''}`
}

/**
 * The answer as lines. Behind a place stands the line of code that is there, so that nobody opens the file for it: of `MAX_SHOWN` places,
 * one for each file first, and of `MAX_SHOWN_OPEN` of code that no link explains, behind all that is sure. A line that is the same as the one before is not said again.
 */
function written(f: Folder, parts: readonly Part[]): string[] {
  const files = new Map<string, string[] | undefined>()
  const codeAt = (file: string, line: number): string => {
    if (!files.has(file)) files.set(file, f.asRead(file))
    return clean(files.get(file)?.[line - 1]?.trim() ?? '', MAX_SHOWN_CHARS)
  }
  const chosen = choose(parts, codeAt)
  let above = ''
  /** `12 code`, or the number alone when the line above has said it. */
  const place = (line: number, code: string): string => {
    const isSaid = code === above
    above = code
    return isSaid || code === '' ? `${line}` : `${line} ${code}`
  }
  let open = MAX_SHOWN_OPEN
  /** The places of code that no link explains, and how many are only in a comment or a document. */
  const unexplained = (search: Search): string[] => {
    const places = search.places.filter((p) => p.isOf === undefined).slice(0, open)
    open -= places.length
    const quiet = search.quiet ?? 0
    const rest = (search.within?.open ?? search.open) - quiet - places.length
    above = ''
    return [
      ...(places.length > 0 ? ['No link explains:', ...places.map((p) => `${pathWords(p.file)}:${place(p.line, codeAt(p.file, p.line))}`)] : []),
      ...(rest > 0 ? [`${places.length > 0 ? 'and ' : ''}${rest.toLocaleString('en-US')} more in code.`] : []),
      ...(quiet > 0 ? [`${quiet.toLocaleString('en-US')} in comments or documents.`] : [])
    ]
  }

  return parts.flatMap((part): string[] => {
    if (typeof part === 'string') return [part]
    if ('users' in part) {
      // One line, whatever the names of the files in it are.
      const words = usersWords(part.users, false, part.scope)
      return words === undefined ? [] : [clean(words, 1200)]
    }
    if ('unexplained' in part) return unexplained(part.unexplained)
    const { head, rows, end = '' } = part
    const plain = (row: Row): string => `${row.name}${row.at}${linesOf(row.lines, 0, row.isWhole)}${row.note}`
    if (!rows.some((row) => chosen.has(row))) return [`${head}: ${rows.map(plain).join('; ')}${end}`]
    /** The rows without code so far, which stand on one line. */
    let bare: string[] = []
    const flush = (): string[] => {
      const line = bare.length > 0 ? [bare.join('; ')] : []
      bare = []
      return line
    }
    return rows
      .flatMap((row) => {
        const shown = chosen.get(row)
        if (!shown) {
          bare.push(plain(row))
          return []
        }
        const rest = row.lines.filter((line) => !shown.includes(line))
        return [...flush(), ...shown.map((line, i) => `${i === 0 ? `${row.name}${row.note}${row.at}` : ''}${place(line, codeAt(row.file, line))}`), ...(rest.length > 0 ? [linesOf(rest, shown.length, row.isWhole)] : [])]
      })
      .concat(flush())
      // `end` counts what the list leaves out.
      .map((line, i, all) => `${i === 0 ? `${head}: ` : '  '}${line}${i === all.length - 1 ? end : ''}`)
  })
}

/** The places that get their line: first one of each file, in the order of the answer, then the others. */
function choose(parts: readonly Part[], codeAt: (file: string, line: number) => string): Map<Row, number[]> {
  const all = parts.flatMap((part) => (typeof part === 'string' || !('rows' in part) ? [] : part.rows.filter((row) => !row.isBare).flatMap((row) => row.lines.slice(0, 8).map((line) => ({ head: part.head, share: part.share, row, line })))))
  const chosen = new Map<Row, number[]>()
  const heads = new Set<string>()
  let left = MAX_SHOWN
  for (const isFirst of [true, false]) {
    for (const { head, share, row, line } of all) {
      if (left === 0) break
      if (share?.left === 0 || (isFirst && heads.has(head)) || chosen.get(row)?.includes(line) || codeAt(row.file, line) === '') continue
      if (share) share.left--
      heads.add(head)
      chosen.set(row, [...(chosen.get(row) ?? []), line].sort((a, b) => a - b))
      left--
    }
  }
  return chosen
}

const SURE = 'Sure:'
const SURE_WITHOUT = 'Sure, without the lines that only import it:'
/** The line of an import says nothing when the file has another use too, and nearly each has one. They are in the count, so it is said. */
function withoutImports(index: CodeIndex, uses: readonly Use[]): { sure: Use[]; isLess: boolean } {
  const files = new Set(uses.map((u) => u.file))
  const imports = new Set(index.links.flatMap((l) => (l.kind === 'imports' && files.has(l.file) ? [`${l.file}:${l.line}`] : [])))
  const isImport = (u: Use, line: number): boolean => !u.by && imports.has(`${u.file}:${line}`)
  const others = new Set(uses.flatMap((u) => (u.lines.some((line) => !isImport(u, line)) ? [u.file] : [])))
  const sure = uses.flatMap((u) => {
    const lines = others.has(u.file) ? u.lines.filter((line) => !isImport(u, line)) : u.lines
    return lines.length > 0 ? [{ ...u, lines }] : []
  })
  const all = (list: readonly Use[]): number => list.reduce((n, u) => n + u.lines.length, 0)
  return { sure, isLess: all(sure) < all(uses) }
}

async function usedBy(f: Folder, own: Definition, within: string, of: number): Promise<Part[]> {
  const users = usersOf(f.index, own.id)
  const search = await f.search(own, users, within)
  const near = nearTo(f.index, own.file)
  const { sure, isLess } = withoutImports(f.index, users.sure)
  const rank = (u: Use): number => near(u.file) + (isTest(u.file) && !isTest(own.file) ? 4 : 0)
  const parts: Array<[string, Use[]]> = [
    [isLess ? SURE_WITHOUT : SURE, sure],
    ...users.throughBase.map(({ base, users: its }): [string, Use[]] => [`Through ${at(base)}, which can end up here:`, its]),
    [`By the name alone, perhaps another ${clean(lastPart(own.name), 80)}:`, users.unsure]
  ]
  /** Tests stand last and by their numbers, unless they are what is asked about. */
  const isAside = (u: Use): boolean => isTest(u.file) && !isTest(own.file) && !isTest(within)
  const lists = parts.map(([title, uses]) => ({ title, its: uses.filter((u) => isIn(u.file, within)).toSorted((a, b) => rank(a) - rank(b)), kept: [] as Use[] }))
  const take = room(of)
  const files = new Set<string>()
  const left: string[] = []
  // What is no test of each kind has the room before the tests of any.
  for (const isLater of [false, true]) {
    for (const { its, kept } of lists) {
      for (const use of its.filter((u) => isAside(u) === isLater)) {
        const n = take(use, !files.has(use.file), isLater)
        left.push(...use.lines.slice(n).map(() => use.file))
        if (n === 0) continue
        files.add(use.file)
        kept.push({ ...use, lines: use.lines.slice(0, n) })
      }
    }
  }
  const share = { left: Math.floor(MAX_SHOWN / of) }
  const lines = lists.flatMap(({ title, kept }) => (kept.length > 0 ? [title, ...[...byFile(kept.filter((u) => !isAside(u))), ...byNumbers(kept.filter(isAside))].map((p) => ({ ...p, share }))] : [])) as Part[]
  const isAny = parts.some(([, uses]) => uses.length > 0)
  // Stand-ins of tests are often many, and nobody asks for them.
  const filled = users.filledBy.filter((d) => !isTest(d.file) || isTest(own.file))
  const inTests = users.filledBy.length - filled.length
  const stands = filled.filter((d) => isIn(d.file, within))
  const outside = filled.length - stands.length
  const whole = { ...users, search }
  const part = within === '' ? undefined : partOf(f.index, own, whole, within)
  return [
    at(own),
    { users: whole, ...(part && { scope: { folder: pathWords(within), part } }) },
    ...(within !== '' && isAny && lines.length === 0 ? [`None of them is in ${pathWords(within)}.`] : []),
    ...lines,
    ...moreUses(left, within),
    ...(users.filledBy.length > 0 ? [`What stands in for it: ${[...stands.slice(0, MAX_NAMES).map(at), ...(stands.length > MAX_NAMES ? [`${stands.length - MAX_NAMES} more`] : []), ...(inTests > 0 ? [`${inTests} in tests`] : []), ...(outside > 0 ? [`${outside} outside of ${pathWords(within)}`] : [])].join('; ')}.`] : []),
    { unexplained: (part ?? whole).search! }
  ]
}

/** What of the users of a definition is in a folder, for the numbers of the answer. */
function partOf(index: CodeIndex, own: Definition, users: Users, within: string): Users {
  const its = (uses: readonly Use[]): Use[] => uses.filter((u) => isIn(u.file, within))
  const search = users.search!
  const perhaps = search.perhaps?.filter((p) => isIn(p.file, within))
  return {
    ...users,
    sure: its(users.sure),
    unsure: its(users.unsure),
    throughBase: users.throughBase.map((b) => ({ base: b.base, users: its(b.users) })),
    open: openCallsOf(index, lastPart(own.name)).filter((at) => isIn(at.slice(0, at.lastIndexOf(':')), within)).length,
    // Where the name is built up or written another way is all that there is to go by: of those, none is better than one outside of the folder.
    search: { ...search, unread: search.unread.filter((u) => isIn(u.file, within)), ...(perhaps?.length && { perhaps }) }
  }
}

/** Which files take one in. */
function takenIn(index: CodeIndex, file: string, within: string): string[] {
  const all = [...new Set(index.links.flatMap((l) => (l.kind === 'imports' && l.to.includes(file) ? [l.file] : [])))]
  const files = all.filter((x) => isIn(x, within)).sort((a, b) => Number(isTest(a)) - Number(isTest(b)))
  if (files.length === 0) return [`No link of the index takes in ${pathWords(file)}${within && ` from ${pathWords(within)}`}. Search for its name: a program or a setting can name it.`]
  return [`${pathWords(file)} is taken in by ${count(files.length, 'file')}${within && ` in ${pathWords(within)}, ${all.length} in all`}:`, ...files.slice(0, MOST).map(pathWords), ...more(files.slice(MOST), within, '')]
}

function used(index: CodeIndex, id: string, title: string, within: string): Part[] {
  const uses = usesOf(index, id)
  const from = definitionOf(index, id)?.file ?? id
  const near = nearTo(index, from)
  // What does the work before what only holds something.
  const rank = ({ to }: (typeof uses.sure)[number]): number => near(to.file) + (to.kind === 'field' || to.kind === 'variable' ? 4 : 0)
  const sure = uses.sure.filter((u) => isIn(u.to.file, within)).toSorted((a, b) => rank(a) - rank(b))
  const files = new Map<string, Row[]>()
  for (const { to, file, lines } of sure.slice(0, MOST)) files.set(to.file, [...(files.get(to.file) ?? []), { name: `${nameOf(to)}:${to.line}`, at: ' at ', note: '', file, lines }])
  // Of a name with too many definitions none is named, and it is said wherever the folder is.
  const perhaps = uses.unsure.filter((u) => u.candidates.length === 0 || u.candidates.some((d) => isIn(d.file, within))).map((u): Row => ({ name: clean(u.name, 80), at: ' at ', note: ` (${u.total} of this name)`, file: u.file, lines: [u.line] }))
  const imports = uses.imports.filter((path) => isIn(path, within))
  const error = index.unread.find((u) => u.file === from && u.why === 'syntax')
  return [
    title,
    ...[...files].map(([file, rows]) => ({ head: pathWords(file), rows })),
    ...more(sure.slice(MOST).map((u) => u.to.file), within, ''),
    ...(sure.length === 0 ? [`nothing ${within === '' ? 'of this folder' : `in ${pathWords(within)}`} for sure`] : []),
    ...(perhaps.length > 0 ? [{ head: 'By the name alone', rows: perhaps.slice(0, 10), end: `${perhaps.length > 10 ? ` and ${perhaps.length - 10} more` : ''}.` }] : []),
    ...(imports.length > 0 ? [`Takes in: ${imports.slice(0, MOST).map(pathWords).join(', ')}${imports.length > MOST ? ` and ${imports.length - MOST} more` : ''}`] : []),
    ...(error ? [brokenWords(error)] : [])
  ]
}

function way(index: CodeIndex, from: Definition[] | string, to: Definition[] | string): string[] {
  // One sentence for a name that is not there; a file is an end by its path.
  const isPath = (x: string): boolean => index.files.some((f) => f.path === x)
  for (const end of [from, to]) if (typeof end === 'string' && !isPath(end)) return [end]
  const ids = (x: Definition[] | string): string[] => (typeof x === 'string' ? [x] : x.slice(0, MAX_ENDS).map((d) => d.id))
  const words = (x: Definition[] | string): string => (typeof x === 'string' ? pathWords(x) : `${nameOf(x[0]!)}${x.length > 1 ? ` (the first ${Math.min(MAX_ENDS, x.length)} of ${x.length} with this name)` : ''}`)
  const shortest = (a: string[], b: string[]): Step[] | undefined => {
    const all = a.flatMap((x) => b.flatMap((y) => (x === y ? [] : [pathBetween(index, x, y) ?? []]))).filter((s) => s.length > 0)
    const doubt = (s: Step[]): number => (s.every((x) => x.link.isSure) ? 0 : 1000) + s.length
    return all.sort((x, y) => doubt(x) - doubt(y))[0]
  }
  const there = shortest(ids(from), ids(to))
  if (there) return stepsOf(index, there)
  const back = shortest(ids(to), ids(from))
  if (back) return [`No way from ${words(from)} to ${words(to)} over the links that the index knows. The other way round there is one:`, ...stepsOf(index, back)]
  return [`No way between ${words(from)} and ${words(to)}, in neither direction, over the links that the index knows: a text, a setting or a call that it cannot follow can still join them${notWhole(index.unread)}.`]
}

const VERBS: Record<Step['link']['kind'], string> = { calls: 'calls', uses: 'uses', type: 'names the type', extends: 'extends', refers: 'refers to', imports: 'takes in', fills: 'stands in for' }

function stepsOf(index: CodeIndex, steps: readonly Step[]): string[] {
  const words = (id: string): string => {
    const d = definitionOf(index, id)
    return d ? nameOf(d) : pathWords(id)
  }
  const place = (id: string): string => {
    const d = definitionOf(index, id)
    return d ? at(d) : pathWords(id)
  }
  const lines = steps.map(({ from, to, link }) => {
    const target = definitionOf(index, to)
    const isInside = target !== undefined && (target.owner === from || (target.file === from && link.from === from && link.name === target.name && link.line === target.line))
    if (isInside) return `${place(from)} holds ${words(to)}`
    return `${place(from)} ${VERBS[link.kind]} ${words(to)} at line ${link.line}${link.isSure ? '' : ', by the name alone'}`
  })
  return [...lines.slice(0, MOST), ...(lines.length > MOST ? [`${lines.length - MOST} more steps.`] : []), place(steps.at(-1)!.to)]
}

function brokenWords(u: Unread): string {
  return `Could not be read: lines ${(u.lines ?? []).slice(0, 5).map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ')}${(u.lines?.length ?? 0) > 5 ? ' and more' : ''}.`
}

const WHY: Record<Unread['why'], string> = {
  syntax: 'parts of it could not be read',
  large: 'it is too large to be read',
  minified: 'it was written by a program',
  binary: 'it is no text',
  unreadable: 'it could not be read',
  link: 'it is a link',
  submodule: 'it is a repo of its own',
  absent: 'git leaves it out of this folder',
  ignored: 'git ignores it',
  left: 'it was not looked at',
  language: 'the index has no rules for its language'
}

function outline(f: Folder, path: string): string[] {
  const { index } = f
  const { isKnown, definitions, unread } = outlineOf(index, path)
  if (path !== '' && isKnown) {
    const [other] = unread.filter((u) => u.why !== 'syntax')
    if (definitions.length === 0) return [`${pathWords(path)}: no definitions${other ? `, as ${WHY[other.why]}` : ''}.`]
    const depth = (d: Definition): number => (d.owner === undefined ? 0 : d.id.slice(d.file.length).split('.').length - 1)
    // What stands at the top first, when there is no room for all.
    const chosen = new Set(definitions.toSorted((a, b) => depth(a) - depth(b)).slice(0, MOST))
    const rest = definitions.filter((d) => !chosen.has(d))
    return [
      `${pathWords(path)}, ${count(definitions.length, 'definition')}`,
      ...definitions.filter((d) => chosen.has(d)).map((d) => `${d.line} ${'  '.repeat(Math.min(depth(d), 4))}${clean(d.signature, 120) || nameOf(d)}`),
      ...(rest.length > 0 ? [`And: ${rest.slice(0, 60).map((d) => `${nameOf(d)} ${d.line}`).join(', ')}${rest.length > 60 ? ` and ${rest.length - 60} more` : ''}.`] : []),
      ...unread.filter((u) => u.why === 'syntax').map(brokenWords)
    ]
  }
  const files = index.files.filter((x) => isIn(x.path, path)).map((x) => x.path)
  if (files.length === 0) {
    const name = path.slice(path.lastIndexOf('/') + 1)
    const same = index.files.filter((x) => x.path.endsWith(`/${name}`) || x.path === name).map((x) => x.path)
    return [`There is no ${pathWords(path)} here.${same.length > 0 ? ` Of this name: ${same.slice(0, 5).map(pathWords).join(', ')}${same.length > 5 ? ` and ${same.length - 5} more` : ''}.` : ''}`]
  }
  const inside = path === '' ? 0 : path.length + 1
  const folders = new Map<string, number>()
  const own: string[] = []
  for (const file of files) {
    const end = file.indexOf('/', inside)
    if (end === -1) own.push(file)
    else folders.set(file.slice(0, end), (folders.get(file.slice(0, end)) ?? 0) + 1)
  }
  const namesOf = (file: string): Definition[] => outlineOf(index, file).definitions.filter((d) => d.owner === undefined).sort((a, b) => Number(b.isExported ?? false) - Number(a.isExported ?? false))
  const lines = own
    .map((file) => ({ file, names: namesOf(file) }))
    .sort((a, b) => Number(b.names.length > 0) - Number(a.names.length > 0) || (a.file < b.file ? -1 : 1))
    .map(({ file, names }) => `${pathWords(file)}: ${names.length === 0 ? 'nothing that the index reads' : `${names.slice(0, MAX_NAMES).map(nameOf).join(', ')}${names.length > MAX_NAMES ? ` and ${names.length - MAX_NAMES} more` : ''}`}`)
  const inner = [...folders].sort((a, b) => b[1] - a[1]).map(([folder, n]) => `${pathWords(folder)}/: ${count(n, 'file')}`)
  return [
    `${path === '' ? 'The whole folder' : pathWords(path)}, ${count(files.length, 'file')}`,
    ...lines.slice(0, MOST),
    ...(lines.length > MOST ? [`${lines.length - MOST} more files in it: ${own.length > 200 ? 'too many to name' : 'ask for one by its path'}.`] : []),
    ...inner.slice(0, MOST),
    ...(inner.length > MOST ? [`${inner.length - MOST} more folders.`] : [])
  ]
}

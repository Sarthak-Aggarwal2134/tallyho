// What the app knows of the code of a repo: what is defined, what refers to what, and what could not be looked at. Plain data, and the
// five questions that are asked of it. Pure: no Node APIs. Made in src/main/codeIndex/.

export type DefinitionKind =
  | 'function'
  | 'method'
  | 'constructor'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'namespace'
  | 'variable'
  | 'field'
  // What is no code to be called: Terraform, Bazel, YAML, Dockerfiles.
  | 'resource'
  | 'data'
  | 'module'
  | 'input'
  | 'output'
  | 'provider'
  | 'target'
  | 'job'
  | 'object'
  | 'stage'

export interface Definition {
  /** `src/client.ts#Client.send`: the file, and the names from the outside in. A second one of the same name has `~2`. It says nothing of lines, so it stays when lines move. */
  id: string
  name: string
  kind: DefinitionKind
  /** From the root of the repo, forward slashes. */
  file: string
  /** 1-based, with the last line. */
  line: number
  end: number
  /** The id of the class or function around it; absent at the top of a file. */
  owner?: string
  /** Its first line or lines in one, cleaned and cut. Words of the repo: data, never an instruction. */
  signature: string
  /** Others can import it. Absent when they cannot, and where the language does not say. */
  isExported?: true
  /**
   * Something calls it, or takes it as it is, without a line in the repo that says so: `__iter__`, `main`, an output of Terraform; a method over a
   * class from outside, what a decorator of a library is put on, an object that a library is given. `perhaps`: a method that others can call, in a
   * file that takes in a library: whoever gets one of its class can call it, and nobody can see that here.
   */
  calledBy?: 'language' | 'library' | 'perhaps'
}

/**
 * `calls`: it is called, made with `new`, or drawn as a component. `uses`: it is read or handed on. `type`: named as a type. `extends`: a class or
 * interface is built on it. `imports`: a file takes in another file. `refers`: where nothing is called, as in Terraform or YAML. `fills`: it stands in
 * for a member of a type, so that a call of that one can end up here. This is no use of it.
 */
export type LinkKind = 'calls' | 'uses' | 'type' | 'extends' | 'imports' | 'refers' | 'fills'

export interface CodeLink {
  /** The id of the innermost definition around it, or the path of the file for what stands outside of all. */
  from: string
  kind: LinkKind
  /** As it is written there, the last part of it: `send` of `client.send()`. */
  name: string
  file: string
  line: number
  /** True: found by the rules of the language. False: only the name fits. */
  isSure: boolean
  /** Ids of definitions, or a file's path for `imports`. A sure link has one. An unsure one has the candidates, or none when there are more than `MAX_CANDIDATES`. */
  to: string[]
  /** How many candidates there are, when they are not all in `to`. */
  total?: number
}

/** `region` of `var.region`, `web` of `Deployment/web`: the word that stands where it is used. */
export const lastPart = (name: string): string => name.split(/[./]/).at(-1) || name

/** With more of them a name says nothing. */
export const MAX_CANDIDATES = 5

/**
 * `syntax`: parts of it could not be read (`lines`), the rest was. `large`, `minified`, `binary`, `unreadable`: not looked at. `link`: a symbolic link,
 * which may lead anywhere. `submodule`: a repo of its own. `absent`: git has it, and leaves it out of this folder. `ignored`: git ignores it.
 * `left`: without git, what is hidden or holds the packages of others. `language`: no rules for it; the words in it are known.
 */
export type UnreadReason = 'syntax' | 'large' | 'minified' | 'binary' | 'unreadable' | 'link' | 'submodule' | 'absent' | 'ignored' | 'left' | 'language'

export interface Unread {
  file: string
  why: UnreadReason
  /** For `syntax`: first and last lines of what was left out. */
  lines?: Array<[number, number]>
}

export interface IndexedFile {
  path: string
  /** `typescript`, `python`, … as the table of languages names it; absent for a file without rules. */
  language?: string
}

export interface CodeIndex {
  files: IndexedFile[]
  definitions: Definition[]
  links: CodeLink[]
  unread: Unread[]
  /** For files without rules, and for the parts with a syntax error: each word that is also the last part of a definition's name, with the files it stands in. */
  words: Record<string, string[]>
}

// ---- The five questions ----
// Each answers with data: step 2 makes short lines of it. Sure is never mixed with unsure, what was left out is counted, and what was not
// looked at is said, so that "no use found" is never said of what nobody read.

/** Something that uses another thing: who, and each line on which it does. */
export interface Use {
  /** The definition around it; absent for what stands outside of all in its file. */
  by?: Definition
  file: string
  kinds: LinkKind[]
  lines: number[]
}

export interface Users {
  sure: Use[]
  /** Where only the name fits, so that it may be another one of that name. */
  unsure: Use[]
  /**
   * Users of the member that this one stands in for: of the same name in a class or an interface that its own is built on, in an interface of Go
   * whose methods it has, or in the type that its object was given for. A call there can end up here, and nobody can tell from the code alone.
   */
  throughBase: Array<{ base: Definition; users: Use[] }>
  /** The other way round: what stands in for this one, so that a use of it can end up there. */
  filledBy: Definition[]
  /** So many uses of this name fit more than `MAX_CANDIDATES` definitions, and count for none. */
  open: number
  /** Files that have the word and that nobody checked: no rules for the language, or an error in just that part. */
  unchecked: string[]
  calledBy?: Definition['calledBy']
  /** Where else the word itself stands, so that no use goes without a word. */
  search?: Search | undefined
}

/**
 * The last part of a name, looked for in all files of the folder as they are now, those that the index could not read too. The definition itself is no
 * place, and neither is a line that is among the uses, or that counts as `Users.open`.
 */
export interface Search {
  name: string
  /** So many files were looked through. */
  files: number
  /** A place is a line. The nearest few, those that no link explains first; with uses of it at hand only these. */
  places: Array<{
    file: string
    line: number
    /** Another definition of this name, that the line has or leads to for sure. */
    isOf?: string
  }>
  total: number
  /** So many of them no link explains: each could be a use of it. */
  open: number
  inFiles: number
  /** So many of the open ones are only in a comment or a document, and are not among `places`. */
  quiet?: number
  /** Asked for a folder: the three numbers of it alone, and `places` are of it too. */
  within?: { total: number; open: number; inFiles: number }
  /** What could not be looked through; when nothing was found, with what git ignores. */
  unread: Unread[]
  /**
   * Only looked for when nothing was found: where the first part of the name stands before what is put behind it (`'on_' + what`), and where the
   * name is written in another way (`<my-button>`, other capitals).
   */
  perhaps?: Array<{ file: string; line: number; how: 'parts' | 'writing' }>
}

interface Lookup {
  byId: Map<string, Definition>
  byFile: Map<string, Definition[]>
  byName: Map<string, Definition[]>
  /** By what they lead to. */
  into: Map<string, CodeLink[]>
  from: Map<string, CodeLink[]>
  members: Map<string, Definition[]>
  /** Calls with too many candidates, by name: `file:line` of each. */
  open: Map<string, string[]>
}

const lookups = new WeakMap<CodeIndex, Lookup>()

function put<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

function lookupOf(index: CodeIndex): Lookup {
  const known = lookups.get(index)
  if (known) return known
  const look: Lookup = { byId: new Map(), byFile: new Map(), byName: new Map(), into: new Map(), from: new Map(), members: new Map(), open: new Map() }
  for (const d of index.definitions) {
    look.byId.set(d.id, d)
    put(look.byFile, d.file, d)
    put(look.byName, d.name, d)
    // `var.region` and `Deployment/web` are found by their last part too.
    const last = lastPart(d.name)
    if (last !== d.name) put(look.byName, last, d)
    if (d.owner !== undefined) put(look.members, d.owner, d)
  }
  for (const link of index.links) {
    put(look.from, link.from, link)
    for (const to of link.to) put(look.into, to, link)
    if (link.to.length === 0) put(look.open, link.name, `${link.file}:${link.line}`)
  }
  lookups.set(index, look)
  return look
}

export const definitionOf = (index: CodeIndex, id: string): Definition | undefined => lookupOf(index).byId.get(id)
/** What stands inside of a class or a function, in the order of its lines. */
export const membersOf = (index: CodeIndex, id: string): Definition[] => (lookupOf(index).members.get(id) ?? []).toSorted((a, b) => a.line - b.line)

/** What a file defines, in the order of its lines. `unread` says what is missing in it, and why. */
export function outlineOf(index: CodeIndex, file: string): { isKnown: boolean; definitions: Definition[]; unread: Unread[] } {
  const definitions = (lookupOf(index).byFile.get(file) ?? []).toSorted((a, b) => a.line - b.line || b.end - a.end)
  const unread = index.unread.filter((u) => u.file === file)
  return { isKnown: definitions.length > 0 || unread.length > 0 || index.files.some((f) => f.path === file), definitions, unread }
}

/**
 * Definitions by a name (`send`), a name with what is around it (`Client.send`), or an id. The same name first; then the same but for capitals;
 * then those that have it in them. `total` counts them all. `isNear`: none has the name that was asked for.
 */
export function findDefinitions(index: CodeIndex, name: string, limit = 20): { found: Definition[]; total: number; words: string[]; isNear?: true } {
  const { byId, byName } = lookupOf(index)
  const wanted = name.trim()
  const words = Object.hasOwn(index.words, wanted) ? index.words[wanted]! : []
  const own = byId.get(wanted)
  if (own) return { found: [own], total: 1, words }
  const last = byName.has(wanted) ? wanted : (wanted.split(/[.#:/]+/).at(-1) ?? '')
  if (last === '') return { found: [], total: 0, words }
  const pathOf = (d: Definition): string => d.id.slice(d.file.length + 1).replace(/~\d+$/, '')
  const isAsked = (d: Definition): boolean => last === wanted || `.${pathOf(d)}`.endsWith(`.${wanted}`) || (wanted.includes('#') && `/${d.file}#${pathOf(d)}`.endsWith(`/${wanted}`))
  let found = (byName.get(last) ?? []).filter(isAsked)
  const isNear = found.length === 0
  if (isNear) {
    const low = last.toLowerCase()
    const near = index.definitions.filter((d) => d.name.toLowerCase().includes(low))
    found = near.toSorted((a, b) => Number(b.name.toLowerCase() === low) - Number(a.name.toLowerCase() === low) || a.name.length - b.name.length)
  }
  const weight = (d: Definition): number => (d.owner === undefined ? 0 : 1)
  if (found.length > 1 && found[0]!.name === last) found = found.toSorted((a, b) => weight(a) - weight(b))
  return { found: found.slice(0, limit), total: found.length, words, ...(isNear && found.length > 0 && { isNear: true as const }) }
}

/** Links as uses: one for each definition or file that they come from. */
function usesIn(byId: Map<string, Definition>, links: readonly CodeLink[]): Use[] {
  const uses = new Map<string, Use>()
  for (const link of links) {
    let use = uses.get(link.from)
    const by = byId.get(link.from)
    if (!use) uses.set(link.from, (use = { ...(by && { by }), file: link.file, kinds: [], lines: [] }))
    if (!use.kinds.includes(link.kind)) use.kinds.push(link.kind)
    if (!use.lines.includes(link.line)) use.lines.push(link.line)
  }
  return [...uses.values()].sort((a, b) => (a.file === b.file ? a.lines[0]! - b.lines[0]! : a.file < b.file ? -1 : 1))
}

/** What a class is built on, or what is built on it, near ones first. */
function along(look: Lookup, id: string, isUp: boolean): string[] {
  const found: string[] = []
  const queue = [id]
  for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
    for (const link of (isUp ? look.from : look.into).get(at) ?? []) {
      if (link.kind !== 'extends') continue
      // One that is not sure counts too: a use there can end up here all the same.
      for (const next of isUp ? link.to : [link.from]) {
        if (next === id || found.includes(next)) continue
        found.push(next)
        queue.push(next)
      }
    }
  }
  return found
}

/** The members that one stands in for, or those that stand in for it. */
function relatives(look: Lookup, own: Definition, isUp: boolean): Definition[] {
  const found = new Set<Definition>()
  const queue = [own]
  for (let at = queue.shift(); at; at = queue.shift()) {
    const next = (isUp ? look.from : look.into).get(at.id)?.flatMap((l) => (l.kind === 'fills' && l.isSure ? (look.byId.get(isUp ? l.to[0]! : l.from) ?? []) : [])) ?? []
    if (at.owner !== undefined && (at.kind === 'method' || at.kind === 'field')) {
      for (const type of along(look, at.owner, isUp)) next.push(...(look.members.get(type)?.filter((d) => d.name === own.name && (d.kind === 'method' || d.kind === 'field')).slice(0, 1) ?? []))
    }
    for (const d of next) {
      if (d === own || found.has(d)) continue
      found.add(d)
      queue.push(d)
    }
  }
  return [...found]
}

/** Whoever makes one of a class calls its constructor, and that of the class above when it has none of its own. */
function makers(look: Lookup, own: Definition): Users['throughBase'] {
  if (own.kind !== 'constructor' || own.owner === undefined) return []
  const hasOwn = (id: string): boolean => look.members.get(id)?.some((d) => d.kind === 'constructor') ?? false
  return [own.owner, ...along(look, own.owner, false).filter((id) => !hasOwn(id))].flatMap((id) => {
    const base = look.byId.get(id)
    return base ? [{ base, users: usesIn(look.byId, (look.into.get(id) ?? []).filter((l) => l.isSure && l.kind === 'calls')) }] : []
  })
}

/** Who uses a definition, by the links alone. */
export function usersOf(index: CodeIndex, id: string): Users {
  const look = lookupOf(index)
  const own = look.byId.get(id)
  const usesTo = (to: string, isSure: boolean): Use[] => usesIn(look.byId, (look.into.get(to) ?? []).filter((l) => l.isSure === isSure && l.kind !== 'fills'))
  const users: Users = {
    sure: usesTo(id, true),
    unsure: usesTo(id, false),
    throughBase: own ? [...makers(look, own), ...relatives(look, own, true).map((base) => ({ base, users: usesTo(base.id, true) }))] : [],
    filledBy: own ? relatives(look, own, false) : [],
    open: own ? (look.open.get(lastPart(own.name))?.length ?? 0) : 0,
    unchecked: own && Object.hasOwn(index.words, lastPart(own.name)) ? index.words[lastPart(own.name)]! : []
  }
  // That others perhaps call it matters only when nobody here does.
  if (own?.calledBy && !(own.calledBy === 'perhaps' && isLinked(users))) users.calledBy = own.calledBy
  return users
}

/** In a folder of the index, or the file itself; `''` is all of it. */
export const isIn = (path: string, folder: string): boolean => folder === '' || path === folder || path.startsWith(`${folder}/`)

/** `file:line` of each call that `Users.open` counts. */
export const openCallsOf = (index: CodeIndex, name: string): readonly string[] => lookupOf(index).open.get(name) ?? []

/** The lines on which nothing has to be looked for, with what they are of: `''` for a use that is said already, else the id of another definition. */
export function explained(index: CodeIndex, own: Definition, users: Users): Map<string, string> {
  const look = lookupOf(index)
  const name = lastPart(own.name)
  const lines = new Map<string, string>()
  for (const d of look.byName.get(name) ?? []) {
    if (d === own) continue
    lines.set(`${d.file}:${d.line}`, d.id)
    for (const link of look.into.get(d.id) ?? []) if (link.isSure && link.name === name) lines.set(`${link.file}:${link.line}`, d.id)
  }
  if (!isLinked(users)) return lines
  for (const place of look.open.get(name) ?? []) lines.set(place, '')
  for (const use of [...users.sure, ...users.unsure, ...users.throughBase.flatMap((b) => b.users)]) for (const line of use.lines) lines.set(`${use.file}:${line}`, '')
  return lines
}

/** How near files are to one: 0 itself, 1 those that take it in or that it takes in, 2 those beside it. All others are far. */
export function nearTo(index: CodeIndex, file: string): (path: string) => number {
  const look = lookupOf(index)
  const taken = new Set((look.into.get(file) ?? []).flatMap((l) => (l.kind === 'imports' ? [l.file] : [])))
  for (const from of [file, ...(look.byFile.get(file) ?? []).map((d) => d.id)]) for (const l of look.from.get(from) ?? []) if (l.kind === 'imports' && l.to[0] !== undefined) taken.add(l.to[0])
  const folder = file.slice(0, file.lastIndexOf('/') + 1)
  return (path) => (path === file ? 0 : taken.has(path) ? 1 : path.startsWith(folder) && !path.includes('/', folder.length) && folder !== '' ? 2 : 3)
}

/** Some link leads to it, to what it stands in for, or could. */
export const isLinked = (u: Users): boolean => u.sure.length + u.unsure.length > 0 || u.throughBase.some((b) => b.users.length > 0)

/** True only when the name was looked for in every file and stands nowhere else, and nothing calls it by contract. */
export const isNoUseFound = (u: Users): boolean => !isLinked(u) && !u.calledBy && u.open + u.unchecked.length === 0 && u.search?.total === 0 && u.search.unread.length === 0 && !u.search.perhaps

const count = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`
/** With names of files as the repo has them: whoever prints it cleans it. */
function missingIn({ unread }: Search): string {
  const named = (list: readonly Unread[]): string => `${list.slice(0, 5).map((x) => x.file).join(', ')}${list.length > 5 ? ', …' : ''}.`
  const [ignored, left] = [unread.filter((u) => u.why === 'ignored'), unread.filter((u) => u.why === 'left')]
  const others = unread.filter((u) => !ignored.includes(u) && !left.includes(u))
  return [
    ...(others.length > 0 ? [` ${others.length} could not be read: ${named(others)}`] : []),
    ...(ignored.length > 0 ? [` Not looked at, as git ignores ${ignored.length === 1 ? 'it' : 'them'}: ${named(ignored)}`] : []),
    ...(left.length > 0 ? [` Not looked at: ${named(left)}`] : [])
  ].join('')
}

/** An answer for a folder: `part` has of the users what is in it. */
export interface Scope {
  folder: string
  part: Users
}

/** Of each kind of use, so many, and how it is said. */
function kinds(u: Users): Array<{ n: number; words: (n: number) => string }> {
  const lines = (uses: readonly Use[]): number => uses.reduce((n, x) => n + x.lines.length, 0)
  return [
    { n: lines(u.sure), words: (n) => count(n, 'sure use') },
    { n: u.throughBase.reduce((all, b) => all + lines(b.users), 0), words: (n) => `${count(n, 'use')} through a type or the class` },
    { n: lines(u.unsure), words: (n) => `${count(n, 'use')} by the name alone` },
    { n: u.open, words: (n) => `${count(n, 'call')} that ${n === 1 ? 'fits' : 'fit'} more than ${MAX_CANDIDATES} definitions of this name` }
  ]
}

/**
 * What an answer begins with: how many uses of each kind there are, and how many places nobody can explain. A list of uses alone looks whole, and is
 * not. Its length does not hang on how common the name is. For a folder each number is of it, and the first says how many there are in all.
 */
export function usersWords(u: Users, isListed = true, scope?: Scope): string | undefined {
  if (!isLinked(u)) return noUseWords(u, scope)
  const own = kinds(scope?.part ?? u)
  const all = kinds(u)
  const first = all.findIndex((k) => k.n > 0)
  const parts = own.flatMap((k, i) => (k.n > 0 && !(scope && i === first) ? [k.words(k.n)] : []))
  const head = scope ? `${own[first]!.words(own[first]!.n)} in ${scope.folder}, ${all[first]!.n.toLocaleString('en-US')} in all` : ''
  const said = (more: readonly string[]): string => (!scope ? joined(more) : more.length > 0 ? `${head}. Also in ${scope.folder}: ${joined(more)}` : head)
  const s = (scope?.part ?? u).search
  if (!s) return `${said(parts)}. Nobody looked where else the name stands.`
  const open = s.within?.open ?? s.open
  if (open === 0) return `${said(parts)}.${s.total === 0 ? ` The word "${s.name}" stands nowhere else in ${count(s.files, 'file')}.` : ''}${missingIn(s)}`
  const some = s.places.filter((p) => p.isOf === undefined).map((p) => `${p.file}:${p.line}`)
  const list = isListed ? `: ${some.join(', ')}${some.length < open ? ', and more' : ''}` : ''
  return `${said([...parts, `${open.toLocaleString('en-US')} more ${open === 1 ? 'place' : 'places'} with the word "${s.name}" that no link explains`])}${list}.${missingIn(s)}`
}
const joined = (parts: readonly string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)!}`)

/** What to say of something that no link leads to; undefined when one does, or when nobody looked. Never that nobody uses it: that cannot be known. */
export function noUseWords(u: Users, scope?: Scope): string | undefined {
  if (isLinked(u)) return undefined
  if (!u.search) return undefined
  const by = !u.calledBy ? '' : u.calledBy === 'perhaps' ? 'A library could call it. ' : 'Called by the language or a library. '
  const { name, files, total, open, inFiles, perhaps } = (scope?.part ?? u).search!
  if (total === 0 && perhaps) {
    const at = (how: 'parts' | 'writing'): string => perhaps.filter((p) => p.how === how).map((p) => `${p.file}:${p.line}`).join(', ')
    const [parts, writing] = [at('parts'), at('writing')]
    return `${by}No link leads to it, and the word "${name}" stands nowhere else in ${count(files, 'file')}.${parts && ` It is perhaps built from parts at ${parts}.`}${writing && ` It is perhaps written in another way at ${writing}.`}${missingIn(u.search)}`
  }
  const own = u.search.within
  if (scope && own && total > 0) return `${by}No link leads to it. The word "${name}" stands in ${count(own.total, 'more place')} in ${scope.folder}, ${total.toLocaleString('en-US')} in all, and ${own.open.toLocaleString('en-US')} of those in ${scope.folder} could be a use of it.${missingIn(scope.part.search!)}`
  if (total === 0) return `${by}${by ? 'No other use' : 'No use'} found. The word "${name}" was looked for in ${count(files, 'file')}.${missingIn(u.search)}`
  return `${by}No link leads to it. The word "${name}" stands in ${count(total, 'more place')} in ${count(inFiles, 'file')}, and ${open.toLocaleString('en-US')} of them could be a use of it.${missingIn(u.search)}`
}

export interface Uses {
  /** One for each file that the lines are in: the methods of a type in Go can stand in several. */
  sure: Array<{ to: Definition; kinds: LinkKind[]; file: string; lines: number[] }>
  unsure: Array<{ name: string; kind: LinkKind; file: string; line: number; candidates: Definition[]; total: number }>
  /** Files that it takes in, when a file was asked for. */
  imports: string[]
}

/** What a definition uses, with what stands inside of it; or a file, by its path: what all of it uses. */
export function usesOf(index: CodeIndex, id: string): Uses {
  const look = lookupOf(index)
  const from: string[] = []
  const isFile = !look.byId.has(id)
  const queue = isFile ? [id, ...(look.byFile.get(id) ?? []).map((d) => d.id)] : [id]
  const seen = new Set(queue)
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    from.push(at)
    for (const inner of look.members.get(at) ?? []) {
      if (!seen.has(inner.id)) queue.push(inner.id)
      seen.add(inner.id)
    }
  }
  const sure = new Map<string, Uses['sure'][number]>()
  const uses: Uses = { sure: [], unsure: [], imports: [] }
  for (const link of from.flatMap((x) => look.from.get(x) ?? [])) {
    // Of a file only what stands in it, also when a type in it has methods elsewhere.
    if (isFile && link.file !== id) continue
    const [first] = link.to
    if (link.kind === 'fills') continue
    if (link.kind === 'imports') {
      if (first !== undefined && !uses.imports.includes(first)) uses.imports.push(first)
    } else if (!link.isSure) {
      uses.unsure.push({ name: link.name, kind: link.kind, file: link.file, line: link.line, candidates: link.to.flatMap((x) => look.byId.get(x) ?? []), total: link.total ?? link.to.length })
    } else if (first !== undefined && !seen.has(first)) {
      const to = look.byId.get(first)
      const key = `${first}\0${link.file}`
      const known = sure.get(key)
      if (known) {
        if (!known.kinds.includes(link.kind)) known.kinds.push(link.kind)
        if (!known.lines.includes(link.line)) known.lines.push(link.line)
      } else if (to) sure.set(key, { to, kinds: [link.kind], file: link.file, lines: [link.line] })
    }
  }
  uses.sure = [...sure.values()].sort((a, b) => (a.file === b.file ? a.lines[0]! - b.lines[0]! : a.file < b.file ? -1 : 1))
  uses.unsure.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1))
  return uses
}

export interface Step {
  from: string
  to: string
  link: CodeLink
}

/** The shortest way from one definition or file to another, along what each uses. Over sure links; only without such a way over unsure ones too, which the links say. */
export function pathBetween(index: CodeIndex, from: string, to: string): Step[] | undefined {
  const look = lookupOf(index)
  const walk = (withUnsure: boolean): Step[] | undefined => {
    const came = new Map<string, Step | undefined>([[from, undefined]])
    let edge = [from]
    while (edge.length > 0) {
      const next: string[] = []
      for (const at of edge) {
        if (at === to) {
          const steps: Step[] = []
          for (let step = came.get(at); step; step = came.get(step.from)) steps.unshift(step)
          return steps
        }
        const reach = (x: string, link: CodeLink): void => {
          if (came.has(x)) return
          came.set(x, { from: at, to: x, link })
          next.push(x)
        }
        for (const link of look.from.get(at) ?? []) if (link.kind !== 'fills' && (link.isSure || withUnsure)) for (const x of link.to) reach(x, link)
        // What stands inside of it is a part of it.
        const inside = look.byId.has(at) ? look.members.get(at) : look.byFile.get(at)
        for (const d of inside ?? []) reach(d.id, { from: at, kind: 'uses', name: d.name, file: d.file, line: d.line, isSure: true, to: [d.id] })
      }
      edge = next
    }
    return undefined
  }
  return walk(false) ?? walk(true)
}

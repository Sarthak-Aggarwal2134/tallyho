// What a term comes to once all files are known: which definitions it means, and what can be reached from there.
import type { FileFacts, RawDefinition, RawImport, Signature, Term } from '../facts'

export interface LinkedFile {
  path: string
  facts: FileFacts
  definitions: Known[]
}
/** A definition of the repo, in its file. */
export interface Known {
  id: string
  file: LinkedFile
  raw: RawDefinition
  members?: Map<string, Known[]>
}

/** What the type parameters stand for. */
export type Env = ReadonlyMap<string, Value>
type Value = Val | undefined
export type { Value }

export type Val =
  /**
   * The thing itself: a function, a class, a variable that holds one. `on`: what a method was taken from. `isSelf`, here and below: or something
   * that is built on it, as nobody knows from the inside of a class which one it is.
   */
  | { v: 'def'; d: Known; env?: Env | undefined; on?: Val; isSelf?: boolean | undefined }
  /** One of a class or a type. */
  | { v: 'one'; d: Known; env?: Env | undefined; isSelf?: boolean | undefined }
  /** What is above a class, for `super`. */
  | { v: 'above'; d: Known; env?: Env | undefined }
  | { v: 'module'; files: readonly LinkedFile[] }
  | { v: 'object'; term: Extract<Term, { is: 'object' }>; file: LinkedFile; env?: Env | undefined }
  | { v: 'function'; term: Extract<Term, { is: 'function' }>; file: LinkedFile; env?: Env | undefined }
  | { v: 'list'; of: Value }
  | { v: 'map'; of: Value; key: Value; isOpen?: boolean | undefined }
  | { v: 'tuple'; of: Value[] }
  | { v: 'promise'; of: Value }
  /** A function of the language itself. */
  | { v: 'native'; takes?: Value[]; gives?: Value | ((args: Value[]) => Value) }
  /** `Promise`, `Object`: an object of the language that gives back what it was given. */
  | { v: 'library'; name: string }
  | { v: 'either'; of: Value[] }
  /**
   * Nothing of the repo. `isPlain`: and nothing of the repo comes out of it, as from a text or a number. `isGiven`: something of the repo went
   * into it, as `Pointer[Client]`, and can come out again.
   */
  | { v: 'outside'; isPlain?: true; isGiven?: true }

export const PLAIN: Val = { v: 'outside', isPlain: true }
export const OUTSIDE: Val = { v: 'outside' }
const GIVEN: Val = { v: 'outside', isGiven: true }

/**
 * `known`: these are all. `partly`: there may be others. `none`: nothing of the repo is meant. `unknown`: nobody can say. `lacks`: a class of the repo
 * has no such member. Something else puts it there then, a class below, a fixture, a base from outside: nobody can say either, but where one of two
 * types is meant, it is the one that has it.
 */
export interface Found {
  defs: Known[]
  value: Value
  state: 'known' | 'partly' | 'none' | 'unknown' | 'lacks'
}
export const NONE: Found = { defs: [], value: OUTSIDE, state: 'none' }
/** Several of one name, each with what it holds: of what each system has of its own nobody can say which it is. */
export const allOf = (e: Evaluator | undefined, defs: readonly Known[]): Found => ({ defs: [...defs], value: defs.length === 1 ? e?.valueOf(defs[0]!) : e?.either(defs.map((d) => e.valueOf(d))), state: 'known' })
export const UNKNOWN: Found = { defs: [], value: undefined, state: 'unknown' }
/** A star import that does not bring the name at all. */
const NOTHING: Found = { defs: [], value: PLAIN, state: 'none' }
const LACKS: Found = { defs: [], value: undefined, state: 'lacks' }

/** What differs from language to language. */
export interface Rules {
  /** The files that an import takes in; `outside` for one that is not of this repo, `plain` when it is of the language; undefined when it should be there and is not. */
  filesOf(file: LinkedFile, from: RawImport): readonly LinkedFile[] | 'outside' | 'plain' | undefined
  /** A name that its file does not define. */
  free(file: LinkedFile, name: string): Found
  /** What a name of the language itself stands for as a type: `Promise<X>`. Undefined when it is none. */
  typeNamed?(name: string, types: Value[], args: Value[]): Value
  /** Of a list, a map, a promise and the like. */
  native?(e: Evaluator, on: Val, name: string): Value
  /** What a module gives under a name. */
  exported(e: Evaluator, files: readonly LinkedFile[], name: string, space: 'value' | 'type'): Found
  /** Python: a class that is reached in two ways is asked after both. Else the first base goes first, with all above it. */
  isInLine?: boolean
  /** Functions of one name are told apart by what they take, and one in the class above is not hidden by another in the class below. */
  hasOverloads?: boolean
  /** Go: of what is embedded, the one that is less deep has the name. */
  isByDepth?: boolean
  /** Calling a class makes one of it. */
  callMakes?: boolean
  /** The methods by which one of a class is called, entered and walked through. */
  special?: { call: string; enter: string; each: string; item: string; get: string }
  /** The names of constructors. */
  constructors: readonly string[]
  /** Go: the methods of a type can stand in other files. */
  moreMembers?(d: Known): readonly Known[]
  /** And the type of such a method. */
  ownerOf?(d: Known): Known | undefined
  /** Go: the methods of interfaces that this one stands in for, as its type has all that they ask for. */
  fillsOf?(d: Known): readonly Known[]
  /** What the language, or a tool that everybody has for it, calls by its name or its place. */
  byContract?(d: Known, owner: Known | undefined): RawDefinition['calledBy']
  /** A class can be called by the one above it. */
  callsDown?: true
  /** Whether others can use a member of this name. Without this rule: when it does not begin with `_` or `#`. */
  isOpenName?(name: string): boolean
  /** What the language's own library calls is all known to `byContract()`. */
  knowsOwnLibrary?: true
  /** A class above that calls nothing: `object`, `Generic[T]`. */
  isPlainBase?(base: Term, file: LinkedFile): boolean
  /** A module of the language itself. */
  isOwnModule?(from: string): boolean
  /** What a loop gets, where that is not the element. */
  eachOf?(on: Val): Value
  /** The evaluator that asks these rules, once it is there. */
  start?(e: Evaluator): void
  /** What is found out about all of the repo at once, before the first question. */
  prepare?(): void
  /** Python: what the star import at this place brings under a name; undefined when it is certain that it brings nothing. */
  starred?(e: Evaluator, file: LinkedFile, at: number, name: string): Found | undefined
  /** Python: a class of the repo has this one, or one over it, as one of several bases: `super()` in it can be one of the others. */
  isShared?(d: Known): boolean
  /** Python: what a class gives when it is called, where that is not certain to be one of it. */
  isMadeBySelf?(mark: Term, file: LinkedFile): boolean
  /** Members that each object of the language has. */
  hasEach?(name: string): boolean
  /** Of a module from outside: a function that gives back what it was given, as Python's `copy.copy`. */
  outsideMember?(from: string, name: string): Value
}

const signaturesOf = (raw: RawDefinition): Signature[] => (raw.overloads ? [raw, ...raw.overloads] : [raw])

/** What was found out for a file. Files with the same content have the very same terms, so nothing may be kept by a term alone. */
interface Notes {
  /** Each with the steps that it took, so that whoever finds it here pays as much as whoever worked it out. */
  values: Map<Term, { value: Value; steps: number }>
  /** What the names that it does not define mean in it. */
  frees: Map<string, Found>
  busy: Set<Term>
  /** Names whose meaning is being looked up. */
  following: Set<Term>
}

const MAX_DEPTH = 60
/**
 * So many steps for one question. What people write takes up to 2,400 (measured on six repos); where type parameters are handed on, each line can double them, and
 * thirty lines would never end.
 */
const MAX_STEPS = 20_000
/** After so many questions of one file that took too many, the others of it get less. */
const MAX_SPENT = 20
const FEW_STEPS = 500
const SPENT = new Error('Too many steps.')
/** Terms that mean something with a name of its own. */
const FOLLOWED: ReadonlySet<string> = new Set(['def', 'import', 'star', 'member', 'free', 'local', 'either'])
const HOLDS_MEMBERS: ReadonlySet<string> = new Set(['class', 'interface', 'type', 'enum', 'namespace', 'variable', 'function', 'method'])

export class Evaluator {
  private readonly notes = new Map<LinkedFile, Notes>()
  private depth = 0
  private steps = 0
  private limit = MAX_STEPS
  private readonly spent = new Map<LinkedFile, number>()

  constructor(readonly rules: Rules) {
    rules.start?.(this)
  }

  /** What was found out is forgotten: it takes as much room as all else. */
  forget(): void {
    this.notes.clear()
    this.lines.clear()
    this.spent.clear()
  }

  /**
   * One question of a file, with an end. Undefined when it took too many steps: nobody knows then. Of what was cut off nothing is kept, and what
   * is found in the notes costs as much as working it out, so the answer does not hang on what was asked before.
   */
  bounded<T>(file: LinkedFile, run: () => T): T | undefined {
    const spent = this.spent.get(file) ?? 0
    this.limit = spent < MAX_SPENT ? MAX_STEPS : FEW_STEPS
    this.steps = 0
    try {
      return run()
    } catch (e) {
      // Too deep for the stack is too much as well.
      if (e !== SPENT && !(e instanceof RangeError)) throw e
      this.spent.set(file, spent + 1)
      this.depth = 0
      this.looking.clear()
      this.asked.clear()
      for (const { busy, following } of this.notes.values()) {
        busy.clear()
        following.clear()
      }
      return undefined
    }
  }

  private pay(steps: number): void {
    this.steps += steps
    if (this.steps > this.limit) throw SPENT
  }

  private notesOf(file: LinkedFile): Notes {
    let notes = this.notes.get(file)
    if (!notes) this.notes.set(file, (notes = { values: new Map(), frees: new Map(), busy: new Set(), following: new Set() }))
    return notes
  }

  membersOf(d: Known): Map<string, Known[]> {
    if (d.members) return d.members
    const members = new Map<string, Known[]>()
    const at = d.file.definitions.indexOf(d)
    for (const m of [...d.file.definitions.filter((x) => x.raw.owner === at), ...(this.rules.moreMembers?.(d) ?? [])]) {
      const list = members.get(m.raw.name)
      if (list) list.push(m)
      else members.set(m.raw.name, [m])
    }
    d.members = members
    return members
  }

  /** What the term is. Without `env` it is kept. */
  evaluate(term: Term | undefined, file: LinkedFile, env?: Env): Value {
    if (!term) return undefined
    const isKept = !env || env.size === 0
    const { values, busy } = this.notesOf(file)
    const known = isKept ? values.get(term) : undefined
    this.pay(known?.steps ?? 1)
    if (known) return known.value
    if (busy.has(term) || this.depth > MAX_DEPTH) return undefined
    const before = this.steps - 1
    busy.add(term)
    this.depth++
    const value = this.work(term, file, env)
    this.depth--
    busy.delete(term)
    // What was cut off in the middle of a circle could be known from another side.
    if (isKept && (value !== undefined || this.depth === 0)) values.set(term, { value, steps: this.steps - before })
    return value
  }

  private work(term: Term, file: LinkedFile, env?: Env): Value {
    switch (term.is) {
      case 'def':
        return this.valueOf(file.definitions[term.at]!, env)
      case 'local':
        return this.evaluate(file.facts.locals[term.at], file, env)
      case 'import':
      case 'star':
      case 'free':
        return this.find(term, file, env).value
      case 'member':
        return this.look(this.evaluate(term.of, file, env), term.name).value
      case 'call':
        return this.call(this.evaluate(term.of, file, env), (term.args ?? []).map((a) => this.evaluate(a, file, env)), term.types?.map((x) => this.evaluate(x, file, env)))
      case 'one':
        return this.oneOf(term, file, env)
      case 'self':
        return { v: term.isClass ? 'def' : 'one', d: file.definitions[term.at]!, isSelf: true }
      case 'guards': {
        const by = this.guardOf(term.of, file, env)
        return by ? this.evaluate(by.raw.guards!, by.file) : PLAIN
      }
      case 'class': {
        const of = this.evaluate(term.of, file, env)
        const parts = of?.v === 'either' ? of.of : [of]
        return this.either(parts.map((x) => (x?.v === 'one' ? { v: 'def', d: x.d, env: x.env, isSelf: x.isSelf } : x)))
      }
      case 'super':
        return { v: 'above', d: file.definitions[term.at]!, env }
      case 'item':
        return this.item(this.evaluate(term.of, file, env), term.at)
      case 'each': {
        const of = this.each(this.evaluate(term.of, file, env))
        return term.at === undefined ? of : this.item(of, term.at)
      }
      case 'await':
        return this.awaited(this.evaluate(term.of, file, env))
      case 'entered':
        return this.entered(this.evaluate(term.of, file, env))
      case 'either':
        return this.either(this.told(term.of, file, env).map((x) => this.evaluate(x, file, env)))
      case 'takes':
        return this.takes(this.evaluate(term.of, file, env), term.at)
      case 'object':
        return { v: 'object', term, file, env }
      case 'function':
        return { v: 'function', term, file, env }
      case 'list':
        return { v: 'list', of: this.evaluate(term.of, file, env) }
      case 'map':
        return { v: 'map', of: this.evaluate(term.of, file, env), key: this.evaluate(term.key, file, env), isOpen: term.isOpen }
      case 'tuple':
        return { v: 'tuple', of: term.of.map((x) => this.evaluate(x, file, env)) }
      case 'param':
        return env?.get(term.name) ?? this.evaluate(term.bound, file, env)
      case 'first': {
        let first: Value
        for (const x of term.of) {
          const value = this.evaluate(x, file, env)
          // An empty list says that it is one, and not of what.
          if (value && !(value.v === 'outside' && value.isPlain) && !((value.v === 'list' || value.v === 'map') && !value.of)) return value
          if (!first || (first.v === 'outside' && value)) first = value
        }
        return first
      }
      case 'outside':
        return PLAIN
    }
  }

  /** What a definition is when its name is read. */
  valueOf(d: Known, env?: Env): Value {
    const { raw } = d
    if (raw.isGetter) return this.evaluate(raw.gives, d.file, env)
    if (raw.kind !== 'variable' && raw.kind !== 'field' && raw.kind !== 'module') return { v: 'def', d, env }
    if (raw.value === undefined) return undefined
    return this.evaluate(raw.value, d.file, env)
  }

  private oneOf(term: Extract<Term, { is: 'one' }>, file: LinkedFile, env?: Env): Value {
    const { of } = term
    const types = (term.types ?? []).map((x) => this.evaluate(x, file, env))
    const args = (term.args ?? []).map((x) => this.evaluate(x, file, env))
    if (of.is === 'free' && this.rules.typeNamed) {
      const value = this.rules.typeNamed(of.name, types, args)
      if (value) return value
    }
    const found = this.find(of, file, env)
    return this.one(found.defs.length > 0 ? this.either(found.defs.map((d) => (d.raw.kind === 'variable' || d.raw.kind === 'field' ? found.value : { v: 'def', d }))) : found.value, types, args)
  }

  one(value: Value, types: Value[] = [], args: Value[] = []): Value {
    if (value?.v === 'either') return this.either(value.of.map((x) => this.one(x, types, args)))
    // `isinstance(x, BOTH)`, where BOTH is a name for `(A, B)`.
    if (this.rules.callMakes && (value?.v === 'tuple' || value?.v === 'list')) return value.v === 'list' ? this.one(value.of) : this.either(value.of.map((x) => this.one(x)))
    if (value?.v === 'outside') return this.isOfRepo([value, ...types, ...args]) ? GIVEN : OUTSIDE
    if (value?.v !== 'def') return value?.v === 'one' || value?.v === 'module' ? undefined : value
    const { d } = value
    let env = value.env
    const params = d.raw.params ?? []
    if (params.length > 0 && types.some(Boolean)) env = new Map([...(env ?? []), ...params.flatMap((name, i): Array<[string, Value]> => (types[i] ? [[name, types[i]]] : []))])
    else if (params.length > 0 && args.some(Boolean)) {
      const constructor = this.rules.constructors.flatMap((name) => this.look({ v: 'one', d }, name).defs)[0]
      if (constructor) env = this.infer(constructor, args, env)
    }
    if (d.raw.kind !== 'type') return ['class', 'interface', 'enum'].includes(d.raw.kind) ? { v: 'one', d, env, isSelf: value.isSelf } : undefined
    if (this.membersOf(d).size > 0) return { v: 'one', d, env }
    return this.evaluate(d.raw.value, d.file, env)
  }

  /** Without the functions that were asked about something and say nothing of its type. */
  private told(terms: ReadonlyArray<Term | undefined>, file: LinkedFile, env?: Env): ReadonlyArray<Term | undefined> {
    return terms.some((x) => x?.is === 'guards') ? terms.filter((x) => x?.is !== 'guards' || this.guardOf(x.of, file, env) !== undefined) : terms
  }
  private guardOf(of: Term, file: LinkedFile, env?: Env): Known | undefined {
    const on = this.evaluate(of, file, env)
    return on?.v === 'def' && on.d.raw.guards ? on.d : undefined
  }

  either(list: Value[]): Value {
    const flat = list.flatMap((x) => (x?.v === 'either' ? x.of : [x]))
    const rest: Value[] = []
    for (const x of flat) {
      if (x?.v === 'outside' && x.isPlain) continue
      const same = rest.findIndex((y) => this.isSame(x, y))
      if (same < 0) rest.push(x)
      // One type with two fillings: nothing is known of the filling.
      else if (x?.v === 'one' && x.env !== (rest[same] as typeof x).env) rest[same] = { v: 'one', d: x.d }
    }
    return rest.length === 0 ? PLAIN : rest.length === 1 ? rest[0] : { v: 'either', of: rest }
  }

  /** Whether something of the repo is among them, or could be. */
  private isOfRepo(list: Value[]): boolean {
    return list.some((x) => {
      if (!x) return true
      if (x.v === 'outside') return x.isGiven === true
      if (x.v === 'list' || x.v === 'promise' || x.v === 'map') return x.of !== undefined && this.isOfRepo([x.of])
      if (x.v === 'tuple' || x.v === 'either') return this.isOfRepo(x.of)
      return x.v !== 'library'
    })
  }

  private isSame(a: Value, b: Value): boolean {
    if (a === b) return true
    if (!a || !b || a.v !== b.v) return false
    // A method of the one and of the other are not the same, as it can give back what it was asked of.
    if (a.v === 'def' && b.v === 'def') return a.d === b.d && (a.on === b.on || (a.on !== undefined && b.on !== undefined && this.isSame(a.on, b.on)))
    if (a.v === 'one' && b.v === 'one') return a.d === b.d
    return a.v === 'outside'
  }

  // ---- Which definitions a name means ----

  find(term: Term, file: LinkedFile, env?: Env): Found {
    switch (term.is) {
      case 'def': {
        const d = file.definitions[term.at]!
        return { defs: [d], value: this.valueOf(d, env), state: 'known' }
      }
      case 'free': {
        const { frees } = this.notesOf(file)
        const known = frees.get(term.name)
        if (known) return known
        const found = this.rules.free(file, term.name)
        // In the middle of a circle something can be left open.
        if (this.depth === 0 || found.state !== 'unknown') frees.set(term.name, found)
        return found
      }
      case 'star':
        return this.rules.starred?.(this, file, term.at, term.name) ?? NOTHING
      case 'import': {
        const from = file.facts.imports[term.at]!
        const files = this.rules.filesOf(file, from)
        if (files === 'outside') {
          const value = from.name !== undefined && from.name !== '*' ? this.rules.outsideMember?.(from.from, from.name) : undefined
          return value ? { ...NONE, value } : from.name === '*' ? { ...NONE, value: { v: 'library', name: from.from } } : NONE
        }
        if (files === 'plain') return { ...NONE, value: PLAIN }
        if (!files || files.length === 0) return UNKNOWN
        if (from.name === undefined || from.name === '*') return { defs: [], value: { v: 'module', files }, state: 'none' }
        // Two files can give on the same name to each other.
        const { following } = this.notesOf(file)
        if (following.has(term)) return UNKNOWN
        following.add(term)
        try {
          return this.rules.exported(this, files, from.name, term.space ?? 'value')
        } finally {
          following.delete(term)
        }
      }
      case 'member':
        return this.look(this.evaluate(term.of, file, env), term.name)
      case 'super': {
        const own = file.definitions[term.at]!
        const base = this.evaluate(own.raw.bases?.[0], file, env)
        return base?.v === 'one' ? { defs: [base.d], value: base, state: 'known' } : base ? NONE : UNKNOWN
      }
      case 'either': {
        if (term.of.length < 2) return NONE
        const found = this.told(term.of, file, env).map((x) => (x && FOLLOWED.has(x.is) ? this.find(x, file, env) : x ? NONE : UNKNOWN)).filter((f) => f !== NOTHING)
        const defs = [...new Set(found.flatMap((f) => f.defs))]
        if (defs.length === 0) return found.every((f) => f.state === 'none') ? { ...NONE, value: this.evaluate(term, file, env) } : UNKNOWN
        return { defs, value: this.evaluate(term, file, env), state: defs.length === 1 && found.every((f) => f.state === 'known') ? 'known' : 'partly' }
      }
      case 'local': {
        const again = file.facts.again?.[term.at]
        const value: Term | undefined = again ? { is: 'either', of: [undefined, ...again] } : file.facts.locals[term.at]
        // Another name for something that has one. What it can get besides makes it unsure; when nothing of it has a name, it says nothing.
        const { following } = this.notesOf(file)
        if (!value || !FOLLOWED.has(value.is) || following.has(term)) return NONE
        following.add(term)
        try {
          const found = this.find(value, file, env)
          // `run = client.handler`, where that is a property: it holds what the property gives.
          if (found.defs.length > 0 && found.defs.every((d) => d.raw.isGetter)) return found.value?.v === 'def' ? { ...found, defs: [found.value.d] } : { ...NONE, value: found.value }
          if (value.is !== 'either') return found
          return found.defs.length > 0 ? { ...found, value: this.evaluate(term, file, env) } : NONE
        } finally {
          following.delete(term)
        }
      }
      default:
        return this.evaluate(term, file, env) ? NONE : UNKNOWN
    }
  }

  private readonly looking = new Set<Known>()

  /** What stands behind `on.name`. */
  look(on: Value, name: string): Found {
    if (!on) return UNKNOWN
    switch (on.v) {
      case 'outside':
        return on.isPlain || on.isGiven ? { defs: [], value: on, state: 'none' } : NONE
      case 'module':
        return this.rules.exported(this, on.files, name, 'value')
      case 'one':
      case 'def':
        return this.takenFrom(this.lookIn(on, name), on)
      case 'above': {
        const above = this.lookAbove(on, name)
        if (above === NONE) return this.lacks(on.d, name)
        const found = this.takenFrom(above, on)
        return found.state === 'known' && this.rules.isShared?.(on.d) ? { ...found, state: 'partly' } : found
      }
      case 'object':
        return this.lookInObject(on, name)
      case 'either': {
        const found = on.of.map((x) => this.look(x, name))
        const defs = [...new Set(found.flatMap((f) => f.defs))]
        const isSure = found.every((f) => f.state === 'known' || f.state === 'none' || f.state === 'lacks')
        if (defs.length === 0) return !isSure ? UNKNOWN : found.some((f) => f.state === 'lacks') ? LACKS : { ...NONE, value: this.either(found.map((f) => f.value)) }
        return { defs, value: this.either(found.filter((f) => f.defs.length > 0 || f.state === 'unknown').map((f) => f.value)), state: isSure ? 'known' : 'partly' }
      }
      default: {
        if (on.v === 'map' && on.isOpen) return { defs: [], value: on.of, state: 'none' }
        const value = this.rules.native?.(this, on, name)
        return { defs: [], value: value ?? OUTSIDE, state: 'none' }
      }
    }
  }

  /** Of what has the name, the last one counts: a member, or something that is spread after it. */
  private lookInObject({ term, file, env }: Extract<Val, { v: 'object' }>, name: string): Found {
    const { members, rest = [], spread } = term
    const at = members.findLastIndex(([key]) => key === name)
    // `o = { ...o, b: 2 }`: what it was before has it from somewhere else.
    const asked = this.asked.get(term) ?? new Set()
    if (asked.has(name)) return NONE
    this.asked.set(term, asked.add(name))
    try {
      return this.memberOf(term, at, rest, spread, file, env, name)
    } finally {
      asked.delete(name)
      if (asked.size === 0) this.asked.delete(term)
    }
  }
  /** Names that are being looked for in an object. */
  private readonly asked = new Map<Term, Set<string>>()

  private memberOf({ members }: Extract<Term, { is: 'object' }>, at: number, rest: readonly Term[], spread: Extract<Term, { is: 'object' }>['spread'], file: LinkedFile, env: Env | undefined, name: string): Found {
    const could: Found[] = []
    let isOpen = false
    let has: Found | undefined
    for (let i = rest.length - 1; i >= 0 && !has && (at < 0 || (spread?.[i]?.at ?? 0) > at); i--) {
      const value = this.evaluate(rest[i], file, env)
      const found = this.look(value, name)
      if (found.defs.length > 0 || (found.state === 'none' && found.value !== OUTSIDE)) {
        // `A & B` has the members of both, and one that both have is of both.
        if (!spread || spread[i]?.isMaybe) could.unshift(found)
        else has = found
      } else if (found.state === 'unknown' || (at >= 0 && value?.v === 'outside' && !value.isPlain)) isOpen = true
    }
    if (!has && at >= 0) {
      const [, value] = members[at]!
      if (!value) return UNKNOWN
      has = FOLLOWED.has(value.is) && value.is !== 'local' ? this.find(value, file, env) : { defs: [], value: this.evaluate(value, file, env), state: 'none' }
    }
    if (!has && could.length === 1 && !spread) has = could.pop()
    if (could.length === 0) return !has ? (isOpen ? UNKNOWN : NONE) : isOpen && spread && has.defs.length > 0 ? { ...has, state: 'partly' } : has
    const all = [...(has ? [has] : []), ...could]
    const defs = [...new Set(all.flatMap((f) => f.defs))]
    return { defs, value: this.either(all.map((f) => f.value)), state: defs.length === 0 ? 'none' : defs.length === 1 && !spread ? 'known' : 'partly' }
  }

  /** What stands in the definition itself under this name, without what is above it. */
  private inside(on: Extract<Val, { v: 'one' | 'def' }>, name: string): Found | undefined {
    const { d, env } = on
    const { raw } = d
    if (!HOLDS_MEMBERS.has(raw.kind)) return undefined
    const all = [d, ...(raw.spaces ?? []).map((at) => d.file.definitions[at]!)].flatMap((x) => this.membersOf(x).get(name) ?? [])
    // Of an instance and of the class itself: what is asked for first, if there are two.
    const wanted = all.filter((m) => Boolean(m.raw.isStatic) === (on.v === 'def' && raw.kind === 'class'))
    const defs = raw.kind === 'class' || raw.kind === 'interface' ? (wanted.length > 0 ? wanted : all) : all
    if (defs.length === 0) return undefined
    const value = this.either(defs.map((m) => (raw.kind === 'enum' && m.raw.kind === 'field' ? { v: 'one', d } : this.valueOf(m, env))))
    return { defs, value: this.read(value), state: 'known' }
  }

  /** What was found in a class, for the one that was asked: `self` in there is that one, and so is what a method gives back that gives back `self`. */
  private takenFrom(found: Found, on: Extract<Val, { v: 'one' | 'def' | 'above' }>): Found {
    const { value } = found
    if (!value || found.defs.length === 0) return found
    if (value.v === 'def' && (value.d.raw.kind === 'method' || value.d.raw.kind === 'function')) return { ...found, value: { ...value, on } }
    const own = found.defs[0]!.raw.isGetter ? this.asOf(value, on) : value
    return own === value ? found : { ...found, value: own }
  }

  private asOf(value: Value, on: Val | undefined): Value {
    if (!value || !on || (on.v !== 'one' && on.v !== 'def' && on.v !== 'above')) return value
    switch (value.v) {
      case 'one':
      case 'def':
        return value.isSelf ? { v: value.v, d: on.d, env: on.env, isSelf: on.v === 'above' || on.isSelf } : value
      case 'either': {
        const of = value.of.map((x) => this.asOf(x, on))
        return of.some((x, i) => x !== value.of[i]) ? this.either(of) : value
      }
      case 'list':
      case 'promise': {
        const of = this.asOf(value.of, on)
        return of === value.of ? value : { ...value, of }
      }
      case 'tuple': {
        const of = value.of.map((x) => this.asOf(x, on))
        return of.some((x, i) => x !== value.of[i]) ? { ...value, of } : value
      }
      default:
        return value
    }
  }

  private lookIn(on: Extract<Val, { v: 'one' | 'def' }>, name: string): Found {
    const { d, env } = on
    if (this.looking.has(d)) return NONE
    const { raw } = d
    const own = this.inside(on, name)
    if (own) {
      if (this.rules.hasOverloads) {
        const above = this.lookAbove(on, name).defs.filter((d) => d.raw.shape !== undefined && !own.defs.some((o) => o.raw.shape === d.raw.shape))
        if (above.length > 0) return { ...own, defs: [...own.defs, ...above] }
      }
      if (own.defs.every((m) => m.raw.isLoose)) {
        const above = this.lookAbove(on, name)
        // Its own line sets it, and the one above says what it is: both are meant.
        if (above.defs.length > 0 && !above.defs.some((m) => m.raw.isLoose)) return { defs: [...own.defs, ...above.defs], value: above.value, state: 'partly' }
      }
      return own
    }
    if (raw.kind === 'type' && raw.value) {
      this.looking.add(d)
      const found = this.look(this.evaluate(raw.value, d.file, env), name)
      this.looking.delete(d)
      if (found.defs.length > 0 || found.state === 'unknown' || found.value !== OUTSIDE || !raw.bases) return found
    }
    const above = this.lookAbove(on, name)
    if (above !== NONE) return above
    if (on.v === 'def' && (raw.kind === 'function' || raw.kind === 'method')) return this.functionMember(on, name)
    return this.lacks(d, name)
  }

  /** Neither the class nor one above it has it. Where types are written and one above is from outside, it is of that one. */
  private lacks(d: Known, name: string): Found {
    if (this.rules.isByDepth || this.rules.hasEach?.(name)) return NONE
    const isOver = (type: Known, depth = 0): boolean =>
      (type.raw.bases ?? []).some((base) => {
        const value = this.evaluate(base, type.file)
        return value?.v === 'outside' || (value?.v === 'one' && depth < 20 && isOver(value.d, depth + 1))
      })
    return d.file.facts.language === 'typescript' && isOver(d) ? NONE : LACKS
  }

  /** Python: a field that has a `__get__` is read through it. */
  private read(value: Value): Value {
    const name = this.rules.special?.get
    if (!name || value?.v !== 'one') return value
    const found = this.look(value, name)
    return found.defs.length > 0 ? this.call(found.value, []) : value
  }

  /** The classes that one is built on in the order in which Python asks them: each before those above it, however often it is reached. */
  private lineOf(d: Known, env: Env | undefined, depth = 0): Value[] {
    const known = env ? undefined : this.lines.get(d)
    if (known) return known
    // `_Base = X if new else Y`: both, and nobody knows which.
    const bases = depth > 20 ? [] : (d.raw.bases ?? []).map((base) => this.evaluate(base, d.file, env)).flatMap((b) => (b?.v === 'either' ? [undefined, ...b.of] : [b]))
    const lists = [...bases.map((b) => (b?.v === 'one' ? [b, ...this.lineOf(b.d, b.env, depth + 1)] : [b])), bases]
    const isSameClass = (a: Value, b: Value): boolean => a === b || (a?.v === 'one' && b?.v === 'one' && a.d === b.d)
    const line: Value[] = []
    while (lists.some((l) => l.length > 0)) {
      const heads = lists.flatMap((l) => (l.length > 0 ? [l[0]] : []))
      // One that nobody else still has further up. Without such a one Python would refuse the class, and any order will do.
      const next = heads.find((h) => !lists.some((l) => l.slice(1).some((x) => isSameClass(x, h)))) ?? heads[0]
      line.push(next)
      for (const l of lists) if (l.length > 0 && isSameClass(l[0], next)) l.shift()
    }
    if (!env) this.lines.set(d, line)
    return line
  }
  private readonly lines = new Map<Known, Value[]>()

  private lookAlong({ v, d, env }: Extract<Val, { v: 'one' | 'def' | 'above' }>, name: string): Found {
    let isUnknown = false
    let loose: Found | undefined
    for (const base of this.lineOf(d, env)) {
      if (!base) isUnknown = true
      if (base?.v !== 'one') continue
      const found = this.inside(v === 'def' ? { v: 'def', d: base.d, env: base.env } : base, name)
      if (!found) continue
      const said: Found = isUnknown ? { ...found, state: 'partly' } : found
      if (!found.defs.every((m) => m.raw.isLoose)) return loose ? { defs: [...loose.defs, ...said.defs], value: said.value, state: 'partly' } : said
      loose ??= said
    }
    return loose ?? (isUnknown ? UNKNOWN : NONE)
  }

  /** Go: level by level. Two that have it on one level cannot be told apart; one from outside, less deep than the one that was found, could have it. */
  private lookByDepth({ d, env }: Extract<Val, { v: 'one' | 'def' | 'above' }>, name: string): Found {
    const seen = new Set([d])
    let [isOpen, isUnknown] = [false, false]
    for (let level = [{ d, env }]; level.length > 0; ) {
      const next: typeof level = []
      const found: Found[] = []
      let isAway = false
      for (const type of level) {
        for (const base of type.d.raw.bases ?? []) {
          const value = this.evaluate(base, type.d.file, type.env)
          if (!value) isUnknown = true
          if (value?.v !== 'one') {
            isAway = true
            continue
          }
          if (seen.has(value.d)) continue
          seen.add(value.d)
          const own = this.inside(value, name) ?? (value.d.raw.kind === 'type' ? this.lookIn(value, name) : undefined)
          if (own && own.defs.length > 0) found.push(own)
          else next.push({ d: value.d, env: value.env })
        }
      }
      if (found.length === 1) return isOpen ? { ...found[0]!, state: 'partly' } : found[0]!
      if (found.length > 1) return { defs: found.flatMap((f) => f.defs), value: this.either(found.map((f) => f.value)), state: 'partly' }
      isOpen ||= isAway
      level = next
    }
    return isUnknown ? UNKNOWN : NONE
  }

  /** In the classes and interfaces that it is built on, those of the first one first. */
  private lookAbove(on: Extract<Val, { v: 'one' | 'def' | 'above' }>, name: string): Found {
    const { v, d, env } = on
    if (this.rules.isInLine) return this.lookAlong(on, name)
    if (this.rules.isByDepth) return this.lookByDepth(on, name)
    if (this.looking.has(d)) return NONE
    this.looking.add(d)
    let isUnknown = false
    try {
      for (const base of d.raw.bases ?? []) {
        const value = this.evaluate(base, d.file, env)
        const found = this.look(v === 'def' && value?.v === 'one' ? { v: 'def', d: value.d, env: value.env } : value, name)
        if (found.defs.length > 0) return isUnknown ? { ...found, state: 'partly' } : found
        if (found.state === 'unknown') isUnknown = true
      }
    } finally {
      this.looking.delete(d)
    }
    return isUnknown ? UNKNOWN : NONE
  }

  /** `f.bind(x)` is the function again, `f.call(x)` gives what it gives. */
  private functionMember(on: Val, name: string): Found {
    if (name === 'bind') return { defs: [], value: { v: 'native', gives: on }, state: 'none' }
    if (name === 'call' || name === 'apply') return { defs: [], value: { v: 'native', gives: this.call(on, []) }, state: 'none' }
    return LACKS
  }

  // ---- What comes out of it ----

  call(given: Value, args: Value[], types?: Value[]): Value {
    const on = this.made(given)
    if (!on) return undefined
    switch (on.v) {
      case 'def': {
        const { raw, file } = on.d
        if (raw.kind === 'class' || raw.kind === 'type' || raw.kind === 'enum' || raw.kind === 'interface') return this.rules.callMakes ? this.madeOf(on, types, args) : undefined
        return this.asOf(this.giveBack(raw, file, args, on.env, types), on.on)
      }
      case 'function':
        return this.evaluate(on.term.gives, on.file, this.fit(on.term, on.file, args, on.env, types))
      case 'native':
        return typeof on.gives === 'function' ? on.gives(args) : on.gives
      case 'one': {
        if (on.d.raw.kind === 'interface' && on.d.raw.gives) return this.giveBack(on.d.raw, on.d.file, args, on.env, types)
        const name = this.rules.special?.call
        return name ? this.call(this.look(on, name).value, args) : undefined
      }
      case 'either':
        return this.either(on.of.map((x) => this.call(x, args, types)))
      case 'outside':
        // A library knows nothing of this repo but what it is handed.
        return on.isPlain ? PLAIN : this.isOfRepo([on, ...args, ...(types ?? [])]) ? undefined : OUTSIDE
      default:
        return undefined
    }
  }

  /** What a class gives when it is called: one of it, unless its `__new__` or a mark on it can give something else. */
  private madeOf(on: Extract<Val, { v: 'def' }>, types: Value[] | undefined, args: Value[]): Value {
    const one = this.one(on, types, args)
    if (!this.rules.isMadeBySelf || on.d.raw.kind !== 'class') return one
    const maker = this.look(on, '__new__')
    const made = maker.defs.length > 0 ? this.asOf(this.call(maker.value, args), on) : one
    const others = (on.d.raw.marks ?? []).flatMap((mark) => {
      if (this.rules.isMadeBySelf!(mark, on.d.file)) return []
      const given = this.call(this.evaluate(mark, on.d.file), [{ v: 'def', d: on.d }])
      return given?.v === 'def' && given.d === on.d ? [] : [this.one(given)]
    })
    return others.length === 0 && this.isSame(made, one) ? one : this.either([made, ...(others.length > 0 ? [one, ...others] : [])])
  }

  /** Of overloads, those that take as many. */
  private giveBack(raw: RawDefinition, file: LinkedFile, args: Value[], env?: Env, types?: Value[]): Value {
    // `def noted(cls): …; return cls`
    if (raw.passes !== undefined && args[raw.passes]) return args[raw.passes]
    const all = signaturesOf(raw)
    const fitting = all.length === 1 || args.length === 0 ? all : all.filter((s) => s.hasRest || (s.takes?.length ?? 0) >= args.length)
    return this.either(fitting.map((s) => (s.gives ? this.evaluate(s.gives, file, this.fit(s, file, args, env, types)) : undefined)))
  }

  private infer(d: Known, args: Value[], env: Env | undefined, types?: Value[]): Env | undefined {
    return this.fit(d.raw, d.file, args, env, types)
  }

  /** What the type parameters are in this call: written there, or by what is handed over. */
  private fit({ params, takes = [], hasRest }: Signature, file: LinkedFile, args: Value[], env?: Env, types?: Value[]): Env | undefined {
    if (!params || params.length === 0) return env
    const known = new Map(env)
    for (const name of params) known.delete(name)
    for (const [i, name] of params.entries()) if (types?.[i]) known.set(name, types[i])
    const last = hasRest ? takes.length - 1 : Infinity
    for (const [i, arg] of args.entries()) {
      const rest = i >= last ? takes[last] : undefined
      this.match(i < last ? takes[i] : rest?.is === 'list' ? rest.of : rest?.is === 'tuple' ? rest.of[i - last] : undefined, arg, file, known, 0)
    }
    return known
  }

  private match(term: Term | undefined, value: Value, file: LinkedFile, known: Map<string, Value>, depth: number): void {
    if (!term || !value || depth > 4) return
    if (term.is === 'param') {
      if (!known.has(term.name)) known.set(term.name, value)
    } else if (term.is === 'class') this.match(term.of, value.v === 'def' ? this.one(value) : undefined, file, known, depth + 1)
    else if (term.is === 'list' && (value.v === 'list' || value.v === 'tuple')) this.match(term.of, this.item(value), file, known, depth + 1)
    else if (term.is === 'map' && value.v === 'map') this.match(term.of, value.of, file, known, depth + 1)
    else if (term.is === 'either') for (const x of term.of) this.match(x, value, file, known, depth + 1)
    else if (term.is === 'function') this.match(term.gives, this.call(value, []), file, known, depth + 1)
    else if (term.is === 'object' && value.v === 'object') for (const [name, x] of term.members) this.match(x, this.look(value, name).value, file, known, depth + 1)
    else if (term.is === 'one') {
      if (value.v === 'promise') this.match(term.types?.[0], value.of, file, known, depth + 1)
      else if (value.v === 'one' && term.types) for (const [i, name] of (value.d.raw.params ?? []).entries()) this.match(term.types[i], value.env?.get(name), file, known, depth + 1)
      else if (value.v === 'def' && term.types) this.match(term.types[0], { v: 'one', d: value.d }, file, known, depth + 1)
    }
  }

  takes(given: Value, at: number): Value {
    const on = this.made(given)
    if (!on) return undefined
    if (on.v === 'native') return on.takes?.[at]
    if (on.v === 'function') return this.taken(on.term, on.file, at, on.env)
    if (on.v === 'either') return this.known(on.of.map((x) => this.takes(x, at)))
    // An interface can be called when it says so.
    if (on.v !== 'def' && !(on.v === 'one' && on.d.raw.kind === 'interface')) return undefined
    if (on.d.raw.kind === 'class') {
      const made = this.rules.constructors.flatMap((name) => this.look({ v: 'one', d: on.d, env: on.env }, name).defs)[0]
      return made && this.takesAny(made, at, on.env)
    }
    return this.takesAny(on.d, at, on.env)
  }

  private takesAny({ raw, file }: Known, at: number, env?: Env): Value {
    const all = signaturesOf(raw)
    return all.length === 1 ? this.taken(raw, file, at, env) : this.known(all.filter((s) => s.hasRest || at < (s.takes?.length ?? 0)).map((s) => this.taken(s, file, at, env)))
  }

  /** Of the ways to call something, those of which nobody can say what they take do not count beside one that says it. */
  private known(list: Value[]): Value {
    return this.either(list.some(Boolean) ? list.filter(Boolean) : list)
  }

  private taken({ takes = [], hasRest }: Signature, file: LinkedFile, at: number, env?: Env): Value {
    const last = takes.length - 1
    return hasRest && at >= last ? this.item(this.evaluate(takes[last], file, env), at - last) : this.evaluate(takes[at], file, env)
  }

  /** `type Handlers map[string]Handler`: one of it can be used as what it is made of. */
  private made(on: Value): Value {
    return on?.v === 'one' && on.d.raw.kind === 'type' && on.d.raw.value ? this.evaluate(on.d.raw.value, on.d.file, on.env) : on
  }

  item(given: Value, at?: number): Value {
    const on = this.made(given)
    if (!on) return undefined
    if (on.v === 'tuple') return at !== undefined && at < on.of.length ? on.of[at] : this.either(on.of)
    if (on.v === 'list' || on.v === 'map') return on.of
    // Python: `Box[int]()`.
    if (on.v === 'def' && on.d.raw.kind === 'class') return on
    if (on.v === 'one' && this.rules.special?.item) return this.call(this.look(on, this.rules.special.item).value, [])
    if (on.v === 'either') return this.either(on.of.map((x) => this.item(x, at)))
    return on.v === 'outside' && on.isPlain ? PLAIN : undefined
  }

  each(given: Value): Value {
    const on = this.made(given)
    if (!on) return undefined
    const own = this.rules.eachOf?.(on)
    if (own) return own
    if (on.v === 'map') return { v: 'tuple', of: [on.key, on.of] }
    if (on.v === 'either') return this.either(on.of.map((x) => this.each(x)))
    if (on.v === 'one' && this.rules.special?.each) return this.each(this.call(this.look(on, this.rules.special.each).value, []))
    return this.item(on)
  }

  awaited(given: Value): Value {
    const on = this.made(given)
    if (on?.v === 'promise') return this.awaited(on.of)
    if (on?.v === 'either') return this.either(on.of.map((x) => this.awaited(x)))
    return on
  }

  private entered(on: Value): Value {
    const name = this.rules.special?.enter
    if (!on || !name) return on
    if (on.v === 'either') return this.either(on.of.map((x) => this.entered(x)))
    // What is said to give one after the other gives the one.
    if (on.v === 'list') return on.of
    if (on.v !== 'one') return on
    const found = this.look(on, name)
    return found.defs.length > 0 ? this.awaited(this.call(found.value, [])) : undefined
  }
}

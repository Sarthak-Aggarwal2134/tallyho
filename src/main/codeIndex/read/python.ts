// Python: what a file defines, refers to and takes in. Names are followed in the order in which the lines run, as `x` can be one thing above a
// line and another below it.
import type { FileFacts, RawDefinition, Term } from '../facts'
import { type FlatTree, type NodeAt, ROOT } from './flatTree'
import { Collector, heldBy, keyOf, kindsOf } from './scope'

type Maybe = Term | undefined

const OUTSIDE: Term = { is: 'outside' }
const PLAIN_TYPES: ReadonlySet<string> = new Set('int str float bool bytes None complex bytearray memoryview Literal LiteralString TypeGuard TypeIs NoReturn Never Hashable Sized Text AnyStr'.split(' '))
const LISTS: ReadonlySet<string> = new Set('list List set Set frozenset FrozenSet Sequence MutableSequence MutableSet Iterable Iterator Collection deque Deque AbstractSet Generator AsyncIterable AsyncIterator AsyncGenerator ValuesView KeysView Reversible'.split(' '))
const MAPS: ReadonlySet<string> = new Set('dict Dict Mapping MutableMapping DefaultDict defaultdict OrderedDict'.split(' '))
/** What stands in the brackets of one of these is the type. */
const SAME: ReadonlySet<string> = new Set('Optional Annotated Final ClassVar Required NotRequired ReadOnly InitVar'.split(' '))
const AWAITED: ReadonlySet<string> = new Set('Awaitable Coroutine Future Task'.split(' '))
const MANAGERS: ReadonlySet<string> = new Set('ContextManager AbstractContextManager AsyncContextManager AbstractAsyncContextManager'.split(' '))
/** Where the names of types come from that Python itself has. */
const TYPING = /^(?:typing|typing_extensions|collections(?:\.abc)?|contextlib|asyncio(?:\.\w+)?|types|dataclasses)$/
const ENUM = /^(?:Str|Int)?(?:Enum|Flag)$/

interface Scope {
  kind: 'module' | 'class' | 'function' | 'block'
  parent?: Scope
  by?: number
  /** Also paths, as `self.client`, once something was put there or found out about it. */
  names: Map<string, Term>
  /** Said to belong to the module. */
  globals?: Set<string>
  /** Said to belong to a function around it, with that one's names. */
  outer?: Map<string, Scope>
  /** All that a name was ever given in it, one after the other. */
  ever?: Map<string, Term[]>
  /** Of a function or a lambda in it: what was known where it stands. It holds for names that are given only once. */
  seen?: ReadonlyMap<string, Term>
  /** Paths that something was put into or found out about. */
  paths?: Set<string>
  declared?: Map<string, Term>
  /** Functions wait until all around them was read: they run later. */
  later: Array<() => void>
}

/** How a block ends: it goes on, it leaves the function (or what is tried), or it jumps in its loop. */
type Way = 'on' | 'left' | 'jump'
const ENDS: Readonly<Record<string, Way>> = { return_statement: 'left', raise_statement: 'left', continue_statement: 'jump', break_statement: 'jump' }

/** What names are given in a part of the code. `left`: in branches that leave the function, which matters only where that can be caught. */
type Given = Map<string, Term[]>
interface Watch {
  home: Scope
  live: Given
  left: Given
}
const addAll = (to: Given, from: Given): Given => {
  for (const [name, terms] of from) to.set(name, [...(to.get(name) ?? []), ...terms])
  return to
}

/** So many entries of a list or a dict are looked at. */
const MAX_ENTRIES = 2_000
/** These put something into a list or a set, or into a dict. */
const PUTS_IN: ReadonlySet<string> = new Set(['append', 'appendleft', 'add', 'insert', 'setdefault'])
const PUTS_ALL: ReadonlySet<string> = new Set(['extend', 'extendleft', 'update'])

class Reader extends Collector {
  private readonly root: Scope = { kind: 'module', names: new Map(), later: [] }
  private readonly terms = new Map<NodeAt, Maybe>()
  /** The class around the function that is being read, and the name that it has for `self`. */
  private owner: number | undefined
  private self = ''
  private returns: Maybe[] = []
  private yields: Maybe[] | undefined
  private readonly typeVariables = new Map<string, Term | undefined>()
  /** All that was put into a variable or a field, and whether its type was written. */
  private readonly held = new Map<number, { values: Maybe[]; isDeclared: boolean }>()

  read(): FileFacts {
    this.declareAll(ROOT, this.root)
    this.block(ROOT, this.root)
    this.finish(this.root)
    this.fillLists()
    this.finishLocals()
    for (const [name, value] of this.root.names) if (!name.includes('.')) this.facts.exports[name] = { value }
    for (const [at, { values, isDeclared }] of this.held) {
      const own = this.facts.definitions[at]!
      const held = either(values)
      if (held) own.value = held
      if (!isDeclared && own.kind === 'field') own.isLoose = true
    }
    this.collectErrors()
    return this.facts
  }

  private finish(scope: Scope): void {
    for (let run = scope.later.shift(); run; run = scope.later.shift()) run()
  }

  // ---- Names ----

  private find(name: string, scope: Scope): Term | undefined {
    // From the inside of a function or a lambda: it runs later, and nobody knows when.
    let isLate = false
    let seen: ReadonlyMap<string, Term> | undefined
    for (let at: Scope | undefined = scope; at; at = at.parent) {
      // The names of a class are not seen from its methods.
      if (at.kind === 'class' && at !== scope && !(scope.kind === 'block' && scope.parent === at)) continue
      const term = (isLate && at.kind !== 'block' ? this.everOf(at, name, seen) : undefined) ?? at.names.get(name)
      if (term) return term
      if (at.globals?.has(name)) return this.everOf(this.root, name) ?? this.root.names.get(name)
      if (at.kind === 'function' || at.seen) {
        isLate = true
        seen = at.seen
      }
    }
    return undefined
  }

  /** All that a name can be when nobody knows how far the function around has come. */
  private everOf(at: Scope, name: string, seen?: ReadonlyMap<string, Term>): Term | undefined {
    const ever = at.ever?.get(name)
    if (!ever) return undefined
    if (new Set(ever.map(keyOf)).size === 1) return seen?.get(name) ?? ever[0]
    const key = `${ever.length} ${name}`
    const known = (this.joinedOnce.get(at) ?? this.joinedOnce.set(at, new Map()).get(at)!)
    if (!known.has(key)) known.set(key, this.join(ever))
    return known.get(key)
  }
  private readonly joinedOnce = new Map<Scope, Map<string, Term>>()

  /** A name is given something, in whatever way. */
  private note(home: Scope, name: string, term: Term): void {
    home.names.set(name, term)
    home.ever ??= new Map()
    home.ever.set(name, [...(home.ever.get(name) ?? []), term])
    const watch = this.watches.at(-1)
    if (watch?.home === home) watch.live.set(name, [...(watch.live.get(name) ?? []), term])
  }
  private readonly watches: Watch[] = []
  private watched<T>(home: Scope, run: () => T): [T, Watch] {
    const watch: Watch = { home, live: new Map(), left: new Map() }
    this.watches.push(watch)
    const result = run()
    this.watches.pop()
    return [result, watch]
  }
  /** Tells the part around of what was given in this one. */
  private tell(home: Scope, live: Given, left: Given): void {
    const around = this.watches.at(-1)
    if (around?.home !== home) return
    addAll(around.live, live)
    addAll(around.left, left)
  }

  /** One of these: what is known of a name after several ways to get there. */
  private join(list: readonly Term[]): Term {
    const known = [...new Map(list.map((x) => [keyOf(x), x])).values()]
    // `f = None` where nothing else was found says nothing of the other branch.
    const full = known.filter((x) => !this.isEmpty(x))
    const terms = full.length > 0 ? full : known
    if (terms.length === 1) return terms[0]!
    return terms.every((x) => x.is === 'local') ? this.local({ is: 'either', of: terms }) : { is: 'either', of: terms }
  }
  private isEmpty(term: Term): boolean {
    if (term.is === 'local') return this.facts.locals[term.at]?.is === 'outside'
    const held = term.is === 'def' ? this.held.get(term.at) : undefined
    return held !== undefined && held.values.every((x) => x?.is === 'outside')
  }
  /** What a name is where all of this could have happened, or only a part of it. */
  private widen(start: ReadonlyMap<string, Term>, ...given: Given[]): Map<string, Term> {
    const names = new Map(start)
    for (const [name, terms] of given.reduce((all, x) => addAll(all, x), new Map() as Given)) {
      const before = start.get(name)
      names.set(name, this.join(before ? [before, ...terms] : terms))
    }
    return names
  }

  /** The functions and classes of a block, so that one can be used above its line. */
  private declareAll(n: NodeAt, scope: Scope): void {
    const { t } = this
    for (const c of t.named(n)) {
      const inner = t.type(c) === 'decorated_definition' ? t.field(c, 'definition') : c
      if (t.type(inner) === 'function_definition' || t.type(inner) === 'class_definition') this.declare(inner, c, scope)
      else if (['if_statement', 'try_statement', 'elif_clause', 'else_clause', 'except_clause', 'block', 'with_statement', 'finally_clause'].includes(t.type(c))) this.declareAll(c, scope)
    }
  }
  private readonly known = new Map<NodeAt, number>()

  private declare(n: NodeAt, whole: NodeAt, scope: Scope): void {
    const { t, facts } = this
    const name = t.field(n, 'name')
    if (!name || this.known.has(n)) return
    const text = t.text(name)
    const isClass = t.type(n) === 'class_definition'
    const marks = whole === n ? [] : t.named(whole).filter((d) => t.type(d) === 'decorator').map((d) => t.text(d).slice(1).replace(/\(.*$/s, '').trim())
    const before = scope.names.get(text)
    // Overloads, and the setter of a property: one with the first of them.
    if (!isClass && before?.is === 'def' && facts.definitions[before.at]!.kind !== 'class' && (this.overloaded.has(before.at) || marks.some((m) => /\.(?:setter|deleter|getter|register)$/.test(m)))) {
      facts.definitions[before.at]!.end = t.line(t.end(n) - 1)
      if (this.overloaded.has(before.at) && !marks.some((m) => m.endsWith('overload'))) this.overloaded.delete(before.at)
      this.known.set(n, before.at)
      return
    }
    const last = marks.map((m) => m.split('.').at(-1)!)
    const isEnum = isClass && t.named(t.field(n, 'superclasses')).some((b) => ENUM.test(t.text(b).split('.').at(-1)!))
    const at = this.define(isEnum ? 'enum' : isClass ? 'class' : scope.kind === 'class' ? (text === '__init__' ? 'constructor' : 'method') : 'function', text, whole, name, scope.by, t.start(t.field(n, 'body')) || t.end(n), {
      ...(last.some((m) => m === 'staticmethod' || m === 'classmethod') && { isStatic: true as const }),
      ...(scope.kind === 'class' && last.some((m) => /property$/i.test(m)) && { isGetter: true as const })
    })
    if (last.includes('overload')) this.overloaded.add(at)
    this.known.set(n, at)
    scope.names.set(text, { is: 'def', at })
  }
  private readonly overloaded = new Set<number>()
  private readonly isOverload = new Set<number>()

  /** A value goes to a name, or to a field, or is taken apart. */
  private put(target: NodeAt, value: Maybe, scope: Scope, declared?: Term): void {
    const { t } = this
    switch (t.type(target)) {
      case 'identifier':
        this.bind(t.text(target), value, target, scope, declared)
        break
      case 'attribute': {
        const [object, attribute] = [t.field(target, 'object'), t.field(target, 'attribute')]
        const name = t.text(attribute)
        if (t.type(object) === 'identifier' && t.text(object) === this.self && this.owner !== undefined && scope.kind !== 'module') {
          this.field(this.owner, name, target, attribute, value, declared)
        } else this.visit(object, scope)
        // From here on it is what was put there.
        const path = t.text(target)
        if (/^[\w.]+$/.test(path)) {
          const kept = declared ? first(value, declared) : value
          const term: Maybe = kept && kept.is !== 'outside' ? this.local(kept) : undefined
          const home = homeOf(scope)
          if (term) {
            this.note(home, path, term)
            ;(home.paths ??= new Set()).add(path)
          } else {
            // Nothing is known of it: a loop or a `try` around it has to hear of that.
            if (!kept) this.note(home, path, this.local(undefined))
            home.names.delete(path)
          }
        }
        // `Client.send = fake`
        const of = this.term(object, scope)
        if (of && of.is !== 'self' && value && value.is !== 'outside' && !(t.type(object) === 'identifier' && t.text(object) === this.self)) (this.facts.replaces ??= []).push({ of: { is: 'member', of, name }, by: value })
        break
      }
      case 'pattern_list':
      case 'tuple_pattern':
      case 'list_pattern':
      case 'tuple':
      case 'list':
      case 'expression_list':
        for (const [at, part] of t.named(target).entries()) {
          if (t.type(part) === 'list_splat_pattern') this.put(t.named(part)[0] ?? 0, value && { is: 'list', of: { is: 'item', of: value } }, scope)
          else this.put(part, value && (value.is === 'outside' ? value : { is: 'item', of: value, at }), scope)
        }
        break
      case 'as_pattern_target':
      case 'parenthesized_expression':
        this.put(t.named(target)[0] ?? 0, value, scope)
        break
      case 'subscript':
        this.visit(target, scope)
        this.putIn(t.field(target, 'value'), value, scope)
    }
  }

  /** `c |= other`: an object of the repo can give back something else for it. A list, a text or a number stays one. */
  private changeBy(target: NodeAt, scope: Scope): void {
    const { t } = this
    const name = t.type(target) === 'identifier' ? t.text(target) : ''
    const home = homeOf(scope)
    const before = home.names.get(name)
    const value = before?.is === 'local' ? this.facts.locals[before.at] : undefined
    if (before?.is === 'local' && value && !['outside', 'list', 'map', 'tuple'].includes(value.is)) this.note(home, name, this.local({ is: 'either', of: [before, undefined] }))
  }

  /** `all.append(x)`, `all[key] = x`: by the local or the definition that holds the list, what else is in it. */
  private readonly added = new Map<string, Maybe[]>()
  private putIn(holder: NodeAt, value: Maybe, scope: Scope): void {
    const { t } = this
    const term = this.term(holder, scope)
    const keys = term?.is === 'local' || term?.is === 'def' ? [keyOf(term) as string] : []
    // `self.all` is a field too, that others read.
    if (t.type(holder) === 'attribute' && t.text(t.field(holder, 'object')) === this.self && this.owner !== undefined) keys.push(`field ${this.owner} ${t.text(t.field(holder, 'attribute'))}`)
    for (const key of keys) this.added.set(key, [...(this.added.get(key) ?? []), value])
  }
  private fillLists(): void {
    const { locals } = this.facts
    for (const [key, values] of [...this.added]) for (const other of heldBy(key, locals)) if (other !== key) this.added.set(other, [...(this.added.get(other) ?? []), ...values])
    const fill = (value: Maybe, key: string): Maybe => {
      const more = this.added.get(key)
      if (!more) return value
      if (value?.is === 'list' || value?.is === 'map') return { ...value, of: { is: 'either', of: [value.of, ...kindsOf(more)] } }
      return value?.is === 'tuple' ? value : value?.is === 'either' ? { is: 'either', of: value.of.map((x) => fill(x, key)) } : value
    }
    for (const [at, value] of locals.entries()) locals[at] = fill(value, `local ${at}`)
    for (const [at, held] of this.held) {
      const own = this.facts.definitions[at]!
      held.values = held.values.map((x) => fill(fill(x, `def ${at}`), `field ${own.owner} ${own.name}`))
    }
  }

  private bind(name: string, value: Maybe, node: NodeAt, scope: Scope, declared?: Term): void {
    let home = scope
    while (home.kind === 'block' && home.parent && !home.names.has(name)) home = home.parent
    const outer = home.outer?.get(name)
    // Whoever reads it there can find this in it, as nobody knows when this one runs.
    for (const local of outer?.ever?.get(name) ?? []) this.could(local, value)
    if (home.globals?.has(name)) {
      home = this.root
      const before = home.names.get(name)
      const isFunction = before?.is === 'import' || (before?.is === 'def' && !this.held.has(before.at))
      if (before && isFunction && value && value.is !== 'outside') (this.facts.replaces ??= []).push({ of: before, by: value, ...(before.is === 'import' && { isOwn: true as const }) })
    }
    for (const path of home.names.keys()) if (path.startsWith(`${name}.`)) home.names.delete(path)
    if (home.kind === 'function' || home.kind === 'block') {
      if (declared) (home.declared ??= new Map()).set(name, declared)
      const type = home.declared?.get(name)
      this.hold(home, name, type ? first(value, type) : value)
      return
    }
    const before = home.names.get(name)
    const isVariable = before?.is === 'def' && this.held.has(before.at)
    if (before && !isVariable) {
      // `f = None` where the import of f failed, and `f = cached(f)`: it is still f.
      if (value?.is === 'outside' || mentions(value, before)) return
      // Of a function that runs later nobody knows when.
      if (scope.kind === 'function' || (scope.kind === 'block' && home !== scope && homeOf(scope).kind === 'function')) return
      // From here on it is the other one.
      if (home.kind === 'module' && value && ['def', 'import', 'member'].includes(value.is)) {
        this.note(home, name, value)
        return
      }
    } else if (before?.is === 'def') {
      const all = this.held.get(before.at)!
      if (declared) Object.assign(all, { values: [declared], isDeclared: true })
      else if (!all.isDeclared) all.values.push(value)
      return
    }
    const { t } = this
    const line = t.parent(node)
    const at = this.define(home.kind === 'class' ? 'field' : 'variable', name, line, node, home.by, Math.min(t.end(line), t.start(node) + 160), {})
    this.held.set(at, { values: [declared ?? value], isDeclared: declared !== undefined })
    this.note(home, name, { is: 'def', at })
  }

  private hold(home: Scope, name: string, value: Maybe): void {
    this.note(home, name, this.local(value))
  }

  /** `self.name = value`, in whichever method. */
  private readonly fields = new Map<string, number>()
  private field(owner: number, name: string, n: NodeAt, node: NodeAt, value: Maybe, declared?: Term): void {
    const { facts, t } = this
    const key = `${owner} ${name}`
    let at = this.fields.get(key)
    if (at === undefined) {
      const own = facts.definitions.findIndex((d) => d.owner === owner && d.name === name)
      if (own >= 0 && !this.held.has(own)) {
        // A method that is replaced; a property has a setter.
        if (facts.definitions[own]!.kind === 'method' && !facts.definitions[own]!.isGetter) (facts.replaces ??= []).push({ of: { is: 'def', at: own }, ...(value && { by: value }) })
        return
      }
      at = own >= 0 ? own : this.define('field', name, t.parent(n), node, owner, Math.min(t.end(t.parent(n)), t.start(n) + 160), {})
      this.fields.set(key, at)
    }
    const all = this.held.get(at) ?? { values: [], isDeclared: false }
    this.held.set(at, all)
    if (declared) Object.assign(all, { values: [declared], isDeclared: true })
    else if (!all.isDeclared) all.values.push(value)
  }

  // ---- The way that the lines run ----

  private block(n: NodeAt, scope: Scope): Way {
    const { t } = this
    let way: Way = 'on'
    for (let c = t.first(n); c; c = t.next(c)) {
      if (!t.isNamed(c)) continue
      this.visit(c, scope)
      if (way === 'on') way = ENDS[t.type(c)] ?? this.over.get(c) ?? 'on'
    }
    return way
  }
  /** Statements that nothing runs on from, such as an `if` of which each branch returns. */
  private readonly over = new Map<NodeAt, Way>()
  private end(n: NodeAt, ways: readonly Way[]): void {
    this.over.set(n, ways.every((w) => w === 'left') ? 'left' : 'jump')
  }

  /** Reads each branch from the same start, and goes on with what is known after all of those that go on. */
  private branches(n: NodeAt, scope: Scope, runs: Array<() => Way>): void {
    const home = homeOf(scope)
    const start = home.names
    const ends: Array<Map<string, Term>> = []
    const ways: Way[] = []
    for (const run of runs) {
      home.names = new Map(start)
      const [way, { live, left }] = this.watched(home, run)
      if (way === 'on') ends.push(home.names)
      ways.push(way)
      if (way === 'left') this.tell(home, new Map(), addAll(left, live))
      else this.tell(home, live, left)
    }
    if (ends.length === 0) this.end(n, ways)
    home.names = ends.length === 0 ? start : this.merge(ends)
  }

  private merge(ends: Array<Map<string, Term>>): Map<string, Term> {
    const [one, ...others] = ends
    if (others.length === 0) return one!
    const all = new Map<string, Term>()
    for (const name of new Set(ends.flatMap((names) => [...names.keys()]))) all.set(name, this.join(ends.flatMap((names) => names.get(name) ?? [])))
    // A path that only one branch knows is what it was before.
    for (const name of all.keys()) if (name.includes('.') && !ends.every((names) => names.has(name))) all.delete(name)
    return all
  }

  /** All names that something is put into in here, in whatever way; not in the functions in it. */
  private boundIn(n: NodeAt, into = new Set<string>()): Set<string> {
    const { t } = this
    const targets = (x: NodeAt): void => {
      const type = t.type(x)
      if (type === 'identifier' || type === 'attribute') into.add(t.text(x))
      else if (type !== 'subscript') for (const c of t.named(x)) targets(c)
    }
    for (const c of t.named(n)) {
      const type = t.type(c)
      if (type === 'function_definition' || type === 'class_definition') into.add(t.text(t.field(c, 'name')))
      if (type === 'function_definition' || type === 'class_definition' || type === 'lambda') continue
      if (type === 'assignment' || type === 'augmented_assignment' || type === 'for_statement') targets(t.field(c, 'left'))
      else if (type === 'named_expression') targets(t.field(c, 'name'))
      else if (type === 'as_pattern_target' || type === 'case_pattern' || type === 'import_statement' || type === 'import_from_statement') targets(c)
      this.boundIn(c, into)
    }
    return into
  }

  /** A loop: what is put into a name in it can be there at its start too, the second time, and after it, wherever the loop was left. */
  private loop(n: NodeAt, body: NodeAt, scope: Scope, first: () => void): void {
    const { t, facts } = this
    const home = homeOf(scope)
    const again: Array<[string, Term, Term]> = []
    for (const name of this.boundIn(n)) {
      const before = home.names.get(name)
      if (!before) continue
      const local = this.local(undefined)
      again.push([name, local, before])
      home.names.set(name, local)
    }
    const start = new Map(home.names)
    const [, { live, left }] = this.watched(home, () => {
      first()
      return this.block(body, scope)
    })
    for (const [name, local, before] of again) if (local.is === 'local') facts.locals[local.at] = this.join([before, ...(live.get(name) ?? [])])
    home.names = new Map(start)
    for (const [name, terms] of live) if (!start.has(name)) home.names.set(name, this.join(terms))
    this.tell(home, live, left)
    const rest = t.field(n, 'alternative')
    if (rest) this.visit(rest, scope)
  }

  /** What an `if` says of a name: `isinstance(x, Client)`. */
  private narrow(n: NodeAt, scope: Scope, isTrue: boolean): void {
    const { t } = this
    const type = t.type(n)
    if (type === 'parenthesized_expression') this.narrow(t.named(n)[0] ?? 0, scope, isTrue)
    else if (type === 'not_operator') this.narrow(t.field(n, 'argument'), scope, !isTrue)
    else if (type === 'boolean_operator') {
      if ((t.child(n, 'and') !== 0) === isTrue) for (const side of ['left', 'right']) this.narrow(t.field(n, side), scope, isTrue)
    } else if (type === 'call' && isTrue && t.text(t.field(n, 'function')) === 'isinstance') {
      const [subject, types] = t.named(t.field(n, 'arguments'))
      if (!subject || !types || !/^[\w.]+$/.test(t.text(subject))) return
      const parts = t.type(types) === 'tuple' ? t.named(types) : [types]
      const value = either(parts.map((p) => {
        const of = this.term(p, scope)
        return PLAIN_TYPES.has(t.text(p)) || LISTS.has(t.text(p)) || MAPS.has(t.text(p)) || t.text(p) === 'tuple' ? OUTSIDE : of && { is: 'one', of }
      }))
      const known = this.term(subject, scope)
      // Something that is no class of the repo leaves what was known: it can be both.
      const home = homeOf(scope)
      home.names.set(t.text(subject), this.local(value?.is === 'outside' && known ? { is: 'either', of: [known] } : value))
      if (t.type(subject) === 'attribute') (home.paths ??= new Set()).add(t.text(subject))
    }
  }

  /** After a call a field can hold something else: what was put there last, or whatever else it is given anywhere. */
  private loosen(scope: Scope): void {
    const home = homeOf(scope)
    for (const path of home.paths ?? []) {
      const term = home.names.get(path)
      if (!term || this.loose.has(term)) continue
      const [root, ...parts] = path.split('.')
      let plain: Term = this.find(root!, scope) ?? { is: 'free', name: root! }
      for (const name of parts) plain = { is: 'member', of: plain, name }
      const both = this.local({ is: 'either', of: [term, plain] })
      this.loose.add(both)
      home.names.set(path, both)
    }
  }
  private readonly loose = new Set<Term>()

  // ---- Reading ----

  private all(n: NodeAt, scope: Scope): void {
    for (let c = this.t.first(n); c; c = this.t.next(c)) this.visit(c, scope)
  }

  private visit(n: NodeAt, scope: Scope): void {
    const { t } = this
    if (!n || !t.isNamed(n)) return
    switch (t.type(n)) {
      case 'import_statement':
      case 'import_from_statement':
        this.visitImport(n, scope)
        break
      case 'function_definition':
        this.visitFunction(n, n, scope)
        break
      case 'class_definition':
        this.visitClass(n, n, scope)
        break
      case 'decorated_definition': {
        for (const d of t.named(n)) if (t.type(d) === 'decorator') this.visitCallee(t.named(d)[0] ?? 0, scope)
        const inner = t.field(n, 'definition')
        if (t.type(inner) === 'class_definition') this.visitClass(inner, n, scope)
        else this.visitFunction(inner, n, scope)
        break
      }
      case 'assignment':
        this.visitAssignment(n, scope)
        break
      case 'named_expression':
        this.visit(t.field(n, 'value'), scope)
        this.put(t.field(n, 'name'), this.term(t.field(n, 'value'), scope), scope)
        break
      case 'augmented_assignment':
        if (t.text(t.field(n, 'left')) === '__all__' && scope === this.root) this.given(t.field(n, 'right'))
        this.visit(t.field(n, 'left'), scope)
        this.visit(t.field(n, 'right'), scope)
        // `all += [x]`
        this.putIn(t.field(n, 'left'), each(this.term(t.field(n, 'right'), scope)), scope)
        this.changeBy(t.field(n, 'left'), scope)
        break
      case 'type_alias_statement': {
        const name = t.named(t.field(n, 'left'))[0] ?? 0
        this.visitTypes(t.field(n, 'right'), scope)
        if (t.type(name) === 'identifier') this.bind(t.text(name), { is: 'either', of: [this.typeTerm(t.field(n, 'right'), scope)] }, name, scope)
        break
      }
      case 'if_statement':
        this.visitIf(n, scope)
        break
      case 'conditional_expression': {
        const [yes, condition, no] = t.named(n)
        this.visit(condition ?? 0, scope)
        this.within(scope, () => {
          this.narrow(condition ?? 0, scope, true)
          this.visit(yes ?? 0, scope)
        })
        this.within(scope, () => {
          this.narrow(condition ?? 0, scope, false)
          this.visit(no ?? 0, scope)
        })
        break
      }
      case 'boolean_operator': {
        const [left, right] = [t.field(n, 'left'), t.field(n, 'right')]
        this.visit(left, scope)
        this.within(scope, () => {
          this.narrow(left, scope, t.child(n, 'and') !== 0)
          this.visit(right, scope)
        })
        break
      }
      case 'assert_statement':
        this.all(n, scope)
        this.narrow(t.named(n)[0] ?? 0, scope, true)
        break
      case 'for_statement': {
        const right = t.field(n, 'right')
        this.visit(right, scope)
        const of = this.term(right, scope)
        this.loop(n, t.field(n, 'body'), scope, () => this.put(t.field(n, 'left'), each(of), scope))
        break
      }
      case 'while_statement': {
        const condition = t.field(n, 'condition')
        this.loop(n, t.field(n, 'body'), scope, () => {
          this.visit(condition, scope)
          this.narrow(condition, scope, true)
        })
        break
      }
      case 'with_statement':
        for (const item of t.named(t.child(n, 'with_clause'))) {
          const value = t.field(item, 'value') || (t.named(item)[0] ?? 0)
          const isNamed = t.type(value) === 'as_pattern'
          const inner = isNamed ? (t.named(value)[0] ?? 0) : value
          this.visit(inner, scope)
          const of = this.term(inner, scope)
          if (isNamed) this.put(t.field(value, 'alias'), of && { is: 'entered', of }, scope)
        }
        this.visitWith(n, scope)
        break
      case 'try_statement':
        this.visitTry(n, scope)
        break
      case 'match_statement':
        this.visitMatch(n, scope)
        break
      case 'global_statement':
        for (const c of t.named(n)) (homeOf(scope).globals ??= new Set()).add(t.text(c))
        break
      case 'nonlocal_statement':
        for (const c of t.named(n)) {
          const home = homeOf(scope)
          let at = home.parent
          while (at && !(at.kind === 'function' && at.ever?.has(t.text(c)))) at = at.parent
          if (at) (home.outer ??= new Map()).set(t.text(c), at)
        }
        break
      case 'return_statement': {
        const value = t.named(n)[0]
        if (value) {
          this.visit(value, scope)
          this.returns.push(this.term(value, scope))
        } else this.returns.push(OUTSIDE)
        break
      }
      case 'yield': {
        const value = t.named(n)[0]
        if (value) this.visit(value, scope)
        const of = value ? this.term(value, scope) : OUTSIDE
        this.yields?.push(t.child(n, 'from') ? each(of) : of)
        break
      }
      case 'call':
        // `__all__.extend(…)`
        if (scope === this.root && t.text(t.field(t.field(n, 'function'), 'object')) === '__all__') (this.facts.all ??= { names: [] }).isOpen = true
        this.visitCall(n, scope)
        break
      case 'attribute': {
        this.visit(t.field(n, 'object'), scope)
        const attribute = t.field(n, 'attribute')
        const of = this.term(t.field(n, 'object'), scope)
        if (of) this.refer('uses', { is: 'member', of, name: t.text(attribute) }, t.text(attribute), attribute, scope.by, true)
        break
      }
      case 'identifier': {
        const name = t.text(n)
        this.refer('uses', this.find(name, scope) ?? { is: 'free', name }, name, n, scope.by, true)
        break
      }
      case 'keyword_argument':
        this.visit(t.field(n, 'value'), scope)
        break
      case 'lambda': {
        const home = homeOf(scope)
        const inner: Scope = { kind: 'block', parent: scope, names: new Map(), later: [], seen: new Map(home.names), ...(scope.by !== undefined && { by: scope.by }) }
        for (const p of t.named(t.field(n, 'parameters'))) {
          this.visit(t.field(p, 'value'), scope)
          const name = t.type(p) === 'identifier' ? p : t.field(p, 'name') || (t.named(p)[0] ?? 0)
          if (name) inner.names.set(t.text(name), this.local(undefined))
        }
        // It runs later, as a function does.
        home.later.push(() => this.visit(t.field(n, 'body'), inner))
        break
      }
      case 'list_comprehension':
      case 'set_comprehension':
      case 'dictionary_comprehension':
      case 'generator_expression':
        this.comprehension(n, scope, (body, inner) => {
          for (const c of body) this.visit(c, inner)
        })
        break
      case 'type':
        this.visitTypes(n, scope)
        break
      case 'string':
      case 'concatenated_string':
        // `f"{x.name}"`
        for (const c of t.named(n)) if (['interpolation', 'string'].includes(t.type(c))) this.all(c, scope)
        break
      default:
        this.all(n, scope)
    }
  }

  /** What is found out in here is forgotten after it; what is given in here can have been given. */
  private within(scope: Scope, run: () => void): void {
    const home = homeOf(scope)
    const names = home.names
    home.names = new Map(names)
    const [, { live, left }] = this.watched(home, run)
    home.names = live.size > 0 ? this.widen(names, live) : names
    this.tell(home, live, left)
  }

  /** What a `with` is over can swallow an error: then it goes on after it from wherever it was. */
  private visitWith(n: NodeAt, scope: Scope): void {
    const { t } = this
    const home = homeOf(scope)
    const start = home.names
    home.names = new Map(start)
    const [way, { live, left }] = this.watched(home, () => this.block(t.field(n, 'body'), scope))
    const end = home.names
    home.names = this.widen(start, live, left)
    // What is new in it is as it was at its end.
    if (way === 'on') for (const [name, term] of end) if (!start.has(name)) home.names.set(name, term)
    this.tell(home, addAll(live, left), new Map())
  }

  private comprehension(n: NodeAt, scope: Scope, run: (body: NodeAt[], inner: Scope) => void): void {
    const { t } = this
    const inner: Scope = { kind: 'block', parent: scope, names: new Map(), later: [], ...(scope.by !== undefined && { by: scope.by }) }
    const body: NodeAt[] = []
    for (const c of t.named(n)) {
      if (t.type(c) === 'for_in_clause') {
        const right = t.field(c, 'right')
        if (!this.quiet) this.visit(right, inner)
        const value = each(this.term(right, inner))
        for (const name of namesIn(t, t.field(c, 'left'))) inner.names.set(name, OUTSIDE)
        this.put(t.field(c, 'left'), value, inner)
      } else if (t.type(c) === 'if_clause') {
        const condition = t.named(c)[0] ?? 0
        if (!this.quiet) this.visit(condition, inner)
        this.narrowIn(condition, inner)
      } else body.push(c)
    }
    run(body, inner)
  }
  /** `[x for x in all if isinstance(x, Client)]` */
  private narrowIn(condition: NodeAt, inner: Scope): void {
    const before = homeOf(inner).names
    homeOf(inner).names = new Map(before)
    this.narrow(condition, inner, true)
    for (const [name, term] of homeOf(inner).names) if (before.get(name) !== term && inner.names.has(name)) inner.names.set(name, term)
    homeOf(inner).names = before
  }
  /** While only the value of something is asked for. */
  private quiet = false

  private visitIf(n: NodeAt, scope: Scope): void {
    const { t } = this
    const condition = t.field(n, 'condition')
    this.visit(condition, scope)
    const others = t.named(n).filter((c) => t.fieldOf(c) === 'alternative')
    const no: Array<() => Way> = []
    let hasElse = false
    // Each `elif` is reached only when those before it said no.
    const passed: NodeAt[] = [condition]
    for (const other of others) {
      if (t.type(other) === 'else_clause') hasElse = true
      const before = [...passed]
      no.push(() => {
        for (const c of before) this.narrow(c, scope, false)
        if (t.type(other) === 'else_clause') return this.block(t.field(other, 'body'), scope)
        const own = t.field(other, 'condition')
        this.visit(own, scope)
        this.narrow(own, scope, true)
        return this.block(t.field(other, 'consequence'), scope)
      })
      if (t.type(other) === 'elif_clause') passed.push(t.field(other, 'condition'))
    }
    if (!hasElse) {
      no.push(() => {
        for (const c of passed) this.narrow(c, scope, false)
        return 'on'
      })
    }
    this.branches(n, scope, [
      () => {
        this.narrow(condition, scope, true)
        return this.block(t.field(n, 'consequence'), scope)
      },
      ...no
    ])
  }

  private visitTry(n: NodeAt, scope: Scope): void {
    const { t } = this
    const home = homeOf(scope)
    const start = new Map(home.names)
    const parts = t.named(n)
    const handlers = parts.filter((x) => t.type(x).startsWith('except'))
    const otherwise = parts.find((c) => t.type(c) === 'else_clause')
    const [live, left]: [Given, Given] = [new Map(), new Map()]
    const run = (work: () => Way): Way => {
      const [way, watch] = this.watched(home, work)
      addAll(way === 'left' ? left : live, watch.live)
      addAll(left, watch.left)
      return way
    }
    const ways = [run(() => this.block(t.field(n, 'body'), scope))]
    // An error can come from each line of it, also from one that is only there to leave it.
    const thrown = this.widen(start, live, left)
    if (otherwise && ways[0] === 'on') ways[0] = run(() => this.block(t.field(otherwise, 'body'), scope))
    const ends = ways[0] === 'on' ? [home.names] : []
    for (const c of handlers) {
      home.names = new Map(thrown)
      const way = run(() => {
        const value = t.field(c, 'value')
        const isNamed = t.type(value) === 'as_pattern'
        const types = isNamed ? (t.named(value)[0] ?? 0) : value
        this.visit(types, scope)
        const alias = isNamed ? t.field(value, 'alias') : t.field(c, 'alias')
        if (alias) {
          const list = t.type(types) === 'tuple' ? t.named(types) : [types]
          this.put(alias, either(list.map((x) => {
            const of = this.term(x, scope)
            return of && { is: 'one', of }
          })), scope)
        }
        return this.block(t.child(c, 'block'), scope)
      })
      ways.push(way)
      if (way === 'on') ends.push(home.names)
    }
    if (ends.length === 0) this.end(n, ways)
    const after = ends.length === 0 ? start : this.merge(ends)
    const last = parts.find((c) => t.type(c) === 'finally_clause')
    if (last) {
      // It runs after all of these, and after each error too.
      home.names = this.widen(start, live, left)
      const [way, watch] = this.watched(home, () => this.block(t.child(last, 'block'), scope))
      for (const name of watch.live.keys()) after.set(name, home.names.get(name)!)
      addAll(live, watch.live)
      addAll(left, watch.left)
      if (way !== 'on') this.over.set(n, way)
    }
    home.names = after
    if (handlers.length > 0) this.tell(home, addAll(live, left), new Map())
    else this.tell(home, live, left)
  }

  private visitMatch(n: NodeAt, scope: Scope): void {
    const { t } = this
    const subject = t.field(n, 'subject')
    this.visit(subject, scope)
    const of = this.term(subject, scope)
    const path = t.text(subject)
    const runs: Array<() => Way> = t.named(t.field(n, 'body')).filter((c) => t.type(c) === 'case_clause').map((c) => () => {
      for (const p of t.named(c).filter((x) => t.type(x) === 'case_pattern')) this.pattern(p, of, scope, /^[\w.]+$/.test(path) ? path : undefined)
      const guard = t.field(c, 'guard')
      if (guard) this.visit(guard, scope)
      return this.block(t.field(c, 'consequence'), scope)
    })
    this.branches(n, scope, [...runs, () => 'on'])
  }

  /** What the names in a pattern of a `case` hold. `path`: the name of what is matched. */
  private pattern(n: NodeAt, value: Maybe, scope: Scope, path?: string): Maybe {
    const { t } = this
    const inner = t.named(n)
    switch (t.type(n)) {
      case 'case_pattern':
        return this.pattern(inner[0] ?? 0, value, scope, path)
      case 'as_pattern': {
        const is = this.pattern(inner[0] ?? 0, value, scope, path)
        if (inner[1]) this.put(inner[1], is, scope)
        return is
      }
      case 'class_pattern': {
        const name = inner[0] ?? 0
        const parts = t.named(name)
        const last = parts.at(-1) ?? name
        const of = this.dotted(t.text(name), scope)
        this.refer('type', of, t.text(last), last, scope.by)
        const one: Term = PLAIN_TYPES.has(t.text(name)) ? OUTSIDE : { is: 'one', of }
        for (const c of inner.slice(1)) {
          const pair = t.child(c, 'keyword_pattern')
          if (!pair) this.pattern(c, undefined, scope)
          else {
            const [key, held] = t.named(pair)
            if (key && held) this.pattern(held, { is: 'member', of: one, name: t.text(key) }, scope)
          }
        }
        if (path !== undefined) homeOf(scope).names.set(path, this.local(one))
        return one
      }
      case 'dotted_name':
        if (inner.length === 1 && t.text(n) !== '_') this.bind(t.text(n), value, n, scope)
        else if (inner.length > 1) this.refer('uses', this.dotted(t.text(n), scope), t.text(inner.at(-1)!), inner.at(-1)!, scope.by, true)
        return value
      case 'union_pattern':
        return either(inner.map((c) => this.pattern(c, value, scope)))
      default:
        for (const c of inner) this.pattern(c, undefined, scope)
        return value
    }
  }

  private visitImport(n: NodeAt, scope: Scope): void {
    const { t } = this
    const names = t.named(n).filter((c) => t.fieldOf(c) === 'name')
    const home = homeOf(scope)
    const set = (name: string, term: Term): void => this.note(home, name, term)
    if (t.type(n) === 'import_statement') {
      for (const c of names) {
        const isNamed = t.type(c) === 'aliased_import'
        const path = isNamed ? t.field(c, 'name') : c
        const at = this.import(t.text(path), '*', path)
        if (isNamed) set(t.text(t.field(c, 'alias')), { is: 'import', at })
        else {
          const [top] = t.text(path).split('.')
          // `import a.b` gives the name `a`, and `b` is there because of it.
          set(top!, t.text(path) === top ? { is: 'import', at } : { is: 'import', at: this.import(top!, '*', path) })
        }
      }
      return
    }
    const from = t.text(t.field(n, 'module_name')).replace(/\s+/g, '')
    if (t.child(n, 'wildcard_import')) {
      const star = this.import(from, '*', t.field(n, 'module_name'))
      this.facts.passesOn.push(star)
      // It can bring another one for each name that is there already.
      for (const name of home.ever?.keys() ?? []) {
        const term = home.names.get(name)
        if (term && !name.includes('.') && this.ofPython(term) === undefined) this.note(home, name, { is: 'either', of: [term, { is: 'star', at: star, name }] })
      }
    }
    for (const c of names) {
      const isNamed = t.type(c) === 'aliased_import'
      const name = isNamed ? t.field(c, 'name') : c
      const at = this.import(from, t.text(name), name)
      set(t.text(isNamed ? t.field(c, 'alias') : name), { is: 'import', at })
      this.refer('uses', { is: 'import', at }, t.text(name), name, scope.by, true)
    }
  }
  private visitAssignment(n: NodeAt, scope: Scope): void {
    const { t } = this
    const [left, type, right] = [t.field(n, 'left'), t.field(n, 'type'), t.field(n, 'right')]
    if (type) this.visitTypes(type, scope)
    const declared = type ? this.typeTerm(type, scope) : undefined
    if (right) this.visit(right, scope)
    let value = right ? this.term(right, scope) : undefined
    const text = t.text(right)
    // T = TypeVar('T', bound=Client)
    if (t.type(left) === 'identifier' && /^(?:typing\.|t\.)?(?:TypeVar|ParamSpec|TypeVarTuple)\(/.test(text)) {
      const bound = t.named(t.field(right, 'arguments')).find((a) => t.type(a) === 'keyword_argument' && t.text(t.field(a, 'name')) === 'bound')
      this.typeVariables.set(t.text(left), bound ? this.typeText(t.text(t.field(bound, 'value')), scope) : undefined)
      value = OUTSIDE
    }
    if (type && /\bTypeAlias\b/.test(t.text(type))) value = { is: 'either', of: [value] }
    // `Handlers = dict[str, Client]` can be used as a type.
    if (right && t.type(right) === 'subscript' && scope.kind === 'module') value = this.typeTerm(right, scope) ?? value
    if (t.text(left) === '__all__' && scope === this.root) this.given(right)
    this.put(left, value, scope, type && !/\bTypeAlias\b/.test(t.text(type)) ? declared : undefined)
  }

  /** What is put on it, but for what every reader of Python knows. */
  private mark(own: RawDefinition, n: NodeAt, whole: NodeAt, scope: Scope): void {
    const { t } = this
    if (whole === n) return
    const marks = t.named(whole).filter((d) => t.type(d) === 'decorator').flatMap((d) => this.term(t.named(d)[0] ?? 0, scope) ?? []).filter((m) => m.is !== 'free')
    if (marks.length > 0) own.marks = marks
  }

  /** `__all__ = ["run", "stop"]`: each text in there is the name of something in this file, wherever it stands. */
  private given(list: NodeAt): void {
    const { t, facts } = this
    const all = (facts.all ??= { names: [] })
    if (!['list', 'tuple', 'parenthesized_expression', 'binary_operator'].includes(t.type(list))) all.isOpen = true
    for (const c of t.named(list)) {
      const name = t.type(c) === 'string' ? /^["']([\p{L}_][\p{L}\p{N}_]*)["']$/u.exec(t.text(c))?.[1] : undefined
      if (name === undefined) this.given(c)
      else {
        all.names.push(name)
        this.root.later.push(() => this.refer('uses', this.root.names.get(name) ?? { is: 'free', name }, name, c, undefined, true))
      }
    }
  }

  private visitFunction(n: NodeAt, whole: NodeAt, scope: Scope): void {
    const { t, facts } = this
    this.declare(n, whole, scope)
    const at = this.known.get(n)
    if (at === undefined) return
    const own = facts.definitions[at]!
    // In each branch it is the one of that branch.
    this.note(scope, own.name, { is: 'def', at })
    const inner: Scope = { kind: 'function', parent: scope, by: at, names: new Map(), later: [], ...(scope.kind === 'function' && { seen: new Map(scope.names) }) }
    const text = t.text(whole).slice(0, Math.max(0, t.start(n) - t.start(whole)))
    const isMethod = scope.kind === 'class' && !/@staticmethod\b/.test(text)
    const isClassMethod = /@classmethod\b/.test(text) || own.name === '__new__' || own.name === '__init_subclass__' || own.name === '__class_getitem__'
    const owner = scope.kind === 'class' ? scope.by : this.owner
    const params = new Set<string>()
    for (const p of t.named(t.field(n, 'type_parameters'))) for (const c of t.named(p)) params.add(t.text(c).split(':')[0]!.trim())

    const takes: Maybe[] = []
    /** The locals that they are. */
    const taken: Term[] = []
    let self = ''
    let isKeyword = false
    for (const [i, p] of t.named(t.field(n, 'parameters')).entries()) {
      const kind = t.type(p)
      const type = t.field(p, 'type')
      const initial = t.field(p, 'value')
      if (type) this.visitTypes(type, scope)
      if (initial) this.visit(initial, scope)
      const target = kind === 'identifier' ? p : t.field(p, 'name') || (t.named(p)[0] ?? 0)
      const splat = [p, target].find((x) => t.type(x).endsWith('splat_pattern'))
      const name = splat ? (t.named(splat)[0] ?? 0) : target
      if (kind === 'keyword_separator' || !name || t.type(name) !== 'identifier') {
        isKeyword = true
        continue
      }
      const declared = type ? this.typeTerm(type, scope, params) : undefined
      if (i === 0 && isMethod && owner !== undefined && !splat) {
        self = t.text(name)
        this.hold(inner, self, declared ?? { is: 'self', at: owner, ...(isClassMethod && { isClass: true as const }) })
        continue
      }
      let value = declared
      if (splat) {
        value = t.type(splat).startsWith('list') ? { is: 'list', ...(declared && { of: declared }) } : { is: 'map', ...(declared && { of: declared }) }
        isKeyword = true
      } else if (!type) {
        const given = initial && t.type(initial) !== 'none' ? this.term(initial, scope) : undefined
        // Without a type it is what the same method of the class above takes.
        const above: Maybe = isMethod && owner !== undefined && own.kind === 'method' ? { is: 'takes', of: { is: 'member', of: { is: 'super', at: owner }, name: own.name }, at: takes.length } : undefined
        value = above ? first(above, given) : given
      }
      if (!isKeyword) takes.push(value)
      this.hold(inner, t.text(name), value)
      if (!isKeyword) taken.push(inner.names.get(t.text(name))!)
      // It is its default only when nothing else is given.
      const other = initial ? this.term(initial, scope) : undefined
      if (other && other.is !== 'outside') this.could(inner.names.get(t.text(name)), other)
      if (type && !splat && declared) (inner.declared ??= new Map()).set(t.text(name), declared)
    }
    const type = t.field(n, 'return_type')
    if (type) this.visitTypes(type, scope)
    const declared = type ? this.typeTerm(type, scope, params) : undefined
    // Those of its class are said where one of the class is made.
    if (scope.kind === 'class' && scope.by !== undefined) for (const name of facts.definitions[scope.by]!.params ?? []) params.delete(name)
    // Overloads count, and the one with the body does not: nobody can call that one.
    if (/@(?:\w+\.)?overload\b/.test(text)) {
      const signature = { ...(takes.length > 0 && { takes }), ...(declared && { gives: declared }), ...(params.size > 0 && { params: [...params] }) }
      if (this.isOverload.has(at)) (own.overloads ??= []).push(signature)
      else Object.assign(own, signature)
      this.isOverload.add(at)
    } else if (!this.isOverload.has(at)) {
      if (own.takes === undefined && takes.length > 0) own.takes = takes
      if (params.size > 0) own.params = [...params]
    }
    this.mark(own, n, whole, scope)
    const isAsync = t.child(n, 'async') !== 0
    const isManager = /@(?:\w+\.)?(?:async)?contextmanager\b/.test(text)

    scope.later.push(() => {
      const before = [this.owner, this.self, this.returns, this.yields] as const
      ;[this.owner, this.self, this.returns, this.yields] = [owner, self || (scope.kind === 'class' ? '' : this.self), [], []]
      const body = t.field(n, 'body')
      this.declareAll(body, inner)
      this.block(body, inner)
      this.finish(inner)
      const { returns, yields } = this
      ;[this.owner, this.self, this.returns, this.yields] = before
      if (own.gives !== undefined || this.isOverload.has(at)) return
      let gives: Maybe = declared
      const isGenerator = yields!.length > 0
      if (!type) {
        // One that only raises says nothing of what those of the classes below give.
        const isOpen = returns.length === 0 && t.named(body).every((c) => t.type(c) === 'raise_statement' || t.type(t.named(c)[0] ?? 0) === 'string' || t.type(c) === 'pass_statement')
        const given = own.name === '__new__' && owner !== undefined ? returns.map((x) => (this.isFresh(x) ? ({ is: 'self', at: owner } as Term) : x)) : returns
        gives = isGenerator ? { is: 'list', ...some(either(yields!)) } : isOpen ? undefined : returns.length === 0 ? OUTSIDE : either(given)
        // `return cls`: the very thing that it was given.
        const passes = isGenerator || isAsync || returns.length === 0 ? -1 : taken.findIndex((x) => returns.every((r) => r && keyOf(r) === keyOf(x)))
        if (passes >= 0) own.passes = passes
      }
      if (isAsync && !isGenerator && gives) gives = { is: 'one', of: { is: 'free', name: 'Awaitable' }, types: [gives] }
      if (isManager && gives?.is !== 'list') gives = undefined
      if (gives) own.gives = gives
    })
  }

  /** `super().__new__(cls)`, or a name for it: one of the class. */
  private isFresh(term: Maybe): boolean {
    let at = term
    for (let i = 0; at?.is === 'local' && i < 10; i++) at = this.facts.locals[at.at]
    return at?.is === 'call' && at.of.is === 'member' && at.of.name === '__new__'
  }

  private visitClass(n: NodeAt, whole: NodeAt, scope: Scope): void {
    const { t, facts } = this
    this.declare(n, whole, scope)
    const at = this.known.get(n)
    if (at === undefined) return
    const own = facts.definitions[at]!
    this.note(scope, own.name, { is: 'def', at })
    const params = new Set<string>()
    for (const p of t.named(t.field(n, 'type_parameters'))) for (const c of t.named(p)) params.add(t.text(c).split(':')[0]!.trim())
    const bases: Term[] = []
    for (const b of t.named(t.field(n, 'superclasses'))) {
      if (t.type(b) === 'keyword_argument') {
        this.visit(t.field(b, 'value'), scope)
        continue
      }
      const generic = t.type(b) === 'subscript'
      const named = generic ? t.field(b, 'value') : b
      const of = this.term(named, scope)
      if (generic) for (const c of t.named(b)) if (c !== named) this.visitTypes(c, scope)
      if (!of || !['identifier', 'attribute'].includes(t.type(named))) {
        this.visit(b, scope)
        bases.push({ is: 'free', name: '' })
        continue
      }
      const last = t.type(named) === 'attribute' ? t.field(named, 'attribute') : named
      if (t.type(named) === 'attribute') this.visit(t.field(named, 'object'), scope)
      this.refer('extends', of, t.text(last), last, at)
      const types = generic ? t.named(b).filter((c) => c !== named).map((c) => this.typeTerm(c, scope, params)) : []
      bases.push({ is: 'one', of, ...(types.length > 0 && { types }) })
    }
    if (bases.length > 0) own.bases = bases
    if (params.size > 0) own.params = [...params]
    this.mark(own, n, whole, scope)
    const inner: Scope = { kind: 'class', parent: scope, by: at, names: new Map(), later: [] }
    // Nothing in here is known above its line: in `def list(self) -> list[str]` the second one is Python's.
    this.block(t.field(n, 'body'), inner)
    // Its methods run later than all around it.
    scope.later.push(() => this.finish(inner))
  }

  private visitCallee(n: NodeAt, scope: Scope): void {
    const { t } = this
    const type = t.type(n)
    if (type === 'identifier') {
      const name = t.text(n)
      if (name === 'super' && !this.find(name, scope)) return
      this.refer('calls', this.find(name, scope) ?? { is: 'free', name }, name, n, scope.by)
    } else if (type === 'attribute') {
      const [object, attribute] = [t.field(n, 'object'), t.field(n, 'attribute')]
      this.visit(object, scope)
      const of = this.term(object, scope)
      this.refer('calls', { is: 'member', of: of ?? { is: 'free', name: '' }, name: t.text(attribute) }, t.text(attribute), attribute, scope.by)
    } else if (type === 'parenthesized_expression') this.visitCallee(t.named(n)[0] ?? 0, scope)
    else this.visit(n, scope)
  }

  /** Bazel: `load("//tools:go.bzl", "library")`, and a call with a name in it, which makes a target. */
  private bazel(n: NodeAt, scope: Scope): boolean {
    const { t, facts } = this
    const args = t.named(t.field(n, 'arguments'))
    const called = t.text(t.field(n, 'function'))
    const plain = (a: NodeAt): string | undefined => (t.type(a) === 'string' ? /^["']([^"'\\{}]*)["']$/.exec(t.text(a))?.[1] : undefined)
    const named = args.find((a) => t.type(a) === 'keyword_argument' && t.text(t.field(a, 'name')) === 'name')
    const name = named ? plain(t.field(named, 'value')) : undefined
    if (called === 'load') {
      const from = plain(args[0] ?? 0)
      for (const a of from === undefined ? [] : args.slice(1)) {
        const isNamed = t.type(a) === 'keyword_argument'
        const node = isNamed ? t.field(a, 'value') : a
        const there = plain(node)
        if (there === undefined) continue
        const at = this.import(from!, there, node)
        scope.names.set(isNamed ? t.text(t.field(a, 'name')) : there, { is: 'import', at })
        this.refer('uses', { is: 'import', at }, there, node, undefined, true)
      }
      return true
    }
    if (called === 'module' || called === 'workspace') {
      if (name !== undefined) facts.config = { kind: 'bazel', name }
      return true
    }
    if (scope.kind !== 'module' || named === undefined || !name) return false
    const by = this.define('target', name, n, t.field(named, 'value'), undefined, Math.min(t.end(n), t.start(n) + 160))
    const inner: Scope = { kind: 'block', parent: scope, by, names: new Map(), later: [] }
    this.visitCallee(t.field(n, 'function'), inner)
    const look = (at: NodeAt): void => {
      for (const c of t.named(at)) {
        const text = plain(c)
        if (text === undefined) {
          if (t.type(c) !== 'keyword_argument' || c !== named) look(c)
        } else if (/^(?::|\/\/|@)[^\s]+$/.test(text) || /^[\w./+-]+\.\w+$/.test(text)) {
          const label = /^[:/@]/.test(text) ? text : `:${text}`
          this.refer('refers', { is: 'free', name: label }, label.split(/[:/]/).at(-1)!, c, by, true)
          facts.imports[this.import(label, '*', c)]!.by = by
        }
      }
    }
    look(t.field(n, 'arguments'))
    this.all(t.field(n, 'arguments'), inner)
    return true
  }

  private visitCall(n: NodeAt, scope: Scope): void {
    const { t } = this
    if (this.facts.language === 'bazel' && this.bazel(n, scope)) return
    const called = t.field(n, 'function')
    this.visitCallee(called, scope)
    const args = t.field(n, 'arguments')
    if (t.type(args) === 'argument_list') this.all(args, scope)
    else this.visit(args, scope)
    const name = t.type(called) === 'attribute' ? t.text(t.field(called, 'attribute')) : ''
    const given = t.named(args)
    if (PUTS_IN.has(name) && given.length > 0) this.putIn(t.field(called, 'object'), this.term(given.at(-1)!, scope), scope)
    else if (PUTS_ALL.has(name)) for (const a of given) this.putIn(t.field(called, 'object'), t.type(a) === 'keyword_argument' ? this.term(t.field(a, 'value'), scope) : inside(this.term(a, scope)), scope)
    this.loosen(scope)
  }

  // ---- Values ----

  private term(n: NodeAt, scope: Scope): Maybe {
    if (!n) return undefined
    if (this.terms.has(n)) return this.terms.get(n)
    this.terms.set(n, undefined)
    const term = this.termOf(n, scope)
    this.terms.set(n, term)
    return term
  }

  private termOf(n: NodeAt, scope: Scope): Maybe {
    const { t } = this
    const type = t.type(n)
    switch (type) {
      case 'identifier':
        return this.find(t.text(n), scope) ?? { is: 'free', name: t.text(n) }
      case 'integer':
      case 'float':
      case 'string':
      case 'concatenated_string':
      case 'true':
      case 'false':
      case 'none':
      case 'comparison_operator':
      case 'not_operator':
      case 'ellipsis':
        return OUTSIDE
      case 'attribute': {
        const text = t.text(n)
        const known = /^[\w.]+$/.test(text) ? homeOf(scope).names.get(text) : undefined
        if (known) return known
        const of = this.term(t.field(n, 'object'), scope)
        return of && { is: 'member', of, name: t.text(t.field(n, 'attribute')) }
      }
      case 'call': {
        const called = t.field(n, 'function')
        const args = t.named(t.field(n, 'arguments'))
        if (t.type(called) === 'identifier' && t.text(called) === 'super') return this.owner === undefined ? undefined : { is: 'super', at: this.owner }
        const of = this.term(called, scope)
        if (!of) return undefined
        // cast(Client, x)
        if (/^(?:\w+\.)?cast$/.test(t.text(called)) && args.length === 2) return this.typeText(t.text(args[0]!), scope)
        const placed = args.filter((a) => t.type(a) !== 'keyword_argument')
        return { is: 'call', of, ...(placed.length > 0 && { args: placed.map((a) => (t.type(a).endsWith('splat') ? undefined : this.term(a, scope))) }) }
      }
      case 'subscript': {
        const of = this.term(t.field(n, 'value'), scope)
        const index = t.field(n, 'subscript')
        if (!of) return undefined
        if (t.type(index) === 'slice') return of
        return { is: 'item', of, ...(t.type(index) === 'integer' && { at: Number(t.text(index)) }) }
      }
      case 'await': {
        const of = this.term(t.named(n)[0] ?? 0, scope)
        return of && { is: 'await', of }
      }
      case 'parenthesized_expression':
        return this.term(t.named(n)[0] ?? 0, scope)
      case 'named_expression':
        return this.term(t.field(n, 'value'), scope)
      case 'conditional_expression': {
        const [yes, , no] = t.named(n)
        return either([this.term(yes ?? 0, scope), this.term(no ?? 0, scope)])
      }
      case 'boolean_operator':
        return t.child(n, 'or') ? either([this.term(t.field(n, 'left'), scope), this.term(t.field(n, 'right'), scope)]) : this.term(t.field(n, 'right'), scope)
      case 'list':
      case 'set':
      case 'tuple':
      case 'expression_list': {
        const parts = t.named(n)
        const of = parts.slice(0, MAX_ENTRIES).map((c) => (t.type(c) === 'list_splat' ? each(this.term(t.named(c)[0] ?? 0, scope)) : this.term(c, scope)))
        // Of a long one the places do not matter.
        if ((type === 'tuple' || type === 'expression_list') && of.length <= 12) return { is: 'tuple', of }
        return { is: 'list', ...some(of.length > 0 ? either(kindsOf(of, parts.length > of.length)) : undefined) }
      }
      case 'dictionary': {
        const parts = t.named(n)
        const values = parts.slice(0, MAX_ENTRIES).map((c) => (t.type(c) === 'pair' ? this.term(t.field(c, 'value'), scope) : undefined))
        return { is: 'map', ...some(values.length > 0 ? either(kindsOf(values, parts.length > values.length)) : undefined), key: OUTSIDE }
      }
      case 'list_comprehension':
      case 'set_comprehension':
      case 'generator_expression':
      case 'dictionary_comprehension': {
        let of: Maybe
        const { quiet } = this
        this.quiet = true
        this.comprehension(n, scope, ([body], inner) => (of = this.termOf(t.type(body ?? 0) === 'pair' ? t.field(body!, 'value') : (body ?? 0), inner)))
        this.quiet = quiet
        return type === 'dictionary_comprehension' ? { is: 'map', ...some(of) } : { is: 'list', ...some(of) }
      }
      case 'lambda':
        return { is: 'function' }
      default:
        return undefined
    }
  }

  private dotted(text: string, scope: Scope): Term {
    const [top, ...rest] = text.split('.').map((x) => x.trim())
    let term: Term = this.find(top!, scope) ?? { is: 'free', name: top! }
    for (const name of rest) term = { is: 'member', of: term, name }
    return term
  }

  // ---- Types ----

  private typeTerm(n: NodeAt, scope: Scope, params?: Set<string>): Maybe {
    return n ? this.typeText(this.t.text(n), scope, params) : undefined
  }

  /** What a value of this type is. As text, since a type can stand in quotes. */
  private typeText(text: string, scope: Scope, params?: Set<string>): Maybe {
    const plain = text.trim()
    if (plain.length > 2000) return undefined
    if (/^[rbuf]?(['"]).*\1$/s.test(plain)) return this.typeText(plain.replace(/^\w?['"]+|['"]+$/g, ''), scope, params)
    const arms = splitAt(plain, '|')
    if (arms.length > 1) return either(arms.map((a) => this.typeText(a, scope, params)))
    const [, path = '', inside] = /^([\w.\s]+?)\s*(?:\[(.*)\])?$/s.exec(plain) ?? []
    if (path === '') return undefined
    const args = inside === undefined ? [] : splitAt(inside, ',').filter((a) => a.trim() !== '')
    const of = this.dotted(path, scope)
    const typing = this.ofPython(of)
    if (typing === undefined) {
      const name = path.trim()
      if (params?.has(name) || this.typeVariables.has(name)) {
        params?.add(name)
        const bound = this.typeVariables.get(name)
        return { is: 'param', name, ...(bound && { bound }) }
      }
      return { is: 'one', of, ...(args.length > 0 && { types: args.map((a) => this.typeText(a, scope, params)) }) }
    }
    const type = (i: number): Maybe => (args[i] === undefined ? undefined : this.typeText(args[i], scope, params))
    if (PLAIN_TYPES.has(typing)) return OUTSIDE
    if (LISTS.has(typing)) return { is: 'list', ...some(type(0)) }
    if (MAPS.has(typing)) return { is: 'map', ...some(type(1)), ...(args[0] !== undefined && { key: type(0) ?? OUTSIDE }) }
    if (typing === 'tuple' || typing === 'Tuple') return args[1]?.trim() === '...' ? { is: 'list', ...some(type(0)) } : { is: 'tuple', of: args.map((_, i) => type(i)) }
    if (SAME.has(typing)) return type(0)
    if (typing === 'Union') return either(args.map((_, i) => type(i)))
    if (typing === 'type' || typing === 'Type') {
      const one = type(0)
      return one && { is: 'class', of: one }
    }
    if (AWAITED.has(typing)) return { is: 'one', of: { is: 'free', name: 'Awaitable' }, types: [type(args.length - 1)] }
    if (MANAGERS.has(typing)) return { is: 'list', ...some(type(0)) }
    if (typing === 'Callable') {
      const takes = splitAt((args[0] ?? '').trim().replace(/^\[|\]$/g, ''), ',').filter((a) => a.trim() !== '')
      const gives = type(1)
      return { is: 'function', takes: takes.map((a) => this.typeText(a, scope, params)), ...(gives && { gives }) }
    }
    if (typing === 'Self' && scope.kind === 'class' && scope.by !== undefined) return { is: 'self', at: scope.by }
    return undefined
  }

  /** The name of a type that Python itself has; undefined when it is another one. */
  private ofPython(of: Term): string | undefined {
    if (of.is === 'free') return PLAIN_TYPES.has(of.name) || LISTS.has(of.name) || MAPS.has(of.name) || ['tuple', 'type', 'object', 'Any'].includes(of.name) ? of.name : undefined
    if (of.is === 'import') {
      const { from, name } = this.facts.imports[of.at]!
      return TYPING.test(from) && name !== undefined && name !== '*' ? name : undefined
    }
    if (of.is === 'member' && of.of.is === 'import' && TYPING.test(this.facts.imports[of.of.at]!.from)) return of.name
    // `if version: from typing import Self else: from typing_extensions import Self`
    if (of.is !== 'either') return undefined
    const names = new Set(of.of.map((x) => x && this.ofPython(x)))
    return names.size === 1 ? [...names][0] : undefined
  }

  /** Notes each name of a type, also in quotes. */
  private visitTypes(n: NodeAt, scope: Scope): void {
    const { t } = this
    const type = t.type(n)
    if (type === 'identifier') {
      const name = t.text(n)
      if (this.typeVariables.has(name)) return
      this.refer('type', this.find(name, scope) ?? { is: 'free', name }, name, n, scope.by, true)
    } else if (type === 'attribute' || type === 'member_type') {
      const parts = t.named(n)
      const last = parts.at(-1)!
      this.refer('type', this.dotted(t.text(n), scope), t.text(last), last, scope.by, true)
      if (type === 'attribute') this.visit(parts[0]!, scope)
      else this.visitTypes(parts[0]!, scope)
    } else if (type === 'string') {
      if (/^\w{0,2}(['"])[\w.[\], |'"]+\1$/.test(t.text(n)) && t.text(n).length < 300) {
        for (const [path] of t.text(n).matchAll(/[A-Za-z_][\w.]*/g)) if (this.find(path.split('.')[0]!, scope)) this.refer('type', this.dotted(path, scope), path.split('.').at(-1)!, n, scope.by, true)
      }
    } else for (let c = t.first(n); c; c = t.next(c)) if (t.isNamed(c)) this.visitTypes(c, scope)
  }
}

/** Where a name that is bound here lands. */
const homeOf = (scope: Scope): Scope => {
  let at = scope
  while (at.kind === 'block' && at.parent) at = at.parent
  return at
}

/** `functools.cache(send)` has send in it. */
function mentions(term: Maybe, other: Term): boolean {
  if (!term) return false
  if ('at' in term && 'at' in other && term.is === other.is && term.at === other.at) return true
  if (term.is === 'call') return mentions(term.of, other) || (term.args ?? []).some((x) => mentions(x, other))
  return (term.is === 'member' || term.is === 'item') && mentions(term.of, other)
}

/** What is in it, of a dict what stands behind the keys. */
const inside = (of: Maybe): Maybe => (!of || of.is === 'outside' ? of : of.is === 'map' ? of.of : { is: 'item', of })

const some = (of: Maybe): { of?: Term } => (of ? { of } : {})
const each = (of: Maybe): Maybe => (!of || of.is === 'outside' ? of : { is: 'each', of })
/** The first of which something is known. */
const first = (a: Maybe, b: Maybe): Maybe => (!a || a.is === 'outside' ? (b ?? a) : !b ? a : { is: 'first', of: [a, b] })

function either(list: Maybe[]): Maybe {
  const rest = [...new Set(list.filter((x) => x?.is !== 'outside'))]
  if (rest.length === 0) return OUTSIDE
  return rest.length === 1 ? rest[0] : { is: 'either', of: rest }
}

function namesIn(t: FlatTree, n: NodeAt): string[] {
  return t.type(n) === 'identifier' ? [t.text(n)] : t.named(n).flatMap((c) => namesIn(t, c))
}

/** Splits where no bracket is open and no quote. */
function splitAt(text: string, mark: string): string[] {
  const parts: string[] = []
  let [depth, from] = [0, 0]
  let quote = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '[' || c === '(') depth++
    else if (c === ']' || c === ')') depth--
    else if (c === mark && depth === 0) {
      parts.push(text.slice(from, i))
      from = i + 1
    }
  }
  return [...parts, text.slice(from)]
}

export const readPython = (t: FlatTree, language: string): FileFacts => new Reader(t, language).read()

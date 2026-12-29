// The further languages, each by one entry in a table: what defines, what calls and what takes in. A name is followed by the types that are
// written, by imports and by where it stands; what a language can do beyond that is left unsure.
import { HANDS_OVER } from '../called'
import type { DefinitionKind } from '@shared/codeIndex'
import type { FileFacts, Term } from '../facts'
import { type FlatTree, kept, type NodeAt, ROOT } from './flatTree'
import { Collector, Scope } from './scope'

type Maybe = Term | undefined

/** What the grammar of a language calls these things. */
export interface Shape {
  /** Classes and the like, which have members. */
  types: Record<string, DefinitionKind>
  functions: ReadonlySet<string>
  /** Rust: members of a type that is defined elsewhere. */
  additions?: ReadonlySet<string>
  /** Fields and constants, and in which field of the node their names stand. */
  fields?: ReadonlySet<string>
  /** Declares names with a type: parameters, locals, loops. */
  declares: ReadonlySet<string>
  calls: ReadonlySet<string>
  makes?: ReadonlySet<string>
  imports: ReadonlySet<string>
  /** The types above a class stand in one of these. */
  above: ReadonlySet<string>
  /** `run()` inside of a class can be a method of it. */
  hasImplicitThis?: true
  self: ReadonlySet<string>
  /** Finds the name of the package or namespace that the file is in. */
  package?: RegExp
  /** Names of constructors, beside that of the class. */
  constructors: readonly string[]
  /** Functions of one name are told apart by what they take. */
  hasOverloads?: true
  /** What an import says, taken from its text: where it is from, and which names it brings. */
  importOf(text: string): Array<{ from: string; name?: string; as?: string }>
}

const NAMES: ReadonlySet<string> = new Set(['identifier', 'type_identifier', 'field_identifier', 'constant', 'name', 'word', 'namespace_identifier', 'property_identifier', 'variable_name', 'function_name', 'command_name', 'simple_name', 'instance_variable', 'qualified_name'])
const JOINED: ReadonlySet<string> = new Set(['scoped_identifier', 'qualified_identifier', 'scope_resolution', 'scoped_type_identifier', 'qualified_name', 'scoped_call_expression', 'namespace_name'])

class Reader extends Collector {
  private readonly root = new Scope(undefined, undefined, true)
  private readonly known = new Map<NodeAt, number>()
  /** The names inside of a class or a module, by its definition. */
  private readonly scopes = new Map<number, Scope>()
  /** The class around what is being read. */
  private owner: number | undefined
  /** Calls without a word before them, inside of a class: said once all of its methods are known. */
  private readonly later: Array<() => void> = []

  constructor(
    t: FlatTree,
    language: string,
    private readonly shape: Shape
  ) {
    super(t, language)
  }

  read(): FileFacts {
    const own = this.shape.package?.exec(this.t.source)?.[1]
    if (own !== undefined) this.facts.package = own.replaceAll('\\', '.')
    this.declareAll(ROOT, this.root, undefined)
    this.all(ROOT, this.root)
    for (const say of this.later) say()
    for (const [at, d] of this.facts.definitions.entries()) if (d.owner === undefined && d.ownerName === undefined) this.facts.exports[d.name] ??= { value: { is: 'def', at } }
    this.collectErrors()
    return this.facts
  }

  /** The last part of a name: `make` of `Client::make`. */
  private last(n: NodeAt): NodeAt {
    const { t } = this
    if (!n || (NAMES.has(t.type(n)) && t.named(n).length === 0)) return n
    if (t.type(n) === 'variable_name') return n
    const name = t.field(n, 'name') || t.field(n, 'field') || t.field(n, 'declarator') || t.field(n, 'type')
    return this.last(name || (t.named(n).at(-1) ?? 0))
  }

  private nameOf(n: NodeAt): NodeAt {
    const { t } = this
    const own = t.field(n, 'name') || t.field(n, 'declarator') || t.child(n, 'function_name')
    return own ? this.last(own) : 0
  }

  /** The type of a node, as a word: without pointers, lists and what stands between < >. */
  private typeOf(n: NodeAt): NodeAt {
    const { t } = this
    const type = t.field(n, 'type')
    if (!type || /(?:array|slice|function|tuple|primitive|integral|predefined|implicit)_?\w*type|^void/.test(t.type(type))) return 0
    const inner = ['generic_type', 'generic_name', 'template_type'].includes(t.type(type)) ? t.field(type, 'type') || t.field(type, 'name') || (t.named(type)[0] ?? 0) : type
    // A list of something is not that thing.
    return inner === type ? this.last(type) : 0
  }
  private one(n: NodeAt, scope: Scope): Maybe {
    if (!n) return undefined
    const name = this.t.text(n)
    return { is: 'one', of: scope.find(name, 'type') ?? { is: 'free', name } }
  }

  private declareAll(n: NodeAt, scope: Scope, owner: number | undefined): void {
    const { t, shape } = this
    for (const c of t.named(n)) if (shape.imports.has(t.type(c))) this.take(c, scope)
    for (const c of t.named(n)) {
      const type = t.type(c)
      if (Object.hasOwn(shape.types, type)) {
        const name = this.nameOf(c)
        const body = t.field(c, 'body')
        // Only named here: `struct client *next`.
        if (!name || (!body && ['class_specifier', 'struct_specifier', 'enum_specifier', 'union_specifier'].includes(type))) {
          this.declareAll(c, scope, owner)
          continue
        }
        const text = shape.types[type] === 'namespace' ? t.text(t.field(c, 'name') || name) : t.text(name)
        const before = scope.own(text)?.type
        // Ruby and PHP: a class can be opened again.
        const at = before?.is === 'def' && ['class', 'module'].includes(type) ? before.at : this.define(shape.types[type]!, text, c, name, owner, body ? t.start(body) : t.end(c))
        this.known.set(c, at)
        scope.set(text, { value: { is: 'def', at }, type: { is: 'def', at } })
        const inner = this.scopes.get(at) ?? new Scope(scope, at)
        this.scopes.set(at, inner)
        this.declareAll(body, inner, at)
      } else if (shape.functions.has(type)) this.declareFunction(c, scope, owner)
      else if (shape.fields?.has(type) && owner !== undefined) {
        const value = this.one(this.typeOf(t.type(t.child(c, 'variable_declaration')) ? t.child(c, 'variable_declaration') || c : c), scope)
        for (const name of this.declared(c)) this.define('field', t.text(name).replace(/^[$@]+/, ''), c, name, owner, t.end(c), value ? { value } : {})
        // A method without a body, as a header of C++ has it.
        const method = this.find(c, 'function_declarator')
        if (method) this.known.set(c, this.define('method', t.text(this.nameOf(method)), c, this.nameOf(method), owner, t.end(c), { ...(value && { gives: value }), ...this.taken(method) }))
      } else if (!shape.additions?.has(type)) this.declareAll(c, scope, owner)
    }
  }
  private take(n: NodeAt, scope: Scope): void {
    for (const { from, name, as } of this.shape.importOf(this.t.text(n))) {
      const at = this.import(from, name ?? '*', n)
      if (name !== undefined) scope.set(as ?? name, { value: { is: 'import', at }, type: { is: 'import', at, space: 'type' } })
    }
  }

  private find(n: NodeAt, type: string): NodeAt {
    const { t } = this
    for (const c of t.named(n)) {
      if (t.type(c) === type) return c
      if (/declarator$/.test(t.type(c))) {
        const inner = this.find(c, type)
        if (inner) return inner
      }
    }
    return 0
  }

  /** The names that a field or a local gives. */
  private declared(n: NodeAt): NodeAt[] {
    const { t } = this
    if (this.find(n, 'function_declarator')) return []
    const single = t.field(n, 'name') || t.field(n, 'pattern') || (t.type(n) === 'foreach_statement' ? t.field(n, 'left') : 0)
    if (single) return ['identifier', 'variable_name', 'field_identifier', 'type_identifier'].includes(t.type(single)) ? [single] : []
    const inside = t.child(n, 'variable_declaration') || n
    const parts = t.named(inside).filter((c) => t.fieldOf(c) === 'declarator' || ['variable_declarator', 'property_element', 'const_element'].includes(t.type(c)))
    return parts.map((c) => (t.type(c) === 'property_element' || t.type(c) === 'const_element' ? (t.named(c)[0] ?? 0) : this.last(c))).filter((c) => c !== 0 && t.type(c) !== 'qualified_identifier')
  }

  /** What it takes: the types as they are written, without names and defaults, and how many. */
  private taken(of: NodeAt): { shape?: string; counts?: [number, number] } {
    const { t } = this
    const list = t.field(of, 'parameters')
    if (!this.shape.hasOverloads || !list) return {}
    const shapes: string[] = []
    let [least, isOpen] = [0, false]
    for (const p of t.children(list)) {
      // C# has the type of its last one, that takes all that are left, beside the others.
      if (t.type(p) === '...' || t.type(p) === 'spread_parameter' || t.type(p) === 'variadic_parameter' || (t.type(p) === 'array_type' && t.fieldOf(p) === 'type')) isOpen = true
      if (!t.isNamed(p) || !/parameter/.test(t.type(p))) continue
      const text = this.t.source.slice(t.start(p), t.end(p))
      if (text.trim() === 'void') continue
      const name = this.nameIn(p)
      const type = (name ? this.t.source.slice(t.start(p), t.start(name)) + this.t.source.slice(t.end(name), t.end(p)) : text).replace(/=.*$/s, '').replace(/\s+/g, '')
      shapes.push(type)
      if (t.type(p) !== 'spread_parameter' && !/=/.test(text) && !/^\s*this\b/.test(text)) least++
    }
    return { shape: kept(shapes.join(',')), counts: [least, isOpen ? Infinity : shapes.length] }
  }
  private nameIn(p: NodeAt): NodeAt {
    const { t } = this
    const own = t.field(p, 'name')
    if (own) return own
    let at = t.field(p, 'declarator')
    while (at && t.type(at) !== 'identifier') at = t.field(at, 'declarator') || (t.named(at).find((c) => t.type(c) === 'identifier' || /declarator$/.test(t.type(c))) ?? 0)
    return at
  }

  /** A mark before it that is no part of the language: `@Bean`, `[Fact]`, `#[test]`, `#[tokio::main]`. */
  private markOf(c: NodeAt): 'library' | 'perhaps' | undefined {
    const { t } = this
    const own = [...t.named(c), ...t.named(t.child(c, 'modifiers'))].filter((x) => ['annotation', 'marker_annotation', 'attribute_list'].includes(t.type(x)))
    const marks = own.filter((x) => !/^[@#[\s]*(?:Override|Deprecated|Obsolete|SuppressWarnings|SafeVarargs|FunctionalInterface|Nullable|NotNull|NonNull|Pure|MethodImpl)\b/.test(t.text(x)))
    // `@org.junit.Test(timeout = 1)`: the last word before what it is given.
    if (marks.length > 0) return marks.some((x) => HANDS_OVER.test(/^[@#[\s]*(?:\w+[.:]+)*(\w+)/.exec(t.text(x))?.[1] ?? '')) ? 'library' : 'perhaps'
    let [before, mark] = [0, '']
    for (let x = t.first(t.parent(c)); x && x !== c; x = t.next(x)) if (t.type(x) === 'attribute_item' && /^#\[\s*(?:test|bench|no_mangle|export_name|proc_macro\w*|\w+::\w+)\b/.test(t.text(x))) [before, mark] = [x, t.text(x)]
    // Only what stands right above it is for it.
    for (let x = before && t.next(before); x && x !== c; x = t.next(x)) if (t.isNamed(x) && t.type(x) !== 'attribute_item') return undefined
    // `#[tokio::main]` runs it, `#[tracing::instrument]` does not.
    return before === 0 ? undefined : /^#\[\s*\w+::(?!main|test)/.test(mark) ? 'perhaps' : 'library'
  }

  private declareFunction(c: NodeAt, scope: Scope, owner: number | undefined): void {
    const { t, shape, facts } = this
    const declarator = this.find(c, 'function_declarator')
    const name = declarator ? this.nameOf(declarator) : this.nameOf(c)
    if (!name) return
    const text = t.text(name)
    // C++: `void Client::send() {}`
    const joined = declarator ? t.field(declarator, 'declarator') : 0
    const of = t.type(joined) === 'qualified_identifier' ? t.text(t.field(joined, 'scope')).split('::').at(-1)! : undefined
    const owned = of !== undefined ? scope.find(of, 'type') : undefined
    const at0 = owned?.is === 'def' ? owned.at : owner
    const isInType = at0 !== undefined && facts.definitions[at0]!.kind !== 'namespace'
    const isMaker = isInType && (shape.constructors.includes(text) || text === facts.definitions[at0]!.name)
    // The body beside what a header says of it. One that takes something else is another one.
    const taken = this.taken(declarator || c)
    const same = facts.definitions.findIndex((d) => d.owner === at0 && d.name === text && d.kind !== 'field' && d.shape === taken.shape && (d.ownerName ?? '') === (at0 === undefined ? (of ?? '') : ''))
    if (same >= 0 && at0 !== undefined) {
      this.known.set(c, same)
      return
    }
    const body = t.field(c, 'body')
    const gives = this.one(this.typeOf(c) || this.last(t.field(c, 'return_type') || t.field(c, 'returns')), scope)
    const calledBy = this.markOf(c)
    const at = this.define(isMaker ? 'constructor' : isInType || of !== undefined ? 'method' : 'function', text, c, name, at0, body ? t.start(body) : t.end(c), { ...(gives && { gives }), ...(of !== undefined && at0 === undefined && { ownerName: of }), ...(calledBy && { calledBy }), ...taken })
    this.known.set(c, at)
    // Two of one name beside each other, for two systems or for other parameters: which one is meant is looked up among all of them.
    if (!isInType && of === undefined) scope.set(text, { value: scope.own(text)?.value ? { is: 'free', name: text } : { is: 'def', at } })
  }

  private all(n: NodeAt, scope: Scope): void {
    for (const c of this.t.named(n)) this.visit(c, scope)
  }

  private visit(n: NodeAt, scope: Scope): void {
    const { t, shape, facts } = this
    const type = t.type(n)
    if (Object.hasOwn(shape.types, type) && this.known.has(n)) {
      const at = this.known.get(n)!
      const inner = this.scopes.get(at) ?? new Scope(scope, at)
      const { owner } = this
      if (facts.definitions[at]!.kind !== 'namespace') this.owner = at
      this.above(n, at, inner)
      this.all(t.field(n, 'body'), inner)
      this.owner = owner
    } else if (shape.additions?.has(type)) {
      const of = this.last(t.field(n, 'type'))
      const name = t.text(of)
      const own = scope.find(name, 'type')
      if (own?.is === 'def') this.owner = own.at
      for (const c of t.named(t.field(n, 'body'))) {
        if (!shape.functions.has(t.type(c))) continue
        if (own?.is === 'def') this.declareFunction(c, scope, own.at)
        else {
          const at = this.define('method', t.text(this.nameOf(c)), c, this.nameOf(c), undefined, t.start(t.field(c, 'body')) || t.end(c), { ownerName: name })
          this.known.set(c, at)
        }
      }
      const above = this.last(t.field(n, 'trait'))
      if (above) {
        const trait: Term = { is: 'one', of: scope.find(t.text(above), 'type') ?? { is: 'free', name: t.text(above) } }
        for (const c of t.named(t.field(n, 'body'))) {
          const at = this.known.get(c)
          if (at !== undefined) facts.definitions[at]!.fills = { is: 'member', of: trait, name: facts.definitions[at]!.name }
        }
      }
      if (above && !/^(?:std|core|alloc)::/.test(t.text(t.field(n, 'trait')))) this.refer('extends', scope.find(t.text(above), 'type') ?? { is: 'free', name: t.text(above) }, t.text(above), above, own?.is === 'def' ? own.at : undefined)
      const self = this.selfOf
      this.selfOf = { is: 'one', of: own ?? { is: 'free', name } }
      this.all(t.field(n, 'body'), scope)
      this.selfOf = self
      this.owner = undefined
    } else if (shape.functions.has(type)) {
      const at = this.known.get(n)
      const inner = new Scope(scope, at ?? scope.by, true)
      const { owner } = this
      const { owner: of } = at === undefined ? {} : facts.definitions[at]!
      if (of !== undefined && facts.definitions[of]!.kind !== 'namespace') this.owner = of
      this.all(n, inner)
      this.owner = owner
    } else if (shape.imports.has(type)) return
    else if (shape.calls.has(type)) this.call(n, scope)
    else if (shape.makes?.has(type)) {
      const made = t.field(n, 'type') || t.field(n, 'name') || t.named(n).find((c) => !/arguments|argument_list|body/.test(t.type(c))) || 0
      const name = this.last(made)
      const text = t.text(name)
      if (/^[\p{L}_]/u.test(text)) this.refer('calls', scope.find(text, 'type') ?? { is: 'free', name: text }, text, name, scope.by)
      this.all(n, scope)
    } else {
      if (shape.declares.has(type)) {
        const inside = t.child(n, 'variable_declaration') || n
        const first = t.named(inside).find((c) => t.fieldOf(c) === 'declarator' || t.type(c) === 'variable_declarator') ?? 0
        const made = this.term(t.field(first, 'value') || t.field(n, 'value') || (t.type(first) === 'variable_declarator' ? (t.named(first)[1] ?? 0) : 0), scope)
        const value = this.one(this.typeOf(inside), scope) ?? made
        for (const name of this.declared(n)) scope.set(t.text(name), { value: this.local(value) })
      }
      // `client = Client.new(1)`, where nothing is declared.
      if (/^assignment(?:_expression)?$/.test(type)) {
        const [left, right] = [t.field(n, 'left'), t.field(n, 'right')]
        if (['identifier', 'variable_name', 'instance_variable'].includes(t.type(left)) && !scope.find(t.text(left), 'value')) (t.type(left) === 'instance_variable' ? this.root : scope.home).set(t.text(left), { value: this.local(this.term(right, scope)) })
      }
      const isBlock = /block|compound_statement|_body$/.test(type)
      this.all(n, isBlock ? new Scope(scope, scope.by) : scope)
    }
  }
  private selfOf: Maybe

  private above(n: NodeAt, at: number, scope: Scope): void {
    const { t, shape, facts } = this
    const bases: Term[] = []
    const look = (x: NodeAt): void => {
      for (const c of t.named(x)) {
        const type = t.type(c)
        if (type === 'access_specifier' || type === 'argument_list') continue
        if (['type_list', 'list'].includes(type)) look(c)
        else {
          const name = this.last(['generic_type', 'generic_name', 'template_type'].includes(type) ? (t.named(c)[0] ?? 0) : c)
          const text = t.text(name)
          if (!/^[\p{L}_]/u.test(text)) continue
          // Its own name is found last here: `class Client < Net::Client`.
          const own = scope.find(text, 'type')
          const of: Term = own?.is === 'def' && own.at === at ? { is: 'free', name: text } : (own ?? { is: 'free', name: text })
          this.refer('extends', of, text, name, at)
          bases.push({ is: 'one', of })
        }
      }
    }
    for (const c of t.named(n)) if (shape.above.has(t.type(c))) look(c)
    if (bases.length > 0) facts.definitions[at]!.bases = [...(facts.definitions[at]!.bases ?? []), ...bases]
  }

  private call(n: NodeAt, scope: Scope): void {
    const { t, shape } = this
    const called = t.field(n, 'function') || t.field(n, 'name') || t.field(n, 'method') || t.field(n, 'command_name') || (t.type(n) === 'explicit_constructor_invocation' ? 0 : (t.named(n)[0] ?? 0))
    const name = this.last(called)
    const text = t.text(name)
    const object = this.objectOf(n, called)
    const args = shape.hasOverloads ? t.named(t.field(n, 'arguments')).length : undefined
    if (/^[\p{L}_][\p{L}\p{N}_?!-]*$/u.test(text)) {
      if (object !== undefined) {
        const of = object === 0 ? undefined : this.term(object, scope)
        this.refer('calls', { is: 'member', of: of ?? { is: 'free', name: '' }, name: text }, text, name, scope.by, false, args)
      } else {
        const { owner } = this
        const { by } = scope
        const local = scope.find(text, 'value')
        this.later.push(() => {
          let term: Term = local ?? { is: 'free', name: text }
          if (!local && shape.hasImplicitThis && owner !== undefined) {
            for (let at: number | undefined = owner; at !== undefined; at = this.facts.definitions[at]!.owner) {
              const own = this.facts.definitions.findIndex((d) => d.owner === at && d.name === text && d.kind !== 'field')
              // With overloads all of that name are asked, those of the classes above too.
              if (own >= 0) term = shape.hasOverloads ? { is: 'member', of: { is: 'one', of: { is: 'def', at } }, name: text } : { is: 'def', at: own }
              if (own >= 0) break
            }
            if (term.is === 'free' && this.facts.definitions[owner]!.bases) term = { is: 'member', of: { is: 'super', at: owner }, name: text }
          }
          this.refer('calls', term, text, name, by, false, args)
        })
      }
    }
    for (const c of t.named(n)) if (c !== called) this.visit(c, scope)
    if (called && !NAMES.has(t.type(called))) this.all(called, scope)
  }

  /** What stands before the name that is called; undefined for nothing, 0 for something that nobody can follow. */
  private objectOf(n: NodeAt, called: NodeAt): NodeAt | undefined {
    const { t } = this
    const own = t.field(n, 'object') || t.field(n, 'receiver') || t.field(n, 'scope')
    if (own) return own
    let at = called
    if (t.type(at) === 'generic_function') at = t.field(at, 'function')
    if (['member_access_expression', 'field_expression', 'scoped_identifier', 'qualified_identifier', 'conditional_access_expression'].includes(t.type(at))) {
      const before = t.field(at, 'expression') || t.field(at, 'value') || t.field(at, 'argument') || t.field(at, 'path') || t.field(at, 'scope') || t.field(at, 'condition')
      return before || (/^(?:this|base)\b/.test(t.text(at)) ? at : 0)
    }
    return undefined
  }

  /** A field of the class around, where `row` is as good as `this.row`. */
  private fieldOf(name: string): Maybe {
    const { shape, facts } = this
    for (let owner = shape.hasImplicitThis ? this.owner : undefined; owner !== undefined; owner = facts.definitions[owner]!.owner) {
      const at = facts.definitions.findIndex((d) => d.owner === owner && d.name === name && d.kind === 'field')
      if (at >= 0) return { is: 'def', at }
    }
    return undefined
  }

  private term(n: NodeAt, scope: Scope): Maybe {
    const { t, shape } = this
    if (!n) return undefined
    const type = t.type(n)
    const text = t.text(n)
    if (shape.self.has(text)) return this.selfOf ?? (this.owner === undefined ? undefined : { is: 'one', of: { is: 'def', at: this.owner } })
    if (['super', 'base', 'parent'].includes(text)) return this.owner === undefined ? undefined : { is: 'super', at: this.owner }
    if (/literal$|^(?:string|integer|float|number|true|false|null|nil)$/.test(type)) return { is: 'outside' }
    if (shape.makes?.has(type)) return this.one(this.last(t.field(n, 'type') || t.field(n, 'name') || (t.named(n)[0] ?? 0)), scope)
    if (JOINED.has(type)) {
      const name = this.last(n)
      return scope.find(t.text(name), 'type') ?? { is: 'free', name: t.text(name) }
    }
    if (NAMES.has(type)) return scope.find(text, 'value') ?? this.fieldOf(text) ?? scope.find(text, 'type') ?? { is: 'free', name: text }
    if (type === 'parenthesized_expression') return this.term(t.named(n)[0] ?? 0, scope)
    if (type === 'argument') return this.term(t.named(n)[0] ?? 0, scope)
    if (shape.calls.has(type)) {
      const called = t.field(n, 'function') || t.field(n, 'name') || t.field(n, 'method')
      const object = this.objectOf(n, called)
      const name = t.text(this.last(called))
      if (object === undefined) return { is: 'call', of: scope.find(name, 'value') ?? { is: 'free', name } }
      const of = object ? this.term(object, scope) : undefined
      // Ruby makes one with `new`.
      if (of && name === 'new' && shape.constructors.includes('initialize')) return { is: 'one', of }
      return of && { is: 'call', of: { is: 'member', of, name } }
    }
    if (['field_access', 'member_access_expression', 'field_expression'].includes(type)) {
      const before = t.field(n, 'object') || t.field(n, 'expression') || t.field(n, 'value') || t.field(n, 'argument')
      const of = before ? this.term(before, scope) : /^this\b/.test(text) && this.owner !== undefined ? ({ is: 'one', of: { is: 'def', at: this.owner } } as Term) : undefined
      return of && { is: 'member', of, name: t.text(this.last(t.field(n, 'field') || t.field(n, 'name'))) }
    }
    return undefined
  }
}

const set = (text: string): ReadonlySet<string> => new Set(text.split(' '))
const unquoted = (text: string): string => text.replace(/^["'<]|["'>]$/g, '')

export const SHAPES: Record<string, Shape> = {
  java: {
    types: { class_declaration: 'class', interface_declaration: 'interface', enum_declaration: 'enum', record_declaration: 'class', annotation_type_declaration: 'interface' },
    functions: set('method_declaration constructor_declaration'),
    fields: set('field_declaration constant_declaration enum_constant'),
    declares: set('formal_parameter local_variable_declaration enhanced_for_statement resource catch_formal_parameter'),
    calls: set('method_invocation'),
    makes: set('object_creation_expression'),
    imports: set('import_declaration'),
    package: /^[ \t]*package[ \t]+([\w.]+)[ \t]*;/m,
    above: set('superclass super_interfaces extends_interfaces'),
    hasImplicitThis: true,
    self: set('this'),
    hasOverloads: true,
    constructors: [],
    importOf: (text) => {
      const [, isStatic, path = ''] = /^import\s+(static\s+)?([\w.]+)/.exec(text) ?? []
      if (path === '') return []
      const parts = path.split('.')
      return [text.includes('*') ? { from: path } : { from: isStatic ? parts.slice(0, -1).join('.') : path, name: parts.at(-1)! }]
    }
  },
  csharp: {
    types: { class_declaration: 'class', interface_declaration: 'interface', enum_declaration: 'enum', struct_declaration: 'class', record_declaration: 'class', namespace_declaration: 'namespace' },
    functions: set('method_declaration constructor_declaration local_function_statement'),
    fields: set('field_declaration property_declaration event_field_declaration enum_member_declaration'),
    declares: set('parameter local_declaration_statement foreach_statement catch_declaration'),
    calls: set('invocation_expression'),
    makes: set('object_creation_expression'),
    imports: set('using_directive'),
    package: /^[ \t]*namespace[ \t]+([\w.]+)/m,
    above: set('base_list'),
    hasImplicitThis: true,
    self: set('this'),
    hasOverloads: true,
    constructors: [],
    importOf: (text) => {
      const path = /^(?:global\s+)?using\s+(?:static\s+)?(?:\w+\s*=\s*)?([\w.]+)/.exec(text)?.[1]
      return path ? [{ from: path }] : []
    }
  },
  rust: {
    types: { struct_item: 'class', enum_item: 'enum', trait_item: 'interface', mod_item: 'namespace', union_item: 'class', type_item: 'type' },
    functions: set('function_item function_signature_item'),
    additions: set('impl_item'),
    fields: set('field_declaration enum_variant'),
    declares: set('parameter let_declaration'),
    calls: set('call_expression'),
    makes: set('struct_expression'),
    imports: set('use_declaration'),
    above: set('trait_bounds'),
    self: set('self Self'),
    constructors: [],
    importOf: (text) => rustUses(text.replace(/^(?:pub(?:\([^)]*\))?\s+)?use\s+/, '').replace(/;\s*$/, ''))
  },
  ruby: {
    types: { class: 'class', module: 'namespace' },
    functions: set('method singleton_method'),
    declares: set(''),
    calls: set('call'),
    imports: set(''),
    above: set('superclass'),
    hasImplicitThis: true,
    self: set('self'),
    constructors: ['initialize'],
    importOf: () => []
  },
  php: {
    types: { class_declaration: 'class', interface_declaration: 'interface', trait_declaration: 'class', enum_declaration: 'enum' },
    functions: set('function_definition method_declaration'),
    fields: set('property_declaration const_declaration'),
    declares: set('simple_parameter property_promotion_parameter'),
    calls: set('function_call_expression member_call_expression nullsafe_member_call_expression scoped_call_expression'),
    makes: set('object_creation_expression'),
    imports: set('namespace_use_declaration'),
    package: /^[ \t]*namespace[ \t]+([\w\\]+)/m,
    above: set('base_clause class_interface_clause'),
    self: set('$this self static'),
    constructors: ['__construct'],
    importOf: (text) =>
      text.replace(/^use\s+(?:function\s+|const\s+)?/, '').replace(/;\s*$/, '').split(',').flatMap((one) => {
        const [, path = '', as] = /^\s*\\?([\w\\]+)(?:\s+as\s+(\w+))?\s*$/.exec(one) ?? []
        return path ? [{ from: path.replaceAll('\\', '.'), name: path.split('\\').at(-1)!, ...(as && { as }) }] : []
      })
  },
  cpp: {
    types: { class_specifier: 'class', struct_specifier: 'class', union_specifier: 'class', enum_specifier: 'enum', namespace_definition: 'namespace' },
    functions: set('function_definition'),
    fields: set('field_declaration declaration'),
    declares: set('parameter_declaration declaration optional_parameter_declaration for_range_loop'),
    calls: set('call_expression'),
    makes: set('new_expression'),
    imports: set('preproc_include'),
    above: set('base_class_clause'),
    hasImplicitThis: true,
    self: set('this'),
    hasOverloads: true,
    constructors: [],
    importOf: (text) => {
      const path = /#\s*include\s+("[^"]+"|<[^>]+>)/.exec(text)?.[1]
      return path ? [{ from: unquoted(path) }] : []
    }
  },
  shell: {
    types: {},
    functions: set('function_definition function_statement'),
    declares: set(''),
    calls: set('command'),
    imports: set(''),
    above: set(''),
    self: set(''),
    constructors: [],
    importOf: () => []
  }
}

/** `a::{b, c as d, e::*}` */
function rustUses(text: string): Array<{ from: string; name?: string; as?: string }> {
  const open = text.indexOf('{')
  if (open >= 0 && text.trimEnd().endsWith('}')) {
    const before = text.slice(0, open).replace(/::\s*$/, '')
    const parts: string[] = []
    let [depth, from] = [0, open + 1]
    for (let i = open + 1; i < text.length; i++) {
      if (text[i] === '{') depth++
      else if ((text[i] === ',' && depth === 0) || i === text.trimEnd().length - 1) {
        parts.push(text.slice(from, i))
        from = i + 1
      } else if (text[i] === '}') depth--
    }
    return parts.flatMap((p) => (p.trim() === '' ? [] : p.trim() === 'self' ? rustUses(before) : rustUses(`${before}::${p.trim()}`)))
  }
  const [path = '', as] = text.trim().split(/\s+as\s+/)
  const names = path.split('::').map((x) => x.trim()).filter(Boolean)
  if (names.at(-1) === '*') return [{ from: names.slice(0, -1).join('.') }]
  return names.length === 0 ? [] : [{ from: names.join('.'), name: names.at(-1)!, ...(as && { as }) }]
}

export function readCommon(t: FlatTree, language: string): FileFacts {
  const facts = new Reader(t, language, SHAPES[language]!).read()
  // These two take in files with a command like any other.
  const taken = language === 'ruby' ? /^[ \t]*require_relative[ (]+["']([^"'\n]+)["']/gm : language === 'shell' ? /^[ \t]*(?:source|\.)[ \t]+["']?(?:\$\{?\w+\}?\/|\$\([^)]*\)\/|\.\/)?([\w./-]+)["']?/gm : undefined
  for (const m of taken ? t.source.matchAll(taken) : []) facts.imports.push({ from: m[1]!, name: '*', line: t.line(m.index + m[0].length - 1) })
  return facts
}

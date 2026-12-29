// TypeScript and JavaScript: what a file defines, refers to, takes in and gives on.
import type { FileFacts, FunctionTerm, RawDefinition, Term } from '../facts'
import { type FlatTree, type NodeAt, ROOT } from './flatTree'
import { Collector, heldBy, keyOf, kindsOf, Scope } from './scope'

type Maybe = Term | undefined

const OUTSIDE: Term = { is: 'outside' }
const FUNCTIONS: ReadonlySet<string> = new Set(['arrow_function', 'function_expression', 'function', 'generator_function'])
const CLASSES: ReadonlySet<string> = new Set(['class_declaration', 'abstract_class_declaration', 'class'])
const LITERALS: ReadonlySet<string> = new Set(['string', 'number', 'template_string', 'regex', 'true', 'false', 'null', 'undefined'])
/** With one of these around it, it is the same value. */
const WRAPPERS: ReadonlySet<string> = new Set(['parenthesized_expression', 'non_null_expression'])
/** A type of one of these is what it is made of. */
const SAME_TYPE: ReadonlySet<string> = new Set(['Partial', 'Required', 'Readonly', 'NonNullable', 'Omit', 'Pick', 'NoInfer', 'Awaited', 'Extract', 'Exclude'])
/** These put something into a list. */
const PUTS_IN: ReadonlySet<string> = new Set(['push', 'unshift', 'splice', 'add'])
const LISTS: ReadonlySet<string> = new Set(['Array', 'ReadonlyArray', 'Set', 'ReadonlySet', 'Iterable', 'IterableIterator', 'Iterator', 'Generator', 'ArrayLike', 'WeakSet', 'AsyncIterable', 'AsyncGenerator', 'AsyncIterableIterator'])
const MAPS: ReadonlySet<string> = new Set(['Map', 'ReadonlyMap', 'WeakMap'])

const functionTerm = (takes: Maybe[], gives: Maybe, params: string[], hasRest: boolean): FunctionTerm => ({ is: 'function', ...(takes.length > 0 && { takes }), ...(gives && { gives }), ...(params.length > 0 && { params }), ...(hasRest && { hasRest }) })

class Reader extends Collector {
  private readonly root = new Scope(undefined, undefined, true)
  private readonly terms = new Map<NodeAt, Maybe>()
  /** The class of `this`, or its instance; and whether we are in one at all. */
  private self: Maybe
  /** For a function without a type: what its returns give. */
  private returns: Maybe[] | undefined

  read(): FileFacts {
    this.block(ROOT, this.root)
    this.settle()
    this.collectErrors()
    return this.facts
  }

  /** What a variable was given after its first value, where nobody wrote its type: it holds one of them. */
  private readonly given = new Map<string, { term: Term; values: Maybe[] }>()
  private readonly typed = new Set<string>()
  private readonly keyOf = (term: Term): string => (term.is === 'local' || term.is === 'def' ? `${term.is} ${term.at}` : '')
  private settle(): void {
    const { locals, definitions } = this.facts
    this.fillLists()
    for (const [key, { term, values }] of this.given) {
      if (this.typed.has(key)) continue
      if (term.is === 'local') locals[term.at] = this.either([locals[term.at] ?? OUTSIDE, ...values])
      else if (term.is === 'def' && definitions[term.at]!.value) {
        const held = this.either([definitions[term.at]!.value, ...values])
        if (held) definitions[term.at]!.value = held
      }
    }
    this.finishLocals()
  }

  /** Something else is put into a variable, in whatever form: it holds one of all of them then, wherever it is read. */
  private setAgain(name: string, value: Maybe, scope: Scope): void {
    const { facts } = this
    let holder = scope.find(name, 'value')
    // Behind an `instanceof` it has a term of its own, and is still that variable.
    while (holder && this.behind.has(holder)) holder = this.behind.get(holder)
    if (holder?.is !== 'local' && holder?.is !== 'def') return
    const key = this.keyOf(holder)
    const all = this.given.get(key) ?? { term: holder, values: [] }
    this.given.set(key, all)
    all.values.push(value)
    // A `let` without a value has only what it gets here.
    if (holder.is === 'local' && (all.values.length > 1 || (facts.locals[holder.at] !== undefined && facts.locals[holder.at]!.is !== 'outside'))) for (const x of all.values.length === 2 ? all.values : [value]) this.could(holder, x)
    if (holder.is === 'def' && value?.is !== 'outside' && facts.definitions[holder.at]!.kind === 'function') (facts.replaces ??= []).push({ of: holder, ...(value && { by: value }) })
  }
  private readonly behind = new Map<Term, Term>()

  /** What stands on the left of a `=`, of an `of`: a name, a member, or several of them in `[a, b]` and `{ a, b: c }`. */
  private give(target: NodeAt, value: Maybe, scope: Scope): void {
    const { t, facts } = this
    const n = this.unwrap(target)
    switch (t.type(n)) {
      case 'identifier':
      case 'shorthand_property_identifier_pattern':
        this.setAgain(t.text(n), value, scope)
        break
      case 'member_expression': {
        // `Client.prototype.send = fake`
        if (value?.is === 'outside') break
        const object = t.field(n, 'object')
        const isProto = t.type(object) === 'member_expression' && t.text(t.field(object, 'property')) === 'prototype'
        const of = this.term(isProto ? t.field(object, 'object') : object, scope)
        if (of) (facts.replaces ??= []).push({ of: { is: 'member', of, name: t.text(t.field(n, 'property')) }, ...(value && { by: value }) })
        break
      }
      case 'subscript_expression':
        this.putIn(t.field(n, 'object'), value, scope)
        break
      case 'assignment_pattern':
      case 'object_assignment_pattern':
        this.give(t.field(n, 'left'), value, scope)
        this.give(t.field(n, 'left'), this.term(t.field(n, 'right'), scope), scope)
        break
      case 'array_pattern': {
        let at = 0
        for (let c = t.first(n); c; c = t.next(c)) {
          if (t.type(c) === ',') at++
          else if (t.isNamed(c)) this.give(t.type(c) === 'rest_pattern' ? (t.named(c)[0] ?? 0) : c, value && (t.type(c) === 'rest_pattern' ? value : { is: 'item', of: value, at }), scope)
        }
        break
      }
      case 'object_pattern':
        for (const c of t.named(n)) {
          const type = t.type(c)
          const key = type === 'pair_pattern' ? t.field(c, 'key') : type === 'object_assignment_pattern' ? t.field(c, 'left') : c
          const member: Maybe = value && type !== 'rest_pattern' && t.type(key) !== 'computed_property_name' ? { is: 'member', of: value, name: this.keyText(key) } : undefined
          this.give(type === 'pair_pattern' ? t.field(c, 'value') : type === 'rest_pattern' ? (t.named(c)[0] ?? 0) : c, member, scope)
        }
    }
  }

  /** `all.push(x)`, `all[i] = x`: by the variable, what else is in the list that it was made with. */
  private readonly added = new Map<string, Maybe[]>()
  private putIn(holder: NodeAt, value: Maybe, scope: Scope): void {
    const term = this.term(holder, scope)
    const key = term?.is === 'local' || term?.is === 'def' ? this.keyOf(term) : ''
    if (key !== '') this.added.set(key, [...(this.added.get(key) ?? []), value])
  }
  private fillLists(): void {
    const { locals, definitions } = this.facts
    for (const [key, values] of [...this.added]) for (const other of heldBy(key, locals)) if (other !== key) this.added.set(other, [...(this.added.get(other) ?? []), ...values])
    for (const [key, values] of this.added) {
      if (this.typed.has(key)) continue
      const [is, at] = key.split(' ') as ['local' | 'def', string]
      const value = is === 'local' ? locals[Number(at)] : definitions[Number(at)]!.value
      const of = value?.is === 'tuple' ? value.of : value?.is === 'list' ? [value.of] : undefined
      if (!of) continue
      const list: Term = { is: 'list', of: { is: 'either', of: kindsOf([...of, ...values]) } }
      if (is === 'local') locals[Number(at)] = list
      else definitions[Number(at)]!.value = list
    }
  }

  // ---- What a condition says of a name ----

  /** `x instanceof Client`, `isClient(x)`: the names in it, and what each can be. `isCertain`: when all of the condition is true, it is that. */
  private guards(n: NodeAt, scope: Scope, isCertain = true): Array<{ subject: NodeAt; by: Term; isCertain: boolean }> {
    const { t } = this
    const type = t.type(n)
    if (type === 'parenthesized_expression') return this.guards(t.named(n)[0] ?? 0, scope, isCertain)
    if (type === 'unary_expression') return this.guards(t.field(n, 'argument'), scope, false)
    if (type === 'binary_expression') {
      const operator = t.text(t.field(n, 'operator'))
      const [left, right] = [t.field(n, 'left'), t.field(n, 'right')]
      if (operator === '&&' || operator === '||') return [left, right].flatMap((x) => this.guards(x, scope, isCertain && operator === '&&'))
      if (operator !== 'instanceof') return []
      const of = this.term(right, scope)
      return of ? [{ subject: this.unwrap(left), by: { is: 'one', of }, isCertain }] : []
    }
    if (type !== 'call_expression') return []
    const of = this.term(t.field(n, 'function'), scope)
    // Nothing is known of it yet: most functions say nothing of what they are given. One of the language never does.
    return of && of.is !== 'free' ? t.named(t.field(n, 'arguments')).slice(0, 2).map((a) => ({ subject: this.unwrap(a), by: { is: 'guards', of } as Term, isCertain: false })) : []
  }

  /** From here on each name that the condition asks about can also be what it asks for. */
  private guard(condition: NodeAt, scope: Scope): void {
    const { t } = this
    for (const { subject, by } of this.guards(condition, scope)) {
      const text = t.text(subject)
      if (t.type(subject) === 'member_expression' && /^[\w$.]+$/.test(text)) {
        this.hasPaths = true
        const before = this.saidOf(text, scope)
        if (!before.some((x) => keyOf(x) === keyOf(by))) scope.home.set(text, { value: { is: 'either', of: [...before, by] } })
      }
      if (t.type(subject) !== 'identifier') continue
      const before = scope.find(text, 'value')
      if (!before || (before.is !== 'local' && before.is !== 'def')) continue
      // A function or a class is none of another class.
      if (before.is === 'def' && !['variable', 'field'].includes(this.facts.definitions[before.at]!.kind)) continue
      const asked = this.asked.get(before) ?? { of: before, by: new Map<unknown, Term>() }
      if (asked.by.has(keyOf(by))) continue
      const now = { of: asked.of, by: new Map(asked.by).set(keyOf(by), by) }
      const both = this.local({ is: 'either', of: [now.of, ...now.by.values()] })
      this.asked.set(both, now)
      this.behind.set(both, now.of)
      scope.owner(text)?.set(text, { value: both })
    }
  }
  /** All that was asked of a name so far: it is one term, however often it is asked. */
  private readonly asked = new Map<Term, { of: Term; by: Map<unknown, Term> }>()
  private hasPaths = false
  /** What was asked of a path such as `this.client`, all in one row. */
  private saidOf(path: string, scope: Scope): Term[] {
    const said = scope.find(path, 'value')
    return said?.is === 'either' ? said.of.filter((x) => x !== undefined) : []
  }
  /** A scope in which the condition is true: `if (x instanceof Client) x.send()`. */
  private whenTrue(condition: NodeAt, scope: Scope): Scope {
    const { t } = this
    const inner = new Scope(scope, scope.by)
    for (const { subject, by, isCertain } of this.guards(condition, scope)) {
      const before = isCertain && t.type(subject) === 'identifier' ? scope.find(t.text(subject), 'value') : undefined
      if (!before) continue
      const local = this.local(by)
      this.behind.set(local, before)
      inner.set(t.text(subject), { value: local })
    }
    return inner
  }

  // ---- What is declared where ----

  /** Declares all names of a block first, as a function can be used above its line. Then reads it. */
  private block(n: NodeAt, scope: Scope): void {
    const { t } = this
    for (let c = t.first(n); c; c = t.next(c)) this.declare(c, scope)
    for (let c = t.first(n); c; c = t.next(c)) this.visit(c, scope)
  }

  private declare(n: NodeAt, scope: Scope, isExported = false): void {
    const { t } = this
    switch (t.type(n)) {
      case 'export_statement': {
        const inner = t.field(n, 'declaration')
        const isDefault = t.child(n, 'default') !== 0
        if (inner) {
          this.declare(inner, scope, true)
          if (isDefault) {
            const names = scope.own(t.text(t.field(inner, 'name')))
            if (names) this.facts.exports['default'] = { ...names }
          }
        } else if (isDefault) this.exportDefault(t.field(n, 'value'), scope)
        return
      }
      case 'ambient_declaration':
        for (let c = t.first(n); c; c = t.next(c)) this.declare(c, scope, isExported)
        return
      case 'expression_statement': {
        const inner = t.child(n, 'internal_module')
        if (inner) this.declare(inner, scope, isExported)
        return
      }
      case 'function_declaration':
      case 'generator_function_declaration':
      case 'function_signature':
        this.declareFunction(n, scope, isExported)
        return
      case 'class_declaration':
      case 'abstract_class_declaration': {
        const name = t.field(n, 'name')
        if (name) this.declareClass(n, name, t.text(name), scope, isExported)
        return
      }
      case 'interface_declaration':
      case 'type_alias_declaration':
      case 'enum_declaration':
        this.declareType(n, scope, isExported)
        return
      case 'internal_module':
      case 'module': {
        const name = t.field(n, 'name')
        if (name && t.type(name) === 'identifier') {
          const at = this.define('namespace', t.text(name), n, name, scope.by, t.start(t.field(n, 'body') || n), isExported ? { isExported } : {})
          const before = scope.own(t.text(name))?.value
          // A class or a function of the same name stays what the name means, and has the names of the namespace too.
          if (before?.is === 'def') (this.facts.definitions[before.at]!.spaces ??= []).push(at)
          else this.name(scope, t.text(name), { value: { is: 'def', at }, type: { is: 'def', at } }, isExported)
          this.known.set(n, at)
        }
        return
      }
      case 'lexical_declaration':
      case 'variable_declaration':
        for (const d of t.children(n)) if (t.type(d) === 'variable_declarator') this.declareVariable(d, t.type(n) === 'variable_declaration' ? scope.home : scope, isExported)
        return
      case 'import_statement':
        this.declareImport(n, scope)
    }
  }

  /** The definition that a node makes, once it is declared. */
  private readonly known = new Map<NodeAt, number>()

  private name(scope: Scope, name: string, names: { value?: Maybe; type?: Maybe }, isExported: boolean): void {
    scope.set(name, names)
    if (isExported && scope === this.root) this.facts.exports[name] = { ...this.facts.exports[name], ...names } as FileFacts['exports'][string]
  }

  private exportDefault(value: NodeAt, scope: Scope): void {
    const { t } = this
    if (!value) return
    if (FUNCTIONS.has(t.type(value)) || CLASSES.has(t.type(value))) {
      const name = t.field(value, 'name')
      const at = CLASSES.has(t.type(value))
        ? this.declareClass(value, name || value, name ? t.text(name) : 'default', scope, true, false)
        : this.defineFunction(value, name || value, name ? t.text(name) : 'default', scope, 'function', true)
      this.facts.exports['default'] = { value: { is: 'def', at }, type: { is: 'def', at } }
    } else this.pending.push(() => (this.facts.exports['default'] = { value: this.term(value, scope), type: this.typeNamed(t.text(value), scope) }))
  }
  /** What can be said only once all names of the file are declared. */
  private readonly pending: Array<() => void> = []

  private declareFunction(n: NodeAt, scope: Scope, isExported: boolean): void {
    const { t } = this
    const name = t.field(n, 'name')
    if (!name) return
    const before = scope.own(t.text(name))?.value
    // Overloads are one function, from the first of them to the end of the one with the body.
    if (before?.is === 'def' && this.facts.definitions[before.at]!.kind === 'function') {
      this.facts.definitions[before.at]!.end = t.line(t.end(n) - 1)
      this.known.set(n, before.at)
      return
    }
    const at = this.defineFunction(n, name, t.text(name), scope, 'function', isExported)
    this.name(scope, t.text(name), { value: { is: 'def', at } }, isExported)
  }

  private defineFunction(n: NodeAt, name: NodeAt, text: string, scope: Scope, kind: RawDefinition['kind'], isExported: boolean, owner = scope.by, whole = n): number {
    const body = this.t.field(n, 'body')
    const at = this.define(kind, text, whole, name, owner, body ? this.t.start(body) : this.t.end(whole), isExported ? { isExported } : {})
    this.known.set(n, at)
    return at
  }

  private declareClass(n: NodeAt, name: NodeAt, text: string, scope: Scope, isExported: boolean, isNamed = true, whole = n): number {
    const { t } = this
    const body = t.field(n, 'body')
    const at = this.define('class', text, whole, name, scope.by, body ? t.start(body) : t.end(n), isExported ? { isExported } : {})
    this.known.set(n, at)
    if (isNamed) this.name(scope, text, { value: { is: 'def', at }, type: { is: 'def', at } }, isExported)
    for (const m of t.children(body)) this.declareMember(m, at)
    return at
  }

  /** A method or a field of a class. */
  private declareMember(m: NodeAt, owner: number): void {
    const { t } = this
    const type = t.type(m)
    if (!['method_definition', 'method_signature', 'abstract_method_signature', 'public_field_definition', 'field_definition'].includes(type)) return
    const name = t.field(m, 'name') || t.field(m, 'property')
    if (!name || t.type(name) === 'computed_property_name') return
    const text = this.keyText(name)
    const isStatic = t.child(m, 'static') !== 0
    const more: Partial<RawDefinition> = { ...(isStatic && { isStatic: true as const }), ...(t.child(m, 'get') !== 0 && { isGetter: true as const }) }
    if (type === 'public_field_definition' || type === 'field_definition') {
      const value = t.field(m, 'value')
      const isFunction = value !== 0 && FUNCTIONS.has(t.type(value))
      const body = isFunction ? t.field(value, 'body') : 0
      const at = this.define(isFunction ? 'method' : 'field', text, m, name, owner, body ? t.start(body) : t.end(m), more)
      this.known.set(isFunction ? value : m, at)
      if (isFunction) this.known.set(m, at)
      return
    }
    const same = this.facts.definitions.findLastIndex((d) => d.owner === owner && d.name === text)
    const before = this.facts.definitions[same]
    // Overloads, and a setter beside its getter.
    if (before && before.kind !== 'field' && Boolean(before.isStatic) === isStatic) {
      before.end = Math.max(before.end, t.line(t.end(m) - 1))
      this.known.set(m, same)
      return
    }
    this.known.set(m, this.define(text === 'constructor' ? 'constructor' : 'method', text, m, name, owner, t.start(t.field(m, 'body')) || t.end(m), more))
  }

  private keyText(name: NodeAt): string {
    const text = this.t.text(name)
    return /^['"]/.test(text) ? text.slice(1, -1) : text
  }

  private declareType(n: NodeAt, scope: Scope, isExported: boolean): void {
    const { t } = this
    const name = t.field(n, 'name')
    if (!name) return
    const text = t.text(name)
    const type = t.type(n)
    const kind = type === 'interface_declaration' ? 'interface' : type === 'enum_declaration' ? 'enum' : 'type'
    const before = scope.own(text)?.type
    // An interface that is written twice is one.
    let at = before?.is === 'def' && kind === 'interface' && ['interface', 'class'].includes(this.facts.definitions[before.at]!.kind) ? before.at : -1
    if (at < 0) {
      at = this.define(kind, text, n, name, scope.by, t.start(t.field(n, 'body')) || t.end(n), isExported ? { isExported } : {})
      const own: Term = { is: 'def', at }
      this.name(scope, text, kind === 'enum' ? { value: own, type: own } : { type: own }, isExported)
    }
    this.known.set(n, at)
    if (kind === 'enum') {
      for (const m of t.named(t.field(n, 'body'))) {
        const key = t.type(m) === 'enum_assignment' ? t.field(m, 'name') : m
        this.define('field', this.keyText(key), m, key, at, t.end(m), { isStatic: true, value: OUTSIDE })
      }
    } else this.declareMembers(kind === 'interface' ? t.field(n, 'body') : t.field(n, 'value'), at)
  }

  /** The methods and fields that a type names: of an interface, of `{ … }`, and of what is joined with `&`. */
  private declareMembers(n: NodeAt, owner: number): void {
    const { t } = this
    if (['intersection_type', 'parenthesized_type'].includes(t.type(n))) for (const c of t.named(n)) this.declareMembers(c, owner)
    if (!['interface_body', 'object_type'].includes(t.type(n))) return
    for (const m of t.named(n)) {
      const name = t.field(m, 'name')
      if (!name || !['method_signature', 'property_signature'].includes(t.type(m)) || t.type(name) === 'computed_property_name') continue
      const text = this.keyText(name)
      const isMethod = t.type(m) === 'method_signature'
      const same = isMethod ? this.facts.definitions.findLastIndex((d) => d.owner === owner && d.name === text) : -1
      this.known.set(m, same >= 0 ? same : this.define(isMethod ? 'method' : 'field', text, m, name, owner, t.end(m)))
    }
  }

  private declareVariable(d: NodeAt, scope: Scope, isExported: boolean): void {
    const { t } = this
    const [name, value] = [t.field(d, 'name'), this.unwrap(t.field(d, 'value'))]
    if (!name) return
    if (t.type(name) !== 'identifier') {
      this.declarePattern(name, scope, isExported)
      return
    }
    const text = t.text(name)
    const kind = value ? t.type(value) : ''
    if (FUNCTIONS.has(kind)) {
      const at = this.defineFunction(value, name, text, scope, 'function', isExported, scope.by, d)
      this.name(scope, text, { value: { is: 'def', at } }, isExported)
    } else if (kind === 'class') {
      this.declareClass(value, name, text, scope, isExported, true, d)
    } else if (scope === this.root || (scope.by !== undefined && this.facts.definitions[scope.by]!.kind === 'namespace')) {
      const at = this.define('variable', text, d, name, scope.by, Math.min(t.end(d), t.start(name) + 160), isExported ? { isExported } : {})
      this.known.set(d, at)
      this.name(scope, text, { value: { is: 'def', at } }, isExported)
    } else {
      const local = this.local(undefined)
      scope.set(text, { value: local })
      this.locals.set(d, local)
    }
  }
  private readonly locals = new Map<NodeAt, Term>()

  /** The names in `{ a, b: c, ...rest }` or `[a, b]`: locals, whose values are said once the whole of it is known (`fill`). */
  private declarePattern(n: NodeAt, scope: Scope, isExported = false): void {
    const { t } = this
    const type = t.type(n)
    if (type === 'identifier' || type === 'shorthand_property_identifier_pattern') {
      const local = this.local(undefined)
      this.locals.set(n, local)
      this.name(scope, t.text(n), { value: local }, isExported)
    } else if (type === 'pair_pattern') this.declarePattern(t.field(n, 'value'), scope, isExported)
    else if (type === 'assignment_pattern' || type === 'object_assignment_pattern') this.declarePattern(t.field(n, 'left'), scope, isExported)
    else if (type === 'object_pattern' || type === 'array_pattern' || type === 'rest_pattern') for (const c of t.named(n)) this.declarePattern(c, scope, isExported)
  }

  private fill(n: NodeAt, value: Maybe, scope: Scope): void {
    const { t } = this
    const type = t.type(n)
    const local = this.locals.get(n)
    if (local?.is === 'local') this.facts.locals[local.at] = value
    else if (type === 'assignment_pattern' || type === 'object_assignment_pattern') {
      const initial = this.term(t.field(n, 'right'), scope)
      this.fill(t.field(n, 'left'), value ?? initial, scope)
      // It is that only when nothing else is given.
      if (initial && initial.is !== 'outside') this.could(this.locals.get(t.field(n, 'left')), initial)
      this.visit(t.field(n, 'right'), scope)
    } else if (type === 'object_pattern') {
      for (const c of t.named(n)) {
        const key = t.type(c) === 'pair_pattern' ? t.field(c, 'key') : t.type(c) === 'object_assignment_pattern' ? t.field(c, 'left') : c
        const isRest = t.type(c) === 'rest_pattern'
        const inner = isRest ? value : value && t.type(key) !== 'computed_property_name' ? ({ is: 'member', of: value, name: this.keyText(key) } as Term) : undefined
        if (inner && !isRest) this.refer('uses', inner, this.keyText(key), key, scope.by, true)
        this.fill(t.type(c) === 'pair_pattern' ? t.field(c, 'value') : isRest ? (t.named(c)[0] ?? 0) : c, inner, scope)
      }
    } else if (type === 'array_pattern') {
      let at = 0
      for (let c = t.first(n); c; c = t.next(c)) {
        if (t.type(c) === ',') at++
        else if (t.isNamed(c)) {
          const isRest = t.type(c) === 'rest_pattern'
          this.fill(isRest ? (t.named(c)[0] ?? 0) : c, isRest ? value : value && { is: 'item', of: value, at }, scope)
        }
      }
    }
  }

  private declareImport(n: NodeAt, scope: Scope): void {
    const { t } = this
    const source = t.field(n, 'source')
    const from = source ? this.keyText(source) : ''
    const clause = t.child(n, 'import_clause')
    const take = (local: NodeAt, name: string): void => {
      const at = this.import(from, name, local)
      scope.set(t.text(local), { value: { is: 'import', at }, type: { is: 'import', at, space: 'type' } })
    }
    if (!clause) {
      const required = t.child(n, 'import_require_clause')
      const inner = required ? t.field(required, 'source') : 0
      if (inner) {
        const at = this.import(this.keyText(inner), '*', inner)
        scope.set(t.text(t.child(required, 'identifier')), { value: { is: 'import', at }, type: { is: 'import', at, space: 'type' } })
      } else if (from) this.import(from, undefined, source)
      return
    }
    for (const c of t.named(clause)) {
      if (t.type(c) === 'identifier') take(c, 'default')
      else if (t.type(c) === 'namespace_import') take(t.child(c, 'identifier'), '*')
      else if (t.type(c) === 'named_imports') {
        for (const s of t.named(c)) {
          const name = t.field(s, 'name')
          const local = t.field(s, 'alias') || name
          take(local, this.keyText(name))
          this.refer('uses', { is: 'import', at: this.facts.imports.length - 1 }, this.keyText(name), name, undefined, true)
        }
      }
    }
    if (t.named(clause).every((c) => t.type(c) === 'named_imports' && t.named(c).length === 0)) this.import(from, undefined, source)
  }

  // ---- Reading ----

  private unwrap(n: NodeAt): NodeAt {
    const { t } = this
    while (n && (WRAPPERS.has(t.type(n)) || t.type(n) === 'satisfies_expression' || t.type(n) === 'as_expression')) {
      const inner = t.named(n)[0]
      if (!inner) break
      n = inner
    }
    return n
  }

  private all(n: NodeAt, scope: Scope): void {
    for (let c = this.t.first(n); c; c = this.t.next(c)) this.visit(c, scope)
  }

  /** `expected`: the type that stands around it, for a function that is handed over. */
  private visit(n: NodeAt, scope: Scope, expected?: Term): void {
    // The word `class` has the same type as a class without a name.
    if (!n || !this.t.isNamed(n)) return
    const { t } = this
    switch (t.type(n)) {
      case 'comment':
      case 'string':
      case 'number':
      case 'import_statement':
        return
      case 'program':
      case 'statement_block':
      case 'switch_body':
        this.block(n, new Scope(scope, scope.by))
        break
      case 'switch_case':
      case 'switch_default':
        for (let c = t.first(n); c; c = t.next(c)) this.declare(c, scope)
        this.all(n, scope)
        break
      case 'export_statement':
        this.visitExport(n, scope)
        break
      case 'function_declaration':
      case 'generator_function_declaration':
      case 'function_signature':
      case 'arrow_function':
      case 'function_expression':
      case 'function':
      case 'generator_function':
        this.visitFunction(n, scope, expected)
        break
      case 'class_declaration':
      case 'abstract_class_declaration':
      case 'class':
        this.visitClass(n, scope)
        break
      case 'interface_declaration':
      case 'type_alias_declaration':
        this.visitType(n, scope)
        break
      case 'enum_declaration':
        for (const m of t.named(t.field(n, 'body'))) if (t.type(m) === 'enum_assignment') this.visit(t.field(m, 'value'), scope)
        break
      case 'internal_module':
      case 'module': {
        const at = this.known.get(n)
        const inner = new Scope(scope, at ?? scope.by, true)
        this.block(t.field(n, 'body'), inner)
        // What it gives on can be reached by its name alone, and so it is a definition inside of it.
        break
      }
      case 'variable_declarator':
        this.visitVariable(n, scope)
        break
      case 'for_in_statement':
        this.visitLoop(n, scope)
        break
      case 'if_statement':
      case 'while_statement': {
        const condition = t.field(n, 'condition')
        this.visit(condition, scope)
        const inner = this.whenTrue(condition, scope)
        this.guard(condition, scope)
        this.visit(t.field(n, 'consequence') || t.field(n, 'body'), inner)
        this.visit(t.field(n, 'alternative'), scope)
        break
      }
      case 'binary_expression': {
        const [left, operator] = [t.field(n, 'left'), t.text(t.field(n, 'operator'))]
        this.visit(left, scope)
        const inner = operator === '&&' ? this.whenTrue(left, scope) : scope
        if (operator === '&&' || operator === '||') this.guard(left, scope)
        this.visit(t.field(n, 'right'), inner)
        break
      }
      case 'expression_statement':
        this.all(n, scope)
        // `assertClient(x)`
        if (t.type(t.named(n)[0] ?? 0) === 'call_expression') this.guard(t.named(n)[0]!, scope)
        break
      case 'for_statement': {
        const inner = new Scope(scope, scope.by)
        this.block(n, inner)
        break
      }
      case 'catch_clause': {
        const inner = new Scope(scope, scope.by)
        const parameter = t.field(n, 'parameter')
        if (parameter) this.declarePattern(parameter, inner)
        this.visit(t.field(n, 'body'), inner)
        break
      }
      case 'return_statement': {
        const value = t.named(n)[0]
        if (value) {
          this.returns?.push(this.term(value, scope))
          this.visit(value, scope, this.wanted)
        }
        break
      }
      case 'call_expression':
        this.visitCall(n, scope, t.field(n, 'function'))
        break
      case 'new_expression':
        this.visitCall(n, scope, t.field(n, 'constructor'))
        break
      case 'decorator': {
        const inner = t.named(n)[0] ?? 0
        if (t.type(inner) === 'call_expression') this.visit(inner, scope)
        else this.callee(inner, scope)
        break
      }
      case 'jsx_opening_element':
      case 'jsx_self_closing_element':
        this.visitElement(n, scope)
        break
      case 'jsx_closing_element': {
        // `</Box>` has the name once more, and whoever changes it has to change it here.
        const name = t.field(n, 'name')
        if (name && t.type(name) === 'identifier' && /^[A-Z_$]/.test(t.text(name))) this.use(name, scope)
        break
      }
      case 'member_expression': {
        const property = t.field(n, 'property')
        this.visit(t.field(n, 'object'), scope)
        const term = this.term(n, scope)
        if (term) this.refer('uses', term, t.text(property), property, scope.by, true)
        break
      }
      case 'identifier':
      case 'shorthand_property_identifier':
        this.use(n, scope)
        break
      case 'object':
        this.visitObject(n, scope, expected)
        break
      case 'array':
        for (const c of t.named(n)) this.visit(c, scope, expected && { is: 'item', of: expected })
        break
      case 'parenthesized_expression':
      case 'await_expression':
      case 'non_null_expression':
        for (const c of t.named(n)) this.visit(c, scope, expected)
        break
      case 'ternary_expression':
        this.visit(t.field(n, 'condition'), scope)
        this.visit(t.field(n, 'consequence'), this.whenTrue(t.field(n, 'condition'), scope), expected)
        this.guard(t.field(n, 'condition'), scope)
        this.visit(t.field(n, 'alternative'), scope, expected)
        break
      case 'as_expression':
      case 'satisfies_expression': {
        const [value, type] = t.named(n)
        if (value) this.visit(value, scope, type ? this.typeTerm(type, scope) : expected)
        if (type) this.visitTypes(type, scope)
        break
      }
      case 'assignment_expression':
        this.visitAssignment(n, scope)
        break
      case 'augmented_assignment_expression':
        // `f ??= two`
        this.visit(t.field(n, 'left'), scope)
        this.visit(t.field(n, 'right'), scope)
        this.give(t.field(n, 'left'), this.term(t.field(n, 'right'), scope), scope)
        break
      case 'type_annotation':
      case 'type_arguments':
      case 'type_parameters':
      case 'asserts_annotation':
      case 'type_predicate_annotation':
        this.visitTypes(n, scope)
        break
      case 'property_identifier':
      case 'labeled_statement':
        if (t.type(n) === 'labeled_statement') this.visit(t.field(n, 'body'), scope)
        break
      default:
        this.all(n, scope)
    }
  }

  private use(n: NodeAt, scope: Scope): void {
    const name = this.t.text(n)
    if (name === 'undefined') return
    const term = scope.find(name, 'value') ?? { is: 'free' as const, name }
    // Whatever was found out about it, it is that name that is used here.
    this.refer('uses', this.behind.get(term) ?? term, name, n, scope.by, true)
  }

  private visitExport(n: NodeAt, scope: Scope): void {
    const { t, facts } = this
    const source = t.field(n, 'source')
    const clause = t.child(n, 'export_clause')
    const inner = t.field(n, 'declaration')
    if (inner) this.visit(inner, scope)
    else if (source) {
      const from = this.keyText(source)
      const all = t.child(n, 'namespace_export')
      if (all) {
        const at = this.import(from, '*', source)
        const name = t.named(all)[0]
        if (name) facts.exports[this.keyText(name)] = { value: { is: 'import', at }, type: { is: 'import', at, space: 'type' } }
      } else if (clause) {
        for (const s of t.named(clause)) {
          const name = t.field(s, 'name')
          const at = this.import(from, this.keyText(name), name)
          facts.exports[this.keyText(t.field(s, 'alias') || name)] = { value: { is: 'import', at }, type: { is: 'import', at, space: 'type' } }
          this.refer('uses', { is: 'import', at }, this.keyText(name), name, undefined, true)
        }
      } else facts.passesOn.push(this.import(from, '*', source))
    } else if (clause) {
      for (const s of t.named(clause)) {
        const name = t.field(s, 'name')
        const text = t.text(name)
        const [value, type] = [scope.find(text, 'value'), scope.find(text, 'type')]
        facts.exports[this.keyText(t.field(s, 'alias') || name)] = { ...(value && { value }), ...(type && { type }) }
        for (const term of [value, type]) if (term?.is === 'def') facts.definitions[term.at]!.isExported = true
        const term = value ?? type
        if (term) this.refer('uses', term, text, name, undefined, true)
      }
    } else {
      const value = t.field(n, 'value')
      if (value) this.visit(value, scope)
      // `export = x`
      else for (const c of t.named(n)) {
        facts.exports['default'] = facts.exports['='] = { value: this.term(c, scope) } as FileFacts['exports'][string]
        this.visit(c, scope)
      }
    }
    for (const say of this.pending.splice(0)) say()
  }

  private wanted: Maybe

  private visitFunction(n: NodeAt, scope: Scope, expected?: Term): void {
    const { t, facts } = this
    const at = this.known.get(n)
    const inner = new Scope(scope, at ?? scope.by, true)
    if (at === undefined && t.type(n) !== 'arrow_function') {
      // A name that only it knows itself by.
      const name = t.field(n, 'name')
      if (name) inner.set(t.text(name), { value: this.local(undefined) })
    }
    const params = this.typeParameters(n, inner)
    const takes = this.parameters(n, inner, expected)
    const { hadRest } = this
    const type = t.field(n, 'return_type')
    if (type) this.visitTypes(type, inner)
    const declared = type ? this.typeTerm(type, inner) : undefined
    // `(c: A): c is B`, `asserts c is B`
    const says = t.type(type) === 'type_predicate_annotation' ? t.child(type, 'type_predicate') : t.type(type) === 'asserts_annotation' ? t.child(t.child(type, 'asserts'), 'type_predicate') : 0
    const guards = says ? this.typeTerm(t.field(says, 'type'), inner) : undefined
    if (at !== undefined && guards) facts.definitions[at]!.guards = guards
    const isAsync = t.child(n, 'async') !== 0
    const isGenerator = t.child(n, '*') !== 0
    const [self, returns, wanted] = [this.self, this.returns, this.wanted]
    if (!['arrow_function', 'method_definition'].includes(t.type(n))) this.self = undefined
    this.returns = []
    this.wanted = declared ? (isAsync ? { is: 'await', of: declared } : declared) : expected && { is: 'call', of: expected }
    const body = t.field(n, 'body')
    if (body && t.type(body) !== 'statement_block') {
      this.returns.push(this.term(body, inner))
      this.visit(body, inner, this.wanted)
    } else if (body) this.block(body, inner)
    const given = this.returns
    ;[this.self, this.returns, this.wanted] = [self, returns, wanted]

    let gives = declared
    if (!type && given.length > 0) {
      gives = given.length === 1 ? given[0] : { is: 'either', of: given }
      if (isAsync && gives) gives = { is: 'one', of: { is: 'free', name: 'Promise' }, types: [{ is: 'await', of: gives }] }
      if (isGenerator) gives = undefined
    }
    const term = functionTerm(takes, gives, params, hadRest)
    this.said.set(n, term)
    if (at !== undefined) this.sayFunction(facts.definitions[at]!, term, body !== 0)
  }
  private readonly overloaded = new Set<RawDefinition>()

  /** What it takes and gives, onto its definition. Of overloads all of them count, and the one with the body does not: nobody can call that one. */
  private sayFunction(own: RawDefinition, { takes, gives, params: named, hasRest }: FunctionTerm, isLast: boolean): void {
    const signature = { ...(takes && { takes }), ...(gives && { gives }), ...(named && { params: named }), ...(hasRest && { hasRest }) }
    if (this.overloaded.has(own)) {
      if (!isLast) (own.overloads ??= []).push(signature)
      return
    }
    if (!isLast) this.overloaded.add(own)
    // An interface that can be called has parameters of its own already.
    const params = [...(own.params ?? []), ...(named ?? [])]
    Object.assign(own, signature, params.length > 0 && { params })
  }
  /** Functions without a name, once they were read. */
  private readonly said = new Map<NodeAt, Term>()

  private typeParameters(n: NodeAt, scope: Scope): string[] {
    const { t } = this
    const list = t.field(n, 'type_parameters')
    if (!list) return []
    const names: string[] = []
    for (const p of t.named(list)) {
      const name = t.field(p, 'name') || (t.named(p)[0] ?? 0)
      if (!name) continue
      names.push(t.text(name))
      const constraint = t.child(p, 'constraint')
      scope.set(t.text(name), { type: { is: 'param', name: t.text(name) } })
      if (constraint) this.visitTypes(constraint, scope)
    }
    return names
  }

  /** The last parameter of those read last takes all that are left. */
  private hadRest = false
  private parameters(n: NodeAt, scope: Scope, expected?: Term): Maybe[] {
    const { t } = this
    this.hadRest = false
    const single = t.field(n, 'parameter')
    if (single) {
      this.declarePattern(single, scope)
      const value: Maybe = expected && { is: 'takes', of: expected, at: 0 }
      this.fill(single, value, scope)
      return [value]
    }
    const takes: Maybe[] = []
    const list = t.named(t.field(n, 'parameters')).filter((p) => t.type(p) !== 'decorator')
    // All names first: a default can use the one before it.
    const patterns = list.map((p) => (['required_parameter', 'optional_parameter'].includes(t.type(p)) ? t.field(p, 'pattern') || (t.named(p)[0] ?? 0) : p))
    for (const p of patterns) if (t.type(p) !== 'this') this.declarePattern(p, scope)
    let at = 0
    for (const [i, p] of list.entries()) {
      const pattern = patterns[i]!
      const annotation = t.field(p, 'type')
      if (annotation) this.visitTypes(annotation, scope)
      for (const c of t.children(p)) if (t.type(c) === 'decorator') this.visit(c, scope)
      if (t.type(pattern) === 'this') {
        if (annotation) this.self = this.typeTerm(annotation, scope)
        continue
      }
      const initial = t.field(p, 'value')
      const isRest = t.type(pattern) === 'rest_pattern'
      const value: Maybe = annotation ? this.typeTerm(annotation, scope) : expected ? { is: 'takes', of: expected, at } : initial ? this.term(initial, scope) : undefined
      takes.push(value)
      if (isRest) this.hadRest = true
      if (initial) this.visit(initial, scope, value)
      const own = isRest ? (t.named(pattern)[0] ?? 0) : pattern
      this.fill(own, value, scope)
      const local = annotation && t.type(own) === 'identifier' ? scope.find(t.text(own), 'value') : undefined
      if (local) this.typed.add(this.keyOf(local))
      const other = initial ? this.term(initial, scope) : undefined
      if (other && other.is !== 'outside') this.could(this.locals.get(pattern), other)
      // `constructor(private client: Client)` is a field too.
      if (t.child(p, 'accessibility_modifier', 'readonly', 'override_modifier') && t.type(pattern) === 'identifier' && this.owner !== undefined) {
        this.define('field', t.text(pattern), p, pattern, this.owner, t.end(p), value ? { value } : {})
      }
      at++
    }
    return takes
  }
  /** The class whose constructor is being read. */
  private owner: number | undefined

  private visitClass(n: NodeAt, scope: Scope): void {
    const { t, facts } = this
    // One without a name still has methods that call others.
    const at = this.known.get(n) ?? this.declareClass(n, t.field(n, 'name') || n, t.field(n, 'name') ? t.text(t.field(n, 'name')) : 'class', scope, false, false)
    const inner = new Scope(scope, at, true)
    const own = facts.definitions[at]!
    const params = this.typeParameters(n, inner)
    if (params.length > 0) own.params = params
    if (t.field(n, 'name')) inner.set(t.text(t.field(n, 'name')), { value: { is: 'def', at }, type: { is: 'def', at } })
    for (const c of t.children(n)) if (t.type(c) === 'decorator') this.visit(c, scope)
    const bases: Term[] = []
    const heritage = t.child(n, 'class_heritage')
    for (const clause of t.named(heritage)) {
      if (t.type(clause) === 'extends_clause') {
        const value = t.field(clause, 'value')
        const types = t.field(clause, 'type_arguments')
        const term = this.term(value, scope)
        if (term) {
          bases.push({ is: 'one', of: term, ...(types && { types: t.named(types).map((x) => this.typeTerm(x, inner)) }) })
          const name = t.type(value) === 'member_expression' ? t.field(value, 'property') : value
          if (['identifier', 'member_expression'].includes(t.type(value))) this.refer('extends', term, t.text(name), name, at)
          else this.visit(value, scope)
        }
        if (types) this.visitTypes(types, inner)
      } else if (t.type(clause) === 'implements_clause') {
        for (const type of t.named(clause)) this.base(type, inner, at, bases)
      } else {
        // JavaScript has the class itself there.
        const term = this.term(clause, scope)
        if (term) {
          bases.push({ is: 'one', of: term })
          this.refer('extends', term, t.text(clause).split('.').at(-1)!, t.type(clause) === 'member_expression' ? t.field(clause, 'property') : clause, at)
        }
      }
    }
    if (bases.length > 0) own.bases = bases
    const [self, owner] = [this.self, this.owner]
    const one: Term = { is: 'self', at }
    let marks: Term[] = []
    for (const m of t.named(t.field(n, 'body'))) {
      // They stand before the member that they are for, or in it.
      for (const c of t.type(m) === 'decorator' ? [m] : t.children(m).filter((x) => t.type(x) === 'decorator')) marks.push(...[this.term(t.named(c)[0] ?? 0, inner)].filter((x) => x !== undefined))
      const member = this.known.get(m)
      if (member !== undefined && marks.length > 0) facts.definitions[member]!.marks = marks
      if (t.type(m) !== 'decorator') marks = []
      this.self = t.child(m, 'static') ? { is: 'def', at } : one
      this.owner = at
      if (t.type(m) === 'public_field_definition' || t.type(m) === 'field_definition') this.visitField(m, inner)
      else if (['method_definition', 'method_signature', 'abstract_method_signature'].includes(t.type(m))) {
        for (const c of t.children(m)) if (t.type(c) === 'decorator') this.visit(c, inner)
        this.visitFunction(m, inner)
      } else this.visit(m, inner)
    }
    ;[this.self, this.owner] = [self, owner]
  }

  private visitField(m: NodeAt, scope: Scope): void {
    const { t, facts } = this
    const at = this.known.get(m)
    const [type, value] = [t.field(m, 'type'), t.field(m, 'value')]
    for (const c of t.children(m)) if (t.type(c) === 'decorator') this.visit(c, scope)
    if (type) this.visitTypes(type, scope)
    const declared = type ? this.typeTerm(type, scope) : undefined
    const inner = at === undefined ? scope : new Scope(scope, at)
    if (value) this.visit(value, inner, declared)
    if (at === undefined || facts.definitions[at]!.kind === 'method') return
    const held = declared ?? (value ? this.term(value, inner) : undefined)
    if (held) facts.definitions[at]!.value = held
  }

  private base(type: NodeAt, scope: Scope, at: number, bases: Term[]): void {
    const { t } = this
    const term = this.typeTerm(type, scope)
    if (term) bases.push(term)
    const generic = t.type(type) === 'generic_type'
    const named = generic ? t.field(type, 'name') : type
    const name = t.type(named) === 'nested_type_identifier' ? t.field(named, 'name') : named
    const target = term?.is === 'one' ? term.of : undefined
    if (target) this.refer('extends', target, t.text(name), name, at)
    if (generic) this.visitTypes(t.field(type, 'type_arguments'), scope)
  }

  private visitType(n: NodeAt, scope: Scope): void {
    const { t, facts } = this
    const at = this.known.get(n)
    if (at === undefined) return
    const inner = new Scope(scope, at)
    const own = facts.definitions[at]!
    const params = this.typeParameters(n, inner)
    if (params.length > 0) own.params ??= params
    if (t.type(n) === 'interface_declaration') {
      const bases = own.bases ?? []
      for (const type of t.named(t.child(n, 'extends_type_clause'))) this.base(type, inner, at, bases)
      if (bases.length > 0) own.bases = bases
      this.visitMembers(t.field(n, 'body'), inner)
    } else {
      const value = t.field(n, 'value')
      const held = this.typeTerm(value, inner, true)
      if (held) own.value = held
      this.visitMembers(value, inner)
    }
  }

  /** The types in it; and of its members what they hold. */
  private visitMembers(n: NodeAt, scope: Scope): void {
    const { t, facts } = this
    if (['intersection_type', 'parenthesized_type'].includes(t.type(n))) {
      for (const c of t.named(n)) this.visitMembers(c, scope)
      return
    }
    if (!['interface_body', 'object_type'].includes(t.type(n))) {
      this.visitTypes(n, scope)
      return
    }
    for (const m of t.named(n)) {
      const at = this.known.get(m)
      if (at === undefined) {
        this.visitTypes(m, scope)
        // An interface that can be called.
        const own = scope.by === undefined ? undefined : facts.definitions[scope.by]
        if (t.type(m) === 'call_signature' && own?.kind === 'interface') this.sayFunction(own, this.signatureTerm(m, scope), false)
        continue
      }
      if (t.type(m) === 'method_signature') {
        this.visitFunction(m, scope)
        continue
      }
      const type = t.field(m, 'type')
      if (!type) continue
      const inner = new Scope(scope, at)
      this.visitTypes(type, inner)
      const held = this.typeTerm(type, inner)
      if (held) facts.definitions[at]!.value = held
    }
  }

  private visitVariable(d: NodeAt, scope: Scope): void {
    const { t, facts } = this
    const [name, type, value] = [t.field(d, 'name'), t.field(d, 'type'), t.field(d, 'value')]
    if (type) this.visitTypes(type, scope)
    const declared = type ? this.typeTerm(type, scope) : undefined
    const at = this.known.get(d)
    const inner = at === undefined ? scope : new Scope(scope, at)
    if (value) this.visit(value, inner, declared)
    if (at !== undefined) this.membersOf(value, at)
    const held = declared ?? (value ? this.term(value, scope) : undefined)
    if (at !== undefined) {
      if (held) facts.definitions[at]!.value = held
      if (declared) this.typed.add(this.keyOf({ is: 'def', at }))
      return
    }
    const local = this.locals.get(d)
    if (local?.is === 'local') {
      if (held) facts.locals[local.at] = held
      if (declared) this.typed.add(this.keyOf(local))
    } else if (t.type(name) !== 'identifier') this.fill(name, held, scope)
  }

  /** Functions in an object that a name holds are its methods. */
  private membersOf(value: NodeAt, owner: number): void {
    const object = this.unwrap(value)
    if (this.t.type(object) !== 'object') return
    for (const [n, at] of this.known) if (this.objectOf.get(n) === object) this.facts.definitions[at]!.owner = owner
  }
  private readonly objectOf = new Map<NodeAt, NodeAt>()

  private visitObject(n: NodeAt, scope: Scope, expected?: Term): void {
    const { t } = this
    const members = t.named(n)
    const self = this.self
    // All first: one can call the other with `this`.
    for (const m of members) {
      const isMethod = t.type(m) === 'method_definition'
      const value = isMethod ? m : t.type(m) === 'pair' ? this.unwrap(t.field(m, 'value')) : 0
      const key = isMethod ? t.field(m, 'name') : t.field(m, 'key')
      if (!value || (!isMethod && !FUNCTIONS.has(t.type(value))) || !['property_identifier', 'string'].includes(t.type(key))) continue
      this.known.set(value, this.defineFunction(value, key, this.keyText(key), scope, 'method', false, scope.by, m))
      this.objectOf.set(value, n)
    }
    const own = members.some((m) => t.type(m) === 'method_definition') ? this.term(n, scope) : undefined
    for (const m of members) {
      const type = t.type(m)
      if (type === 'method_definition') {
        this.self = own
        const inner: Maybe = expected && { is: 'member', of: expected, name: this.keyText(t.field(m, 'name')) }
        const at = this.known.get(m)
        if (inner && at !== undefined) this.facts.definitions[at]!.fills = inner
        this.visitFunction(m, scope, inner)
        this.self = self
      } else if (type === 'pair') {
        const key = t.field(m, 'key')
        const isPlain = t.type(key) !== 'computed_property_name'
        if (!isPlain) this.visit(key, scope)
        const inner: Maybe = expected && isPlain ? { is: 'member', of: expected, name: this.keyText(key) } : undefined
        const at = this.known.get(this.unwrap(t.field(m, 'value')))
        if (inner && at !== undefined) this.facts.definitions[at]!.fills = inner
        else if (inner) this.refer('uses', inner, this.keyText(key), key, scope.by, true)
        this.visit(t.field(m, 'value'), scope, inner)
      } else if (type === 'shorthand_property_identifier') {
        this.use(m, scope)
        if (expected) this.refer('uses', { is: 'member', of: expected, name: t.text(m) }, t.text(m), m, scope.by, true)
      } else this.all(m, scope)
    }
  }

  private visitLoop(n: NodeAt, scope: Scope): void {
    const { t } = this
    const inner = new Scope(scope, scope.by)
    const [left, right] = [t.field(n, 'left'), t.field(n, 'right')]
    this.visit(right, scope)
    const from = t.field(n, 'operator') && t.text(t.field(n, 'operator')) === 'of' ? this.term(right, scope) : OUTSIDE
    const value: Maybe = from && (from.is === 'outside' ? from : { is: 'each', of: t.child(n, 'await') ? { is: 'await', of: from } : from })
    if (t.field(n, 'kind')) {
      this.declarePattern(left, inner)
      this.fill(left, value, inner)
    } else {
      this.visit(left, scope)
      this.give(left, value, scope)
    }
    this.visit(t.field(n, 'body'), inner)
  }

  /** The name that is called, made or drawn. */
  private callee(n: NodeAt, scope: Scope): void {
    const { t } = this
    const type = t.type(n)
    if (type === 'identifier') {
      const name = t.text(n)
      this.refer('calls', scope.find(name, 'value') ?? { is: 'free', name }, name, n, scope.by)
    } else if (type === 'member_expression') {
      const [object, property] = [t.field(n, 'object'), t.field(n, 'property')]
      this.visit(object, scope)
      const of = this.term(object, scope)
      this.refer('calls', of ? { is: 'member', of, name: t.text(property) } : { is: 'member', of: { is: 'free', name: '' }, name: t.text(property) }, t.text(property), property, scope.by)
    } else if (type === 'super') {
      if (this.owner !== undefined) this.refer('calls', { is: 'super', at: this.owner }, 'super', n, scope.by)
    } else if (WRAPPERS.has(type) && t.named(n)[0]) this.callee(t.named(n)[0]!, scope)
    else if (type === 'import') return
    else this.visit(n, scope)
  }

  private visitCall(n: NodeAt, scope: Scope, called: NodeAt): void {
    const { t } = this
    const args = t.field(n, 'arguments')
    const from = this.requires(n)
    if (from !== undefined) {
      const at = this.import(from, '*', called)
      this.taken.set(n, { is: 'import', at })
      return
    }
    this.callee(called, scope)
    // `all.push(x)`
    if (t.type(called) === 'member_expression' && PUTS_IN.has(t.text(t.field(called, 'property')))) {
      const given = t.named(args)
      for (const a of t.text(t.field(called, 'property')) === 'splice' ? given.slice(2) : given) {
        const of = this.term(t.type(a) === 'spread_element' ? (t.named(a)[0] ?? 0) : a, scope)
        this.putIn(t.field(called, 'object'), t.type(a) === 'spread_element' ? of && { is: 'item', of } : of, scope)
      }
    }
    const types = t.field(n, 'type_arguments')
    if (types) this.visitTypes(types, scope)
    if (t.type(args) !== 'arguments') {
      this.visit(args, scope)
      return
    }
    const of = this.term(called, scope)
    let at = 0
    const isNew = t.type(n) === 'new_expression'
    for (const a of t.named(args)) {
      if (t.type(a) === 'spread_element') this.all(a, scope)
      else this.visit(a, scope, of && { is: 'takes', of: isNew ? { is: 'member', of: { is: 'one', of }, name: 'constructor' } : of, at })
      at++
    }
  }

  /** `require('./x')` or `import('./x')`, with a plain text in it. */
  private requires(n: NodeAt): string | undefined {
    const { t } = this
    if (t.type(n) !== 'call_expression') return undefined
    const called = t.field(n, 'function')
    if (t.type(called) !== 'import' && !(t.type(called) === 'identifier' && t.text(called) === 'require')) return undefined
    const [first] = t.named(t.field(n, 'arguments'))
    return first && t.type(first) === 'string' ? this.keyText(first) : undefined
  }
  private readonly taken = new Map<NodeAt, Term>()

  private visitElement(n: NodeAt, scope: Scope): void {
    const { t } = this
    const name = t.field(n, 'name')
    const isOwn = name !== 0 && (t.type(name) === 'member_expression' || t.type(name) === 'nested_identifier' || /^[A-Z_$]/.test(t.text(name)))
    let props: Maybe
    if (isOwn) {
      const of = t.type(name) === 'identifier' ? scope.find(t.text(name), 'value') : this.term(name, scope)
      if (t.type(name) === 'identifier') this.callee(name, scope)
      else {
        const last = t.named(name).at(-1)!
        if (of) this.refer('calls', of, t.text(last), last, scope.by)
        this.visit(t.named(name)[0]!, scope)
      }
      props = of && { is: 'takes', of, at: 0 }
    }
    const types = t.field(n, 'type_arguments')
    if (types) this.visitTypes(types, scope)
    for (const a of t.named(n)) {
      if (a === name || a === types) continue
      if (t.type(a) !== 'jsx_attribute') {
        this.visit(a, scope)
        continue
      }
      const [key, value] = t.named(a)
      const inner: Maybe = props && key ? { is: 'member', of: props, name: t.text(key) } : undefined
      if (inner) this.refer('uses', inner, t.text(key!), key!, scope.by, true)
      if (value && t.type(value) === 'jsx_expression') for (const c of t.named(value)) this.visit(c, scope, inner)
      else if (value) this.visit(value, scope)
    }
  }

  private visitAssignment(n: NodeAt, scope: Scope): void {
    const { t, facts } = this
    const [left, right] = [t.field(n, 'left'), t.field(n, 'right')]
    const path = t.type(left) === 'member_expression' ? t.text(left) : ''
    const given = /^(?:module\.)?exports(?:\.([\w$]+))?$/.exec(path)
    const isFree = given !== null && !scope.find(path.split('.')[0]!, 'value')
    if (isFree && FUNCTIONS.has(t.type(right)) && scope === this.root) {
      const name = given[1] ?? (t.field(right, 'name') ? t.text(t.field(right, 'name')) : 'exports')
      this.defineFunction(right, t.field(left, 'property'), name, scope, 'function', true, undefined, n)
    }
    this.visit(left, scope)
    this.visit(right, scope, t.type(left) === 'member_expression' || t.type(left) === 'identifier' ? this.term(left, scope) : undefined)
    const known = this.known.get(right)
    const value: Maybe = known !== undefined ? { is: 'def', at: known } : this.term(right, scope)
    if (isFree && value) {
      if (given[1] !== undefined) facts.exports[given[1]] = { value }
      else {
        facts.exports['default'] = facts.exports['='] = { value }
        if (value.is === 'object') for (const [name, member] of value.members) if (member) facts.exports[name] = { value: member }
      }
    }
    if (!isFree) this.give(left, value, scope)
    // JavaScript: `this.client = new Client()` in a class makes a field.
    if (this.owner !== undefined && facts.language === 'javascript' && t.type(left) === 'member_expression' && t.type(t.field(left, 'object')) === 'this') {
      const property = t.field(left, 'property')
      const name = t.text(property)
      if (!facts.definitions.some((d) => d.owner === this.owner && d.name === name)) this.define('field', name, left, property, this.owner, t.end(left), value ? { value } : {})
    }
  }

  // ---- Values ----

  /** What an expression is, without a word on what it calls. */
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
    if (LITERALS.has(type)) return OUTSIDE
    switch (type) {
      case 'identifier':
      case 'shorthand_property_identifier':
        return scope.find(t.text(n), 'value') ?? { is: 'free', name: t.text(n) }
      case 'this':
        return this.self
      case 'super':
        return this.owner === undefined ? undefined : { is: 'super', at: this.owner }
      case 'member_expression': {
        const of = this.term(t.field(n, 'object'), scope)
        const plain: Maybe = of && { is: 'member', of, name: t.text(t.field(n, 'property')) }
        const others = this.hasPaths ? this.saidOf(t.text(n), scope) : []
        return others.length > 0 ? { is: 'either', of: [plain, ...others] } : plain
      }
      case 'nested_identifier': {
        const [first, ...rest] = t.named(n)
        let term = first ? this.term(first, scope) : undefined
        for (const c of rest) term = term && { is: 'member', of: term, name: t.text(c) }
        return term
      }
      case 'subscript_expression': {
        const of = this.term(t.field(n, 'object'), scope)
        const index = t.field(n, 'index')
        if (!of) return undefined
        if (t.type(index) === 'string') return { is: 'member', of, name: this.keyText(index) }
        return { is: 'item', of, ...(t.type(index) === 'number' && { at: Number(t.text(index)) }) }
      }
      case 'call_expression': {
        const taken = this.taken.get(n)
        if (taken) return t.type(t.field(n, 'function')) === 'import' ? { is: 'one', of: { is: 'free', name: 'Promise' }, types: [taken] } : taken
        const from = this.requires(n)
        if (from !== undefined) {
          this.taken.set(n, { is: 'import', at: this.import(from, '*', n) })
          return this.termOf(n, scope)
        }
        const of = this.term(t.field(n, 'function'), scope)
        if (!of) return undefined
        const types = t.field(n, 'type_arguments')
        const args = t.field(n, 'arguments')
        if (t.type(args) !== 'arguments') return { is: 'call', of }
        return { is: 'call', of, args: t.named(args).map((a) => (t.type(a) === 'spread_element' ? undefined : this.term(a, scope))), ...(types && { types: t.named(types).map((x) => this.typeTerm(x, scope)) }) }
      }
      case 'new_expression': {
        const of = this.term(t.field(n, 'constructor'), scope)
        const types = t.field(n, 'type_arguments')
        const args = t.named(t.field(n, 'arguments'))
        return of && { is: 'one', of, ...(args.length > 0 && { args: args.map((a) => (t.type(a) === 'spread_element' ? undefined : this.term(a, scope))) }), ...(types && { types: t.named(types).map((x) => this.typeTerm(x, scope)) }) }
      }
      case 'await_expression': {
        const of = this.term(t.named(n)[0] ?? 0, scope)
        return of && { is: 'await', of }
      }
      case 'parenthesized_expression':
      case 'non_null_expression':
        return this.term(t.named(n)[0] ?? 0, scope)
      case 'satisfies_expression':
        return this.term(t.named(n)[0] ?? 0, scope)
      case 'as_expression': {
        const [value, annotation] = t.named(n)
        // `as const` has no type beside it.
        return annotation ? this.typeTerm(annotation, scope) : this.term(value ?? 0, scope)
      }
      case 'type_assertion':
        return this.typeTerm(t.named(t.named(n)[0] ?? 0)[0] ?? 0, scope)
      case 'ternary_expression':
        return this.either([this.term(t.field(n, 'consequence'), scope), this.term(t.field(n, 'alternative'), scope)])
      case 'binary_expression': {
        const operator = t.text(t.field(n, 'operator'))
        if (operator === '??' || operator === '||') return this.either([this.term(t.field(n, 'left'), scope), this.term(t.field(n, 'right'), scope)])
        return operator === '&&' ? this.term(t.field(n, 'right'), scope) : OUTSIDE
      }
      case 'assignment_expression':
        return this.term(t.field(n, 'right'), scope)
      case 'unary_expression':
      case 'update_expression':
      case 'jsx_element':
      case 'jsx_self_closing_element':
        return OUTSIDE
      case 'array': {
        const items = t.named(n)
        const list = items.map((c) => {
          if (t.type(c) !== 'spread_element') return this.term(c, scope)
          const of = this.term(t.named(c)[0] ?? 0, scope)
          return of && ({ is: 'item', of } as Term)
        })
        // Short ones can be told apart by their places, as `const [a, b] = [x, y]`.
        return list.length > 0 && list.length <= 6 && !items.some((c) => t.type(c) === 'spread_element') ? { is: 'tuple', of: list } : { is: 'list', ...(list.length > 0 && { of: this.either(kindsOf(list)) ?? { is: 'free', name: '' } }) }
      }
      case 'object': {
        const members: Array<[string, Maybe]> = []
        const rest: Term[] = []
        const spread: Array<{ at: number; isMaybe?: true }> = []
        for (const m of t.named(n)) {
          const kind = t.type(m)
          if (kind === 'method_definition') {
            const at = this.known.get(m)
            members.push([this.keyText(t.field(m, 'name')), at === undefined ? undefined : { is: 'def', at }])
          } else if (kind === 'pair') {
            const value = t.field(m, 'value')
            const at = this.known.get(this.unwrap(value))
            members.push([this.keyText(t.field(m, 'key')), at === undefined ? this.term(value, scope) : { is: 'def', at }])
          } else if (kind === 'shorthand_property_identifier') members.push([t.text(m), this.term(m, scope)])
          else if (kind === 'spread_element') {
            const inner = this.unwrap(t.named(m)[0] ?? 0)
            const of = this.term(inner, scope)
            // Of something that nobody knows, any name could come from it.
            rest.push(of ?? { is: 'free', name: '' })
            spread.push({ at: members.length, ...(['binary_expression', 'ternary_expression'].includes(t.type(inner)) && { isMaybe: true as const }) })
          }
        }
        return { is: 'object', members, ...(rest.length > 0 && { rest, spread }) }
      }
      case 'class': {
        const at = this.known.get(n)
        return at === undefined ? undefined : { is: 'def', at }
      }
      default:
        if (!FUNCTIONS.has(type)) return undefined
        return this.known.has(n) ? { is: 'def', at: this.known.get(n)! } : (this.said.get(n) ?? this.functionLater(n, scope))
    }
  }

  /** A function that is asked for before it is read: its types alone. */
  private functionLater(n: NodeAt, scope: Scope): Term {
    const { t } = this
    const type = t.field(n, 'return_type')
    const body = t.field(n, 'body')
    if (type) return functionTerm([], this.typeTerm(type, scope), [], false)
    // `() => new Client()`: without names of its own, it can be looked at here.
    const isPlain = t.named(t.field(n, 'parameters')).length === 0 && !t.field(n, 'parameter')
    const gives = isPlain && t.type(body) !== 'statement_block' ? this.term(body, scope) : undefined
    const term = functionTerm([], gives, [], false)
    return term
  }

  private either(list: Maybe[]): Maybe {
    // null, undefined and '' say nothing of the other one.
    const rest = list.filter((x) => x?.is !== 'outside')
    return rest.length === 0 ? OUTSIDE : rest.length === 1 ? rest[0] : { is: 'either', of: rest }
  }

  // ---- Types ----

  private typeNamed(name: string, scope: Scope): Maybe {
    return scope.find(name, 'type')
  }

  /** What a value of this type is. `isOwn`: the members of it are definitions already, of the type that is being read. */
  private typeTerm(n: NodeAt, scope: Scope, isOwn = false): Maybe {
    const { t } = this
    if (!n) return undefined
    const type = t.type(n)
    switch (type) {
      case 'type_annotation':
      case 'parenthesized_type':
      case 'readonly_type':
        return this.typeTerm(t.named(n)[0] ?? 0, scope, isOwn)
      case 'optional_type':
      case 'rest_type':
        return this.typeTerm(t.named(n)[0] ?? 0, scope)
      case 'predefined_type':
        return t.text(n) === 'any' || t.text(n) === 'unknown' ? undefined : OUTSIDE
      case 'literal_type':
      case 'template_literal_type':
      case 'type_predicate_annotation':
      case 'type_predicate':
      case 'asserts_annotation':
      case 'index_type_query':
        return OUTSIDE
      case 'this_type':
        return this.self
      case 'type_identifier':
      case 'identifier': {
        const name = t.text(n)
        const of = this.typeNamed(name, scope)
        if (of?.is === 'param') return of
        return { is: 'one', of: of ?? { is: 'free', name } }
      }
      case 'nested_type_identifier': {
        const of = this.nested(n, scope)
        return of && { is: 'one', of }
      }
      case 'generic_type': {
        const name = t.field(n, 'name')
        const types = t.named(t.field(n, 'type_arguments')).map((x) => this.typeTerm(x, scope))
        const text = t.text(name)
        const own = t.type(name) === 'nested_type_identifier' ? this.nested(name, scope) : this.typeNamed(text, scope)
        if (own) return { is: 'one', of: own, types }
        const [first, second] = types
        if (LISTS.has(text)) return { is: 'list', ...(first && { of: first }) }
        if (MAPS.has(text)) return { is: 'map', ...(second && { of: second }), ...(first && { key: first }) }
        if (text === 'Record') return { is: 'map', isOpen: true, ...(second && { of: second }) }
        if (text === 'Awaited') return first && { is: 'await', of: first }
        if (SAME_TYPE.has(text)) return first
        if (text === 'ReturnType') return first && { is: 'call', of: first }
        if (text === 'InstanceType') return first && { is: 'one', of: first }
        return { is: 'one', of: { is: 'free', name: text }, types }
      }
      case 'array_type': {
        const of = this.typeTerm(t.named(n)[0] ?? 0, scope)
        return { is: 'list', ...(of && { of }) }
      }
      case 'tuple_type':
        return { is: 'tuple', of: t.named(n).map((c) => this.typeTerm(['required_parameter', 'optional_parameter'].includes(t.type(c)) ? t.field(c, 'type') : c, scope)) }
      case 'union_type':
        return this.either(this.flat(n, 'union_type').map((c) => this.typeTerm(c, scope)))
      case 'intersection_type': {
        const parts = this.flat(n, 'intersection_type').filter((c) => !isOwn || t.type(c) !== 'object_type').map((c) => this.typeTerm(c, scope))
        return { is: 'object', members: [], rest: parts.map((p) => p ?? { is: 'free', name: '' }) }
      }
      case 'function_type': {
        const inner = new Scope(scope, scope.by, true)
        const params = this.quiet(() => this.typeParameters(n, inner))
        const takes = this.quiet(() => this.parameters(n, inner))
        const { hadRest } = this
        return functionTerm(takes, this.typeTerm(t.field(n, 'return_type'), inner), params, hadRest)
      }
      case 'object_type': {
        if (isOwn) return { is: 'object', members: [] }
        const members: Array<[string, Maybe]> = []
        for (const m of t.named(n)) {
          const name = t.field(m, 'name')
          const at = this.inline(m, scope)
          if (at !== undefined) members.push([this.keyText(name), { is: 'def', at }])
          else if (t.type(m) === 'property_signature') members.push([this.keyText(name), this.typeTerm(t.field(m, 'type'), scope)])
          else if (t.type(m) === 'call_signature') return this.signatureTerm(m, scope)
          else if (t.type(m) === 'index_signature') {
            const of = this.typeTerm(t.field(m, 'type'), scope)
            return { is: 'map', isOpen: true, ...(of && { of }) }
          }
        }
        return { is: 'object', members }
      }
      case 'type_query': {
        const inner = t.named(n)[0]
        const of = inner ? this.term(inner, scope) : undefined
        return of && { is: 'either', of: [of] }
      }
      case 'lookup_type': {
        const [of, key] = t.named(n)
        const term = of ? this.typeTerm(of, scope) : undefined
        if (!term || !key) return undefined
        const text = t.text(key)
        return /^['"]/.test(text) ? { is: 'member', of: term, name: text.slice(1, -1) } : { is: 'item', of: term }
      }
      default:
        return undefined
    }
  }

  /** A method that is named in the middle of a type, `(o: { exists(path: string): boolean })`; and in a type with a name also what is no method. */
  private inline(m: NodeAt, scope: Scope): number | undefined {
    const { t, facts } = this
    const known = this.known.get(m)
    if (known !== undefined) return known
    const isMethod = t.type(m) === 'method_signature'
    const name = t.field(m, 'name')
    if (!name || t.type(name) === 'computed_property_name' || (!isMethod && t.type(m) !== 'property_signature')) return undefined
    const around = scope.by === undefined ? undefined : facts.definitions[scope.by]!.kind
    if (!isMethod && !['interface', 'type', 'field'].includes(around ?? '')) return undefined
    const at = this.define(isMethod ? 'method' : 'field', this.keyText(name), m, name, scope.by, t.end(m))
    this.known.set(m, at)
    const inner = new Scope(scope, at)
    const own = facts.definitions[at]!
    if (isMethod) {
      this.sayFunction(own, this.signatureTerm(m, scope), false)
    } else {
      const held = this.typeTerm(t.field(m, 'type'), inner)
      if (held) own.value = held
    }
    return at
  }

  private signatureTerm(m: NodeAt, scope: Scope): FunctionTerm {
    const inner = new Scope(scope, scope.by, true)
    const params = this.quiet(() => this.typeParameters(m, inner))
    const takes = this.quiet(() => this.parameters(m, inner))
    const { hadRest } = this
    return functionTerm(takes, this.typeTerm(this.t.field(m, 'return_type'), inner), params, hadRest)
  }

  /** Without noting what it refers to: that is done where the types are read (`visitTypes`). */
  private quiet<T>(run: () => T): T {
    const [{ references }, owner] = [this.facts, this.owner]
    const before = references.length
    this.owner = undefined
    const result = run()
    references.length = before
    this.owner = owner
    return result
  }

  private flat(n: NodeAt, type: string): NodeAt[] {
    return this.t.named(n).flatMap((c) => (this.t.type(c) === type ? this.flat(c, type) : [c]))
  }

  private nested(n: NodeAt, scope: Scope): Maybe {
    const { t } = this
    const [module, name] = [t.field(n, 'module'), t.field(n, 'name')]
    const names = t.text(module).split('.')
    let term: Maybe = scope.find(names[0]!, 'type') ?? { is: 'free', name: names[0]! }
    for (const x of names.slice(1)) term = { is: 'member', of: term, name: x }
    return { is: 'member', of: term, name: t.text(name) }
  }

  /** Notes each name of a type in it. */
  private visitTypes(n: NodeAt, scope: Scope): void {
    const { t } = this
    if (!t.isNamed(n)) return
    const type = t.type(n)
    if (type === 'type_identifier') {
      const name = t.text(n)
      const term = this.typeNamed(name, scope)
      if (term && term.is !== 'param') this.refer('type', term, name, n, scope.by)
      return
    }
    if (type === 'nested_type_identifier') {
      const term = this.nested(n, scope)
      const name = t.field(n, 'name')
      if (term) this.refer('type', term, t.text(name), name, scope.by)
      return
    }
    if (type === 'type_query') {
      for (const c of t.named(n)) {
        if (t.type(c) === 'type_arguments') this.visitTypes(c, scope)
        else this.visit(c, scope)
      }
      return
    }
    if (['function_type', 'call_signature', 'method_signature', 'construct_signature', 'constructor_type'].includes(type)) {
      const inner = new Scope(scope, scope.by, true)
      const owner = this.owner
      this.owner = undefined
      this.typeParameters(n, inner)
      this.parameters(n, inner)
      this.owner = owner
      const result = t.field(n, 'return_type') || t.field(n, 'type')
      if (result) this.visitTypes(result, inner)
      return
    }
    if (['type_predicate', 'type_predicate_annotation', 'asserts_annotation', 'asserts'].includes(type)) {
      for (const c of t.named(n)) if (t.type(c) !== 'identifier') this.visitTypes(c, scope)
      return
    }
    if (type === 'infer_type') return
    if (type === 'lookup_type') {
      const key = t.named(n)[1] ?? 0
      const term = this.typeTerm(n, scope)
      if (term?.is === 'member') this.refer('type', term, term.name, key, scope.by, true)
    }
    if (type === 'mapped_type_clause') {
      const inner = new Scope(scope, scope.by)
      inner.set(t.text(t.field(n, 'name')), { type: { is: 'param', name: '' } })
      for (const c of t.named(n)) if (c !== t.field(n, 'name')) this.visitTypes(c, inner)
      return
    }
    if (type === 'computed_property_name') {
      this.all(n, scope)
      return
    }
    for (let c = t.first(n); c; c = t.next(c)) this.visitTypes(c, scope)
  }
}

export const readTypeScript = (t: FlatTree, language: string): FileFacts => new Reader(t, language).read()

/** With one of these at its end, a line goes on in the next one. */
const GOES_ON = /[;,{(=|&<:?+\-*/%!~^.[]$|=>$/
/** What a member of a type can begin with, and an expression could go on with. */
const COULD_GO_ON = /^\s*(?:<(?:[\w$]|\s*$)|(?:in|instanceof|as|is|of|satisfies)\??\s*:)/

/**
 * What TypeScript reads and the grammar does not, written in a way that it does, with every character in its place: an end of a line that ends
 * a member of a type, and `export type *`. Only tried on a file with an error in it.
 */
export function repairTypeScript(source: string): string {
  const lines = source.replace(/\bexport type (?=\*)/g, 'export      ').split('\n')
  for (const [i, line] of lines.entries()) {
    if (i === 0 || !COULD_GO_ON.test(line)) continue
    let before = i - 1
    while (before > 0 && /^\s*(?:\/\/.*|\/?\*.*)?$/.test(lines[before]!)) before--
    if (!GOES_ON.test(lines[before]!.trimEnd())) lines[before] = `${lines[before]!}\0`
  }
  // The mark takes the place of the end of the line.
  return lines.join('\n').replaceAll('\0\n', ';')
}

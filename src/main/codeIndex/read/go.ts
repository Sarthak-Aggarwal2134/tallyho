// Go: what a file defines, refers to and takes in. The names of a package lie in all of its files, so a name that is not in this one is left
// free, and found when all are known.
import type { FileFacts, FunctionTerm, RawDefinition, Term } from '../facts'
import { type FlatTree, kept, type NodeAt, ROOT } from './flatTree'
import { Collector, Scope } from './scope'

type Maybe = Term | undefined

const OUTSIDE: Term = { is: 'outside' }
const SAME_KIND: ReadonlySet<string> = new Set(['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', '&^'])

const plainType = (text: string): string => text.replace(/\bfunc\b.*$/s, 'func').replace(/\binterface\s*\{\s*\}/g, 'any').replace(/[\p{L}\p{N}_]+\./gu, '').replace(/\s+/g, '')

class Reader extends Collector {
  private readonly root = new Scope(undefined, undefined, true)
  private readonly terms = new Map<NodeAt, Maybe>()
  private readonly known = new Map<NodeAt, number>()

  read(): FileFacts {
    const { t, facts } = this
    facts.package = t.text(t.named(t.child(ROOT, 'package_clause'))[0] ?? 0)
    for (const n of t.named(ROOT)) this.declare(n, this.root)
    for (const n of t.named(ROOT)) this.visit(n, this.root)
    this.finishLocals()
    this.collectErrors()
    return facts
  }

  // ---- What is declared where ----

  private declare(n: NodeAt, scope: Scope): void {
    const { t } = this
    const type = t.type(n)
    if (type === 'function_declaration' || type === 'method_declaration') {
      const name = t.field(n, 'name')
      const text = t.text(name)
      const isMethod = type === 'method_declaration'
      const receiver = isMethod ? this.receiverOf(n) : undefined
      const at = this.define(isMethod ? 'method' : 'function', text, n, name, undefined, t.start(t.field(n, 'body')) || t.end(n), { ...this.exportedBy(text), ...(receiver && { ownerName: receiver.name, shape: this.shapeOf(n) }) })
      this.known.set(n, at)
      // There can be many of these two in a package, and nobody can call them.
      if (!isMethod && text !== 'init' && text !== '_') scope.set(text, { value: { is: 'def', at } })
    } else if (type === 'type_declaration') for (const s of t.named(n)) this.declareType(s, scope)
    else if (scope === this.root && (type === 'const_declaration' || type === 'var_declaration')) {
      for (const s of this.specs(n)) {
        for (const name of t.named(s).filter((c) => t.fieldOf(c) === 'name')) {
          const text = t.text(name)
          if (text === '_') continue
          const at = this.define('variable', text, s, name, undefined, Math.min(t.end(s), t.start(name) + 160), this.exportedBy(text))
          this.known.set(name, at)
          scope.set(text, { value: { is: 'def', at } })
        }
      }
    }
  }

  private exportedBy(name: string): Pick<RawDefinition, 'isExported'> {
    return /^\p{Lu}/u.test(name) ? { isExported: true } : {}
  }

  private specs(n: NodeAt): NodeAt[] {
    const { t } = this
    return t.named(n).flatMap((c) => (t.type(c) === 'var_spec_list' ? t.named(c) : [c])).filter((c) => t.type(c) === 'const_spec' || t.type(c) === 'var_spec')
  }

  /** `func (c *Client[T]) …`: the type, and what its type parameters are called here. */
  private receiverOf(n: NodeAt): { name: string; params: string[]; self: NodeAt } | undefined {
    const { t } = this
    const parameter = t.named(t.field(n, 'receiver'))[0] ?? 0
    let type = t.field(parameter, 'type')
    while (['pointer_type', 'parenthesized_type'].includes(t.type(type))) type = t.named(type)[0] ?? 0
    const params = t.type(type) === 'generic_type' ? t.named(t.field(type, 'type_arguments')).map((x) => t.text(x)) : []
    if (t.type(type) === 'generic_type') type = t.field(type, 'type')
    return type ? { name: t.text(type), params, self: t.field(parameter, 'name') } : undefined
  }

  /** The types that a method takes and gives, as text and without the names of packages: `string,...*Alert>error`. */
  private shapeOf(n: NodeAt): string {
    const { t } = this
    const list = (of: NodeAt): string =>
      t.named(of).flatMap((p) => {
        const type = plainType(t.text(t.field(p, 'type')))
        const names = t.named(p).filter((c) => t.fieldOf(c) === 'name').length
        return Array.from({ length: Math.max(1, names) }, () => (t.type(p) === 'variadic_parameter_declaration' ? `...${type}` : type))
      }).join(',')
    const result = t.field(n, 'result')
    const gives = t.type(result) === 'parameter_list' ? list(result) : plainType(t.text(result))
    return kept(`${list(t.field(n, 'parameters'))}>${gives}`)
  }

  private declareType(s: NodeAt, scope: Scope): void {
    const { t } = this
    const name = t.field(s, 'name')
    if (!name) return
    const text = t.text(name)
    const type = t.field(s, 'type')
    const kind = t.type(type) === 'struct_type' ? 'class' : t.type(type) === 'interface_type' ? 'interface' : 'type'
    const body = kind === 'class' ? t.child(type, 'field_declaration_list') : 0
    const at = this.define(kind, text, s, name, scope.by, body ? t.start(body) : kind === 'interface' ? t.start(type) + 'interface'.length : t.end(s), this.exportedBy(text))
    this.known.set(s, at)
    scope.set(text, { value: { is: 'def', at }, type: { is: 'def', at } })
  }

  // ---- Reading ----

  private all(n: NodeAt, scope: Scope): void {
    for (let c = this.t.first(n); c; c = this.t.next(c)) this.visit(c, scope)
  }

  private visit(n: NodeAt, scope: Scope): void {
    const { t } = this
    if (!n || !t.isNamed(n)) return
    switch (t.type(n)) {
      case 'package_clause':
      case 'field_identifier':
      case 'label_name':
        return
      case 'import_spec': {
        const path = t.field(n, 'path')
        const as = t.field(n, 'name')
        const at = this.import(t.text(path).slice(1, -1), '*', path)
        if (as) this.facts.imports[at]!.as = t.text(as)
        if (t.type(as) === 'dot') this.facts.passesOn.push(at)
        return
      }
      case 'function_declaration':
      case 'method_declaration':
        this.visitFunction(n, scope)
        return
      case 'type_declaration':
        for (const s of t.named(n)) this.visitType(s, scope)
        return
      case 'const_declaration':
      case 'var_declaration':
        this.visitVariables(n, scope)
        return
      case 'func_literal': {
        const inner = new Scope(scope, scope.by, true)
        this.signature(n, inner, true)
        this.visit(t.field(n, 'body'), inner)
        return
      }
      case 'block':
      case 'if_statement':
      case 'for_statement':
      case 'expression_switch_statement':
      case 'select_statement':
      case 'expression_case':
      case 'default_case':
      case 'communication_case':
        this.all(n, new Scope(scope, scope.by))
        return
      case 'type_switch_statement':
        this.visitTypeSwitch(n, scope)
        return
      case 'range_clause': {
        const [left, right] = [t.field(n, 'left'), t.field(n, 'right')]
        this.visit(right, scope)
        const of = this.term(right, scope)
        const isNew = t.child(n, ':=') !== 0
        for (const [at, name] of t.named(left).entries()) this.assign(name, of && { is: 'each', of, at }, scope, isNew)
        return
      }
      case 'short_var_declaration':
      case 'assignment_statement':
      case 'receive_statement': {
        const [left, right] = [t.field(n, 'left'), t.field(n, 'right')]
        this.visit(right, scope)
        const values = this.values(t.type(right) === 'expression_list' ? t.named(right) : [right], t.named(left).length, scope)
        const isNew = t.type(n) !== 'assignment_statement' && (t.type(n) === 'short_var_declaration' || t.child(n, ':=') !== 0)
        for (const [i, name] of t.named(left).entries()) this.assign(name, values[i], scope, isNew)
        return
      }
      case 'call_expression':
        this.visitCall(n, scope)
        return
      case 'unary_expression': {
        // `&f`: whoever gets it can put another function there.
        const of = t.field(n, 'operand')
        if (t.text(t.field(n, 'operator')) === '&' && t.type(of) === 'identifier') this.could(scope.find(t.text(of), 'value'), undefined)
        this.all(n, scope)
        return
      }
      case 'type_conversion_expression':
        this.callee(t.field(n, 'type'), scope)
        this.visit(t.field(n, 'operand'), scope)
        return
      case 'composite_literal':
        this.visitTypes(t.field(n, 'type'), scope)
        this.visitLiteral(t.field(n, 'body'), this.typeTerm(t.field(n, 'type'), scope), scope)
        return
      case 'selector_expression': {
        this.visit(t.field(n, 'operand'), scope)
        const field = t.field(n, 'field')
        const term = this.term(n, scope)
        if (term) this.refer('uses', term, t.text(field), field, scope.by, true)
        return
      }
      case 'identifier': {
        const name = t.text(n)
        if (name !== '_') this.refer('uses', scope.find(name, 'value') ?? { is: 'free', name }, name, n, scope.by, true)
        return
      }
      case 'labeled_statement':
        for (const c of t.named(n)) if (t.fieldOf(c) !== 'label') this.visit(c, scope)
        return
      default:
        if (/_type$|^type_identifier$|^type_arguments$/.test(t.type(n))) this.visitTypes(n, scope)
        else this.all(n, scope)
    }
  }

  /** What each name on the left gets: `a, err := open()`, `v, ok := all[key]`, `a, b := 1, 2`. */
  private values(right: NodeAt[], count: number, scope: Scope): Maybe[] {
    const [first] = right
    if (right.length === count) return right.map((r) => this.term(r, scope))
    const of = first ? this.term(first, scope) : undefined
    const isCall = this.t.type(first ?? 0) === 'call_expression'
    return Array.from({ length: count }, (_, at) => (isCall ? of && { is: 'item' as const, of, at } : at === 0 ? of : OUTSIDE))
  }

  private assign(name: NodeAt, value: Maybe, scope: Scope, isNew: boolean): void {
    const { t } = this
    if (!isNew || t.type(name) !== 'identifier') this.visit(name, scope)
    // `a, err := …` below another err of the same block puts a value into that one.
    else if (t.text(name) !== '_' && !scope.own(t.text(name))?.value) {
      scope.set(t.text(name), { value: this.local(value) })
      return
    }
    // The type stays, but a function that it holds can be another one.
    if (t.type(name) === 'identifier' && t.text(name) !== '_') this.could(scope.find(t.text(name), 'value'), value)
  }

  private visitVariables(n: NodeAt, scope: Scope): void {
    const { t, facts } = this
    let before: Maybe
    for (const s of this.specs(n)) {
      const names = t.named(s).filter((c) => t.fieldOf(c) === 'name')
      const [type, value] = [t.field(s, 'type'), t.field(s, 'value')]
      if (type) this.visitTypes(type, scope)
      if (value) this.visit(value, scope)
      const declared = type ? this.typeTerm(type, scope) : undefined
      const values = value ? this.values(t.named(value), names.length, scope) : []
      for (const [i, name] of names.entries()) {
        // In a list of constants, one without a value goes on with the type of the one above.
        const held = declared ?? values[i] ?? (t.type(n) === 'const_declaration' ? before : undefined)
        if (type || value) before = declared ?? values[i]
        const at = this.known.get(name)
        if (at === undefined) {
          if (t.text(name) !== '_') scope.set(t.text(name), { value: this.local(held) })
        } else if (held) facts.definitions[at]!.value = held
      }
    }
  }

  private visitFunction(n: NodeAt, scope: Scope): void {
    const { t } = this
    const at = this.known.get(n)
    const inner = new Scope(scope, at, true)
    const receiver = t.type(n) === 'method_declaration' ? this.receiverOf(n) : undefined
    if (receiver) {
      for (const [i, name] of receiver.params.entries()) inner.set(name, { type: { is: 'param', name: `#${i}` } })
      const self: Term = { is: 'one', of: scope.find(receiver.name, 'type') ?? { is: 'free', name: receiver.name } }
      if (receiver.self) inner.set(t.text(receiver.self), { value: this.local(self) })
      this.visitTypes(t.field(n, 'receiver'), inner)
    }
    const signature = this.signature(n, inner, true)
    if (at !== undefined) this.say(at, signature)
    this.visit(t.field(n, 'body'), inner)
  }

  private say(at: number, { takes, gives, params, hasRest }: FunctionTerm): void {
    Object.assign(this.facts.definitions[at]!, { ...(takes && { takes }), ...(gives && { gives }), ...(params && { params }), ...(hasRest && { hasRest }) })
  }

  /** The parameters go into the scope, and what they and the results are comes back. `isRead`: their types are noted too. */
  private signature(n: NodeAt, scope: Scope, isRead: boolean): FunctionTerm {
    const { t } = this
    const params = this.typeParameters(t.field(n, 'type_parameters'), scope, isRead)
    const takes: Maybe[] = []
    let hasRest = false
    const list = (of: NodeAt, into: Maybe[]): void => {
      for (const p of t.named(of)) {
        const type = t.field(p, 'type')
        if (isRead) this.visitTypes(type, scope)
        const one = this.typeTerm(type, scope)
        const isRest = t.type(p) === 'variadic_parameter_declaration'
        if (isRest) hasRest = true
        const value: Maybe = isRest ? { is: 'list', ...(one && { of: one }) } : one
        const names = t.named(p).filter((c) => t.fieldOf(c) === 'name')
        for (const name of names) if (isRead && t.text(name) !== '_') scope.set(t.text(name), { value: this.local(value) })
        for (let i = 0; i < Math.max(1, names.length); i++) into.push(value)
      }
    }
    list(t.field(n, 'parameters'), takes)
    const result = t.field(n, 'result')
    let gives: Maybe
    if (t.type(result) === 'parameter_list') {
      const all: Maybe[] = []
      const { length } = takes
      list(result, all)
      takes.length = length
      gives = all.length === 1 ? all[0] : { is: 'tuple', of: all }
    } else if (result) {
      if (isRead) this.visitTypes(result, scope)
      gives = this.typeTerm(result, scope)
    } else gives = OUTSIDE
    return { is: 'function', ...(takes.length > 0 && { takes }), ...(gives && { gives }), ...(params.length > 0 && { params }), ...((hasRest as boolean) && { hasRest: true as const }) }
  }

  /** `asPlaces`: those of a type are called by their places, as a method can give them other names. */
  private typeParameters(n: NodeAt, scope: Scope, isRead: boolean, asPlaces = false): string[] {
    const { t } = this
    const names: string[] = []
    for (const p of t.named(n)) {
      const type = t.field(p, 'type')
      for (const c of t.named(p).filter((x) => t.fieldOf(x) === 'name')) {
        const name = asPlaces ? `#${names.length}` : t.text(c)
        names.push(name)
        const bound = this.typeTerm(t.named(type)[0] ?? 0, scope)
        scope.set(t.text(c), { type: { is: 'param', name, ...(bound && bound.is !== 'outside' && { bound }) } })
      }
      if (isRead) this.visitTypes(type, scope)
    }
    return names
  }

  private visitType(s: NodeAt, scope: Scope): void {
    const { t, facts } = this
    if (!this.known.has(s)) this.declareType(s, scope)
    const at = this.known.get(s)
    if (at === undefined) return
    const own = facts.definitions[at]!
    const inner = new Scope(scope, at)
    const params = this.typeParameters(t.field(s, 'type_parameters'), inner, true, true)
    if (params.length > 0) own.params = params
    const type = t.field(s, 'type')
    if (own.kind === 'type') {
      this.visitTypes(type, inner)
      const held = this.typeTerm(type, inner)
      if (held) own.value = held
      return
    }
    this.members(type, at, inner)
  }

  /** The fields of a struct and the methods of an interface, onto the definition that they are of. */
  private members(type: NodeAt, owner: number, scope: Scope): void {
    const { t, facts } = this
    const bases: Term[] = []
    const embed = (n: NodeAt): void => {
      const term = this.typeTerm(n, scope)
      if (!term) return
      bases.push(term)
      let named = n
      while (['pointer_type', 'generic_type', 'parenthesized_type'].includes(t.type(named))) named = t.type(named) === 'generic_type' ? t.field(named, 'type') : (t.named(named)[0] ?? 0)
      const name = t.type(named) === 'qualified_type' ? t.field(named, 'name') : named
      if (term.is === 'one') this.refer('extends', term.of, t.text(name), name, owner)
    }
    if (t.type(type) === 'interface_type') {
      for (const m of t.named(type)) {
        if (t.type(m) === 'method_elem' || t.type(m) === 'method_spec') {
          const name = t.field(m, 'name')
          const at = this.define('method', t.text(name), m, name, owner, t.end(m), { ...this.exportedBy(t.text(name)), shape: this.shapeOf(m) })
          this.say(at, this.signature(m, new Scope(scope, at, true), true))
        } else if (t.named(m).length === 1 && t.type(m) !== 'negated_type') embed(t.type(m) === 'type_elem' || t.type(m) === 'constraint_elem' ? t.named(m)[0]! : m)
        else this.visitTypes(m, scope)
      }
    } else {
      for (const f of t.named(t.child(type, 'field_declaration_list'))) {
        if (t.type(f) !== 'field_declaration') continue
        const held = t.field(f, 'type')
        const names = t.named(f).filter((c) => t.fieldOf(c) === 'name')
        const value = this.typeTerm(held, scope)
        for (const name of names) {
          const at = this.define('field', t.text(name), f, name, owner, t.end(f), { ...(value ? { value } : {}), ...this.exportedBy(t.text(name)) })
          // `Meta struct { … }` in the middle of another one.
          if (t.type(held) === 'struct_type') this.members(held, at, new Scope(scope, at))
        }
        if (names.length === 0) {
          const name = t.text(held).replace(/^\*/, '').replace(/\[.*$/s, '').split('.').at(-1)!.trim()
          this.define('field', name, f, held, owner, t.end(f), { ...(value && { value }), isEmbedded: true })
          embed(held)
        }
        if (names.length > 0 && t.type(held) !== 'struct_type') this.visitTypes(held, scope)
      }
    }
    if (bases.length > 0) facts.definitions[owner]!.bases = bases
  }

  private visitTypeSwitch(n: NodeAt, scope: Scope): void {
    const { t } = this
    const inner = new Scope(scope, scope.by)
    this.visit(t.field(n, 'initializer'), inner)
    const value = t.field(n, 'value')
    this.visit(value, inner)
    const alias = t.named(t.field(n, 'alias'))[0] ?? 0
    for (const c of t.named(n)) {
      if (t.type(c) !== 'type_case' && t.type(c) !== 'default_case') continue
      const own = new Scope(inner, scope.by)
      const types = t.named(c).filter((x) => t.fieldOf(x) === 'type')
      for (const x of types) this.visitTypes(x, inner)
      // With one type in the case it is of that type, else of the type that it was.
      if (alias) own.set(t.text(alias), { value: this.local(types.length === 1 && t.text(types[0]!) !== 'nil' ? this.typeTerm(types[0]!, inner) : this.term(value, inner)) })
      for (const x of t.named(c)) if (t.fieldOf(x) !== 'type') this.visit(x, own)
    }
  }

  /** `{name: "a", Meta: {…}}`: the keys are the fields of the type. */
  private visitLiteral(n: NodeAt, type: Maybe, scope: Scope): void {
    const { t } = this
    const isList = type?.is === 'list' || type?.is === 'map'
    const inner = (value: NodeAt, of: Maybe): void => {
      const element = t.type(value) === 'literal_element' ? (t.named(value)[0] ?? 0) : value
      if (t.type(element) === 'literal_value') this.visitLiteral(element, of, scope)
      else this.visit(element, scope)
    }
    for (const c of t.named(n)) {
      if (t.type(c) !== 'keyed_element') {
        inner(c, type && { is: 'item', of: type })
        continue
      }
      const [key, value] = [t.field(c, 'key') || (t.named(c)[0] ?? 0), t.field(c, 'value') || (t.named(c)[1] ?? 0)]
      const name = t.type(key) === 'literal_element' ? (t.named(key)[0] ?? 0) : key
      if (t.type(name) !== 'identifier' || isList || !type) {
        inner(key, type?.is === 'map' ? type.key : undefined)
        inner(value, type && { is: 'item', of: type })
      } else {
        const field: Term = { is: 'member', of: type, name: t.text(name) }
        this.refer('uses', field, t.text(name), name, scope.by, true)
        inner(value, { is: 'first', of: [field, { is: 'item', of: type }] })
      }
    }
  }

  private callee(n: NodeAt, scope: Scope): void {
    const { t } = this
    const type = t.type(n)
    if (type === 'identifier' || type === 'type_identifier') {
      const name = t.text(n)
      this.refer('calls', scope.find(name, type === 'identifier' ? 'value' : 'type') ?? scope.find(name, 'value') ?? { is: 'free', name }, name, n, scope.by)
    } else if (type === 'selector_expression' || type === 'qualified_type') {
      const [of, field] = type === 'qualified_type' ? [t.field(n, 'package'), t.field(n, 'name')] : [t.field(n, 'operand'), t.field(n, 'field')]
      if (type !== 'qualified_type') this.visit(of, scope)
      this.refer('calls', { is: 'member', of: this.term(of, scope) ?? { is: 'free', name: '' }, name: t.text(field) }, t.text(field), field, scope.by)
    } else if (type === 'index_expression') {
      // `New[int](1)`
      this.callee(t.field(n, 'operand'), scope)
      this.visit(t.field(n, 'index'), scope)
    } else if (type === 'generic_type') {
      this.callee(t.field(n, 'type'), scope)
      this.visitTypes(t.field(n, 'type_arguments'), scope)
    } else if (type === 'parenthesized_expression') this.callee(t.named(n)[0] ?? 0, scope)
    else this.visit(n, scope)
  }

  private visitCall(n: NodeAt, scope: Scope): void {
    const { t } = this
    this.callee(t.field(n, 'function'), scope)
    this.visitTypes(t.field(n, 'type_arguments'), scope)
    this.all(t.field(n, 'arguments'), scope)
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
    if (/_literal$/.test(type) && type !== 'composite_literal' && type !== 'func_literal') return OUTSIDE
    switch (type) {
      case 'identifier':
      case 'package_identifier':
        return scope.find(t.text(n), 'value') ?? { is: 'free', name: t.text(n) }
      case 'true':
      case 'false':
      case 'nil':
      case 'iota':
        return OUTSIDE
      case 'selector_expression': {
        const of = this.term(t.field(n, 'operand'), scope)
        return of && { is: 'member', of, name: t.text(t.field(n, 'field')) }
      }
      case 'call_expression': {
        const called = t.field(n, 'function')
        const args = t.named(t.field(n, 'arguments'))
        const name = t.type(called) === 'identifier' && !scope.find(t.text(called), 'value') ? t.text(called) : ''
        // They give back the first: a package can have one of its own (`free()` in link/go.ts).
        if (name === 'make' || name === 'new') return { is: 'call', of: { is: 'free', name }, args: [this.typeOrTerm(args[0] ?? 0, scope)] }
        const of = this.typeOrTerm(called, scope)
        // `[]byte(x)`
        if (/_type$/.test(t.type(called)) && t.type(called) !== 'generic_type') return of
        const types = t.field(n, 'type_arguments')
        const generic = t.type(called) === 'index_expression' ? called : 0
        const callee = generic ? this.term(t.field(generic, 'operand'), scope) : of
        return callee && { is: 'call', of: callee, ...(args.length > 0 && { args: args.map((a) => this.term(a, scope)) }), ...(types ? { types: t.named(types).map((x) => this.typeTerm(x, scope)) } : generic ? { types: [this.typeOrTerm(t.field(generic, 'index'), scope)] } : {}) }
      }
      case 'type_conversion_expression': {
        const generic = t.field(n, 'type')
        const of = this.typeRef(t.type(generic) === 'generic_type' ? t.field(generic, 'type') : generic, scope)
        const types = t.named(t.field(generic, 'type_arguments')).map((x) => this.typeTerm(x, scope))
        return of && { is: 'call', of, args: [this.term(t.field(n, 'operand'), scope)], types }
      }
      case 'index_expression': {
        const of = this.term(t.field(n, 'operand'), scope)
        return of && { is: 'item', of }
      }
      case 'slice_expression':
        return this.term(t.field(n, 'operand'), scope)
      case 'type_assertion_expression':
        return this.typeTerm(t.field(n, 'type'), scope)
      case 'composite_literal':
        return this.typeTerm(t.field(n, 'type'), scope)
      case 'parenthesized_expression':
        return this.term(t.named(n)[0] ?? 0, scope)
      case 'unary_expression': {
        const operator = t.text(t.field(n, 'operator'))
        const of = this.term(t.field(n, 'operand'), scope)
        if (operator === '&' || operator === '*' || operator === '-') return of
        return operator === '<-' ? of && { is: 'await', of } : OUTSIDE
      }
      case 'binary_expression':
        return SAME_KIND.has(t.text(t.field(n, 'operator'))) ? this.term(t.field(n, 'left'), scope) : OUTSIDE
      case 'func_literal':
        return this.signature(n, new Scope(scope, scope.by, true), false)
      default:
        return undefined
    }
  }

  private typeOrTerm(n: NodeAt, scope: Scope): Maybe {
    if (/_type$|^type_identifier$|^type_elem$/.test(this.t.type(n))) return this.typeTerm(n, scope)
    if (this.t.type(n) === 'identifier' || this.t.type(n) === 'selector_expression') {
      const term = this.term(n, scope)
      // `new(Client)`: the name of a type looks like any other.
      return this.t.text(this.t.parent(this.t.parent(n))).startsWith('new(') || this.t.type(this.t.parent(n)) === 'index_expression' ? term && { is: 'one', of: term } : term
    }
    return this.term(n, scope)
  }

  // ---- Types ----

  /** The type itself, by its name. */
  private typeRef(n: NodeAt, scope: Scope): Maybe {
    const { t } = this
    if (t.type(n) === 'qualified_type') return { is: 'member', of: { is: 'free', name: t.text(t.field(n, 'package')) }, name: t.text(t.field(n, 'name')) }
    const name = t.text(n)
    return scope.find(name, 'type') ?? scope.find(name, 'value') ?? { is: 'free', name }
  }

  private typeTerm(n: NodeAt, scope: Scope): Maybe {
    const { t } = this
    if (!n) return undefined
    const inner = (): Maybe => this.typeTerm(t.named(n)[0] ?? 0, scope)
    switch (t.type(n)) {
      case 'type_identifier':
      case 'qualified_type': {
        const of = this.typeRef(n, scope)
        return of?.is === 'param' ? of : of && { is: 'one', of }
      }
      case 'generic_type': {
        const of = this.typeRef(t.field(n, 'type'), scope)
        return of && { is: 'one', of, types: t.named(t.field(n, 'type_arguments')).map((x) => this.typeTerm(x, scope)) }
      }
      case 'pointer_type':
      case 'parenthesized_type':
      case 'type_elem':
      case 'type_constraint':
        return t.named(n).length > 1 ? undefined : inner()
      case 'slice_type':
      case 'array_type':
      case 'implicit_length_array_type': {
        const of = this.typeTerm(t.field(n, 'element'), scope)
        return { is: 'list', ...(of && { of }) }
      }
      case 'map_type': {
        const [key, of] = [this.typeTerm(t.field(n, 'key'), scope), this.typeTerm(t.field(n, 'value'), scope)]
        return { is: 'map', ...(of && { of }), ...(key && { key }) }
      }
      case 'channel_type': {
        const of = this.typeTerm(t.field(n, 'value'), scope)
        return { is: 'one', of: { is: 'free', name: 'chan' }, types: [of] }
      }
      case 'function_type':
        return this.signature(n, new Scope(scope, scope.by, true), false)
      case 'struct_type': {
        const members: Array<[string, Maybe]> = []
        for (const f of t.named(t.child(n, 'field_declaration_list'))) for (const name of t.named(f).filter((c) => t.fieldOf(c) === 'name')) members.push([t.text(name), this.typeTerm(t.field(f, 'type'), scope)])
        return { is: 'object', members }
      }
      default:
        return undefined
    }
  }

  private visitTypes(n: NodeAt, scope: Scope): void {
    const { t } = this
    if (!n) return
    const type = t.type(n)
    if (type === 'type_identifier') {
      const term = this.typeRef(n, scope)
      if (term && term.is !== 'param') this.refer('type', term, t.text(n), n, scope.by, true)
    } else if (type === 'qualified_type') this.refer('type', this.typeRef(n, scope)!, t.text(t.field(n, 'name')), t.field(n, 'name'), scope.by, true)
    else if (type === 'array_type') {
      this.visit(t.field(n, 'length'), scope)
      this.visitTypes(t.field(n, 'element'), scope)
    } else for (let c = t.first(n); c; c = t.next(c)) if (t.isNamed(c) && t.type(c) !== 'identifier') this.visitTypes(c, scope)
  }
}

export const readGo = (t: FlatTree, language: string): FileFacts => new Reader(t, language).read()

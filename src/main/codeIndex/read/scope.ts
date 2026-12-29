// The names that are known at a place of a file, from the inside out, and the facts of the file as they are collected.
import { plainText } from '@shared/sanitize'
import type { DefinitionKind } from '@shared/codeIndex'
import { emptyFacts, type FileFacts, type RawDefinition, type RawReference, type Term } from '../facts'
import { type FlatTree, kept, type NodeAt } from './flatTree'

export interface Names {
  value?: Term | undefined
  type?: Term | undefined
}

export class Scope {
  private readonly names = new Map<string, Names>()
  /** `isFunction`: where a `var` lands. `by`: the definition that this is the inside of. */
  constructor(
    readonly parent: Scope | undefined,
    readonly by: number | undefined,
    readonly isFunction = false
  ) {}

  set(name: string, names: Names): void {
    this.names.set(name, { ...this.names.get(name), ...names })
  }
  own(name: string): Names | undefined {
    return this.names.get(name)
  }
  find(name: string, space: 'value' | 'type'): Term | undefined {
    return this.names.get(name)?.[space] ?? this.parent?.find(name, space)
  }
  /** The one that has the name itself. */
  owner(name: string): Scope | undefined {
    return this.names.has(name) ? this : this.parent?.owner(name)
  }
  get home(): Scope {
    return this.isFunction || !this.parent ? this : this.parent.home
  }
}

/** So many kinds of entries of one list are told apart. */
const MAX_KINDS = 24
/** What tells one term from another. Of two calls of the same thing only that thing matters. */
export function keyOf(term: Term): string | Term {
  if ('at' in term && (term.is === 'def' || term.is === 'local' || term.is === 'import' || term.is === 'self')) return `${term.is} ${term.at}`
  if (term.is === 'free') return `free ${term.name}`
  if (term.is === 'call' || term.is === 'one' || term.is === 'member' || term.is === 'guards') {
    const of = keyOf(term.of)
    if (typeof of === 'string') return `${term.is} ${term.is === 'member' ? `${term.name} ` : ''}${of}`
  }
  return term
}
/** What is put into a list by one of its names is in it by all: which locals and definitions hold the list that this one stands for. */
export function heldBy(key: string, locals: ReadonlyArray<Term | undefined>): string[] {
  const keys = new Set([key])
  for (const own of keys) {
    const value = own.startsWith('local ') ? locals[Number(own.slice(6))] : undefined
    for (const x of value?.is === 'either' ? value.of : [value]) if (x?.is === 'local' || x?.is === 'def') keys.add(keyOf(x) as string)
  }
  return [...keys]
}
/** One of each kind of entry. Of a list that was cut short, or has too many kinds, something is unknown. */
export function kindsOf(entries: ReadonlyArray<Term | undefined>, isCut = false): Array<Term | undefined> {
  const kinds = [...new Map(entries.filter((x) => x?.is !== 'outside').map((x) => [x && keyOf(x), x])).values()]
  return isCut || kinds.length > MAX_KINDS ? [...kinds.slice(0, MAX_KINDS), undefined] : kinds.length > 0 || entries.length === 0 ? kinds : [{ is: 'outside' }]
}

const MAX_SIGNATURE = 200

/** What every reader does alike. */
export class Collector {
  readonly facts: FileFacts
  constructor(
    readonly t: FlatTree,
    language: string
  ) {
    this.facts = emptyFacts(language)
  }

  /** `n`: all of it. `named`: where its name stands, which is the line it has. `until`: where its body begins. */
  define(kind: DefinitionKind, name: string, n: NodeAt, named: NodeAt, owner: number | undefined, until: number, more: Partial<RawDefinition> = {}): number {
    const { t } = this
    const line = t.line(t.start(named))
    const from = Math.min(t.start(n), t.start(named))
    const signature = kept(plainText(t.source.slice(Math.max(from, t.start(named) - MAX_SIGNATURE), Math.min(until, from + 4 * MAX_SIGNATURE))).slice(0, MAX_SIGNATURE))
    this.facts.definitions.push({ name, kind, line, end: t.line(Math.max(t.end(n) - 1, 0)), ...(owner !== undefined && { owner }), signature, ...more })
    return this.facts.definitions.length - 1
  }

  local(value: Term | undefined): Term {
    this.facts.locals.push(value)
    return { is: 'local', at: this.facts.locals.length - 1 }
  }

  /** The local can hold this too, or something that nobody knows: it is not for sure what it was first. */
  could(local: Term | undefined, value: Term | undefined): void {
    if (local?.is !== 'local') return
    const again = (this.facts.again ??= {})
    ;(again[local.at] ??= []).push(value)
  }

  /** Once all is read: what a local got first is one of the things that it can hold. */
  finishLocals(): void {
    const { again, locals } = this.facts
    for (const [at, values] of Object.entries(again ?? {})) if (!values.includes(locals[Number(at)])) values.unshift(locals[Number(at)])
  }

  refer(kind: RawReference['kind'], term: Term, name: string, at: NodeAt, by: number | undefined, isQuiet = false, args?: number): void {
    // A local that is only read says nothing; one that is called can be the function that it was taken from.
    if (term.is === 'local' && kind !== 'calls') return
    const { t } = this
    const start = t.start(at)
    this.facts.references.push({ kind, term, name, line: t.line(start), col: t.column(start), by, isQuiet, ...(args !== undefined && { args }) })
  }

  import(from: string, name: string | undefined, at: NodeAt): number {
    const start = this.t.start(at)
    this.facts.imports.push({ from, ...(name !== undefined && { name }), line: this.t.line(start), col: this.t.column(start) })
    return this.facts.imports.length - 1
  }

  /** The outermost parts that could not be read, as lines. */
  collectErrors(): void {
    const { t, facts } = this
    const end = t.source.trimEnd().length
    const found = t.faults.map(([from, to]) => [t.line(Math.min(from, end)), t.line(Math.min(Math.max(to - 1, from), end))] as [number, number])
    for (const [from, to] of found.sort((a, b) => a[0] - b[0])) {
      const last = facts.errors.at(-1)
      if (last && last[1] >= from - 1) last[1] = Math.max(last[1], to)
      else facts.errors.push([from, to])
    }
  }
}

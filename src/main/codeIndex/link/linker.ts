// From the facts of all files to the links between them.
import { type CodeIndex, type CodeLink, type Definition, lastPart, MAX_CANDIDATES, type Unread } from '@shared/codeIndex'
import type { FileFacts, RawReference, Term } from '../facts'
import { kept } from '../read/flatTree'
import { commonRules } from './common'
import { createBazelRules, createTerraformRules, createYamlRules } from './files'
import { contractOf } from './contract'
import { createGoRules } from './go'
import { createPythonRules } from './python'
import { Repo } from './repo'
import { createTypeScriptRules } from './typescript'
import { Evaluator, type Known, type LinkedFile, type Rules, UNKNOWN } from './values'

/** Languages that can use each other's names, and how a name is found in them. */
const GROUPS: Array<{ name: string; languages: ReadonlySet<string>; rules(repo: Repo, languages: ReadonlySet<string>): Rules }> = [
  { name: 'typescript', languages: new Set(['typescript', 'javascript']), rules: createTypeScriptRules },
  { name: 'python', languages: new Set(['python']), rules: createPythonRules },
  { name: 'go', languages: new Set(['go']), rules: createGoRules },
  { name: 'terraform', languages: new Set(['terraform']), rules: createTerraformRules },
  { name: 'yaml', languages: new Set(['yaml', 'values', 'helm']), rules: createYamlRules },
  { name: 'bazel', languages: new Set(['bazel']), rules: createBazelRules },
  { name: 'java', languages: new Set(['java']), rules: commonRules({ byPackage: true }) },
  { name: 'csharp', languages: new Set(['csharp']), rules: commonRules({ byPackage: true, isNested: true }) },
  { name: 'rust', languages: new Set(['rust']), rules: commonRules({}) },
  { name: 'ruby', languages: new Set(['ruby']), rules: commonRules({ endings: ['.rb'] }) },
  { name: 'php', languages: new Set(['php']), rules: commonRules({ byPackage: true }) },
  { name: 'cpp', languages: new Set(['cpp']), rules: commonRules({ endings: ['.h', '.hpp'] }) },
  { name: 'shell', languages: new Set(['shell']), rules: commonRules({ endings: ['.sh', '.bash', '.ps1'] }) }
]

export interface Outcome {
  isSure: boolean
  /** One when it is sure; else the candidates. */
  to: Known[]
  /** How many there are. */
  total: number
}

const CALLABLE: ReadonlySet<string> = new Set(['function', 'method', 'constructor', 'class'])
const HANDED_ON: ReadonlySet<string> = new Set(['function', 'method'])
/** The candidates, or with too many of them only their number. */
const unsure = (list: readonly Known[]): Outcome => {
  const defs = [...new Set(list)]
  return { isSure: false, to: defs.length <= MAX_CANDIDATES ? defs : [], total: defs.length }
}
/** Of functions that share a name, those that can be called with so many things. All of them, when nobody can say. */
function taking(defs: Known[], args: number | undefined): Known[] {
  if (args === undefined || defs.length < 2 || defs.some((d) => !d.raw.counts)) return defs
  const fitting = defs.filter(({ raw: { counts } }) => counts![0] <= args && args <= counts![1])
  return fitting.length > 0 ? fitting : defs
}
/** By the names that tests have in most languages. */
const TEST = /(?:^|\/)(?:tests?|__tests__|specs?|testing)\/|(?:^|\/)(?:test_[^/]*|conftest\.py)$|(?:[._-](?:test|spec)|_test)\.[^/]+$/

export class Linker {
  readonly repo: Repo
  private readonly groups = new Map<string, { name: string; languages: ReadonlySet<string>; evaluator: Evaluator }>()

  /** `paths`: all files, those that nobody could read too, which are `unread`. */
  constructor(
    facts: ReadonlyMap<string, FileFacts>,
    paths: Iterable<string> = facts.keys(),
    private readonly unread: readonly Unread[] = []
  ) {
    this.repo = new Repo(facts, paths)
    for (const { name, languages, rules } of GROUPS) {
      const group = { name, languages, evaluator: new Evaluator(rules(this.repo, languages)) }
      for (const language of languages) this.groups.set(language, group)
    }
  }

  /** What a reference means. Undefined when it is nothing of this repo, or when nobody can say and it does not matter. */
  resolve(file: LinkedFile, ref: RawReference): Outcome | undefined {
    const group = this.groups.get(file.facts.language)
    if (!group) return undefined
    // What takes too long to be worked out is unsure: only the name counts then.
    const found = group.evaluator.bounded(file, () => group.evaluator.find(ref.term, file)) ?? UNKNOWN
    const defs = taking([...new Set(found.defs)], ref.args)
    if (found.state === 'known' && defs.length === 1) {
      const others = group.evaluator.bounded(file, () => this.insteadOf(defs[0]!, file, group.evaluator)) ?? defs
      return others.length > 0 ? unsure([...defs, ...others]) : { isSure: true, to: defs, total: 1 }
    }
    if (defs.length > 0) return unsure(defs)
    if (found.state === 'none') return undefined
    const isMember = this.isMember(file, ref)
    // What is only read is told when it is the name of something that can be handed on and called: a field of that name is read everywhere.
    const fits = (d: Known): boolean => (ref.isQuiet ? HANDED_ON.has(d.raw.kind) : ref.kind === 'calls' ? CALLABLE.has(d.raw.kind) || d.raw.kind === 'field' : d.raw.owner === undefined)
    const named = this.repo.named(group.name, group.languages, ref.name).filter((d) => fits(d) && (isMember === undefined || isMember === (d.raw.owner !== undefined || d.raw.ownerName !== undefined)))
    return named.length === 0 ? undefined : unsure(named)
  }

  private isMember(file: LinkedFile, ref: RawReference): boolean | undefined {
    const behind = (term: Term): Term | undefined => {
      let at: Term | undefined = term
      for (let i = 0; at?.is === 'local' && i < 10; i++) at = file.facts.locals[at.at]
      return at
    }
    const term = behind(ref.term)
    if (term?.is !== 'member') return term?.is === 'free' || term?.is === 'import' ? false : undefined
    // `redis.connect()`: of a package that nobody can find it is a function.
    const of = behind(term.of)
    return of?.is === 'import' || (of?.is === 'free' && of.name !== '') ? undefined : true
  }

  /** Definitions in whose place something else is put, `Client.send = fake`: where that counts, and what it is. */
  private readonly replaced = new Map<Known, Array<{ in: LinkedFile | undefined; by: Known[] }>>()
  private findReplaced(): void {
    const { replaced } = this
    replaced.clear()
    for (const file of this.repo.files.values()) {
      const evaluator = this.groups.get(file.facts.language)?.evaluator
      for (const { of, by, isOwn } of (evaluator && file.facts.replaces) || []) {
        const holder = of.is === 'member' ? evaluator!.bounded(file, () => evaluator!.evaluate(of.of, file)) : undefined
        // Of a class or a module it is so for all, also when a method of the class puts it there. Of one thing alone only this file knows, and
        // what a test puts there is there for that test.
        const isForAll = of.is !== 'member' || holder?.v === 'module' || (holder?.v === 'def' && holder.d.raw.kind === 'class') || (holder?.v === 'one' && holder.isSelf === true)
        const place = isOwn || !isForAll || TEST.test(file.path) ? file : undefined
        const value = (by && evaluator!.bounded(file, () => evaluator!.find(by, file).defs)) ?? []
        const held = by && evaluator!.bounded(file, () => evaluator!.evaluate(by, file))
        for (const d of evaluator!.bounded(file, () => evaluator!.find(of, file).defs) ?? []) {
          // `this.send = this.send.bind(this)`
          if (held?.v === 'def' && held.d === d) continue
          if (CALLABLE.has(d.raw.kind)) replaced.set(d, [...(replaced.get(d) ?? []), { in: place, by: value.filter((x) => x !== d) }])
        }
      }
    }
  }

  private readonly swapped = new Map<Known, Known[]>()
  /** What can be meant besides: put there from outside, or given back by a decorator of the repo in its place. */
  private insteadOf(d: Known, file: LinkedFile, evaluator: Evaluator): Known[] {
    const others = (this.replaced.get(d) ?? []).filter((r) => r.in === undefined || r.in === file)
    // Even when nobody knows what it is, it is not for sure this one.
    if (others.length > 0) return [...new Set(others.flatMap((r) => (r.by.length > 0 ? r.by : [d])))]
    if (!d.raw.marks) return []
    let swapped = this.swapped.get(d)
    if (!swapped) {
      swapped = []
      for (const mark of d.raw.marks) {
        const by = evaluator.evaluate(mark, d.file)
        const given = by?.v === 'def' ? evaluator.call(by, [{ v: 'def', d }]) : undefined
        // A function that it defines itself is put around this one, and calls it.
        const isAround = given?.v === 'def' && given.d.raw.owner !== undefined && !['class', 'interface'].includes(given.d.file.definitions[given.d.raw.owner]!.raw.kind)
        if (given?.v === 'def' && given.d !== d && !isAround && given.d.raw.kind === d.raw.kind) swapped.push(given.d)
      }
      this.swapped.set(d, swapped)
    }
    return swapped
  }

  /** The class or function around a definition. */
  ownerOf(d: Known): Known | undefined {
    return d.raw.owner === undefined ? this.groups.get(d.file.facts.language)?.evaluator.rules.ownerOf?.(d) : d.file.definitions[d.raw.owner]
  }

  /** `_Base = X if new else Y`: a class over it is built on one of the two. */
  private behind(file: LinkedFile, ref: RawReference, from: string): CodeLink[] {
    const { evaluator } = this.groups.get(file.facts.language)!
    const value = evaluator.bounded(file, () => evaluator.evaluate({ is: 'one', of: ref.term }, file))
    const classes = [...new Set((value?.v === 'either' ? value.of : [value]).flatMap((x) => (x?.v === 'one' ? [x.d.id] : [])))]
    return classes.length === 0 || classes.length > MAX_CANDIDATES ? [] : [{ from, kind: 'extends', name: ref.name, file: file.path, line: ref.line, isSure: classes.length === 1, to: classes }]
  }

  linksOf(file: LinkedFile): CodeLink[] {
    const links: CodeLink[] = []
    const seen = new Set<string>()
    const add = (link: CodeLink): void => {
      const key = `${link.isSure}\0${link.from}\0${link.kind}\0${link.line}\0${link.name}\0${link.to[0] ?? ''}`
      if (seen.has(key)) return
      seen.add(key)
      links.push(link)
    }
    for (const ref of file.facts.references) {
      const outcome = this.resolve(file, ref)
      if (!outcome) continue
      const from = ref.by === undefined ? file.path : file.definitions[ref.by]!.id
      const to = outcome.to.map((d) => d.id)
      // What a function says of itself, such as its own name in a type, is no use of it; a call of itself is.
      if (outcome.isSure && to[0] === from && ref.kind !== 'calls') continue
      add({ from, kind: ref.kind, name: kept(ref.name), file: file.path, line: ref.line, isSure: outcome.isSure, to, ...(outcome.total > to.length && { total: outcome.total }) })
      if (ref.kind === 'extends' && outcome.isSure && outcome.to[0]!.raw.kind === 'variable') for (const link of this.behind(file, ref, from)) add(link)
    }
    const evaluator = this.groups.get(file.facts.language)?.evaluator
    for (const d of evaluator ? file.definitions : []) {
      const found = d.raw.fills && evaluator!.bounded(file, () => evaluator!.find(d.raw.fills!, file))
      const filled = [...(found?.state === 'known' ? new Set(found.defs) : []), ...(evaluator!.bounded(file, () => evaluator!.rules.fillsOf?.(d)) ?? [])]
      for (const to of filled) if (to !== d) add({ from: d.id, kind: 'fills', name: d.raw.name, file: file.path, line: d.raw.line, isSure: true, to: [to.id] })
    }
    for (const [at, from] of (evaluator ? file.facts.imports : []).entries()) {
      // In Python `from pkg import client` takes in pkg/client.py.
      const value = evaluator!.bounded(file, () => evaluator!.evaluate({ is: 'import', at }, file))
      const files = value?.v === 'module' ? value.files : evaluator!.rules.filesOf(file, from)
      if (!files || typeof files === 'string') continue
      for (const target of files) if (target !== file && this.repo.files.has(target.path)) add({ from: from.by === undefined ? file.path : file.definitions[from.by]!.id, kind: 'imports', name: from.from, file: file.path, line: from.line, isSure: true, to: [target.path] })
    }
    return links
  }

  private partOf(file: LinkedFile): { definitions: Definition[]; links: CodeLink[]; unread: Unread[] } {
    const evaluator = this.groups.get(file.facts.language)?.evaluator
    const definitions = file.definitions.map((d): Definition => {
      const owner = this.ownerOf(d)
      const { name, kind, line, end, signature, isExported } = d.raw
      const calledBy = evaluator?.bounded(file, () => contractOf(d, evaluator, owner))
      return { id: d.id, name, kind, file: file.path, line, end, ...(owner && { owner: owner.id }), signature, ...(isExported && { isExported }), ...(calledBy && { calledBy }) }
    })
    const { language, errors } = file.facts
    const unread: Unread[] = [...(language === '' ? [{ file: file.path, why: 'language' as const }] : []), ...(errors.length > 0 ? [{ file: file.path, why: 'syntax' as const, lines: errors }] : [])]
    return { definitions, links: this.linksOf(file), unread }
  }

  /** Asked of all files at once, before the first link. */
  private prepare(): void {
    for (const { evaluator } of new Set(this.groups.values())) evaluator.rules.prepare?.()
    this.findReplaced()
    // Each file begins with the same, now and after an edit.
    this.forget()
  }

  /** All of it together. `betweenFiles`: see `Indexer`. */
  index(betweenFiles?: () => void): CodeIndex {
    this.prepare()
    const index: CodeIndex = { files: [], definitions: [], links: [], unread: [...this.unread], words: {} }
    const names = new Set<string>()
    for (const file of this.repo.files.values()) {
      betweenFiles?.()
      const { language } = file.facts
      const part = this.partOf(file)
      for (const d of part.definitions) {
        index.definitions.push(d)
        names.add(lastPart(d.name))
      }
      for (const link of part.links) index.links.push(link)
      for (const u of part.unread) index.unread.push(u)
      index.files.push({ path: file.path, ...(language !== '' && language !== 'config' && { language }) })
    }
    const words = new Map<string, string[]>()
    for (const { path, facts } of this.repo.files.values()) {
      for (const word of facts.words?.split('\n') ?? []) {
        if (!names.has(word)) continue
        const files = words.get(word)
        if (files) files.push(path)
        else words.set(word, [path])
      }
    }
    index.words = Object.fromEntries(words)
    this.forget()
    return index
  }

  /**
   * An index in which these files have another version, of which no other file can see that it is another one. Only their own links are made, so
   * the linker needs to know no more than the files of their languages.
   */
  patch(old: CodeIndex, changed: ReadonlySet<string>): CodeIndex {
    this.prepare()
    const parts = new Map([...changed].map((path) => [path, this.partOf(this.repo.files.get(path)!)]))
    const place = new Map(old.files.map(({ path }, i) => [path, i]))
    /** The new ones in the place of the old ones, so that all stands as after a first reading. */
    const put = <T extends { file: string }>(list: readonly T[], of: (part: ReturnType<Linker['partOf']>) => readonly T[]): T[] => {
      const news = [...parts].map(([path, part]) => [place.get(path)!, of(part)] as const).sort((a, b) => a[0] - b[0])
      const out: T[] = []
      const until = (at: number): void => {
        while (news.length > 0 && news[0]![0] < at) for (const x of news.shift()![1]) out.push(x)
      }
      for (const x of list) {
        if (changed.has(x.file)) continue
        until(place.get(x.file) ?? -1)
        out.push(x)
      }
      until(Infinity)
      return out
    }
    const words: CodeIndex['words'] = { ...old.words }
    const names = new Set(old.definitions.map((d) => lastPart(d.name)))
    for (const path of changed) {
      const now = new Set(this.repo.files.get(path)!.facts.words?.split('\n').filter((w) => names.has(w)))
      for (const [word, files] of Object.entries(words)) if (files.includes(path) && !now.has(word)) words[word] = files.filter((f) => f !== path)
      for (const word of now) {
        const files = Object.hasOwn(words, word) ? words[word]! : []
        if (!files.includes(path)) words[word] = [...files, path].sort((a, b) => place.get(a)! - place.get(b)!)
      }
      for (const word of Object.keys(words)) if (words[word]!.length === 0) delete words[word]
    }
    this.forget()
    return { files: old.files, definitions: put(old.definitions, (p) => p.definitions), links: put(old.links, (p) => p.links), unread: put(old.unread, (p) => p.unread), words }
  }

  private forget(): void {
    for (const { evaluator } of this.groups.values()) evaluator.forget()
  }
}

/** The languages that can use each other's names, for each of these; and the settings that all of them ask. */
export const languagesWith = (languages: Iterable<string>): ReadonlySet<string> => {
  const own = new Set(languages)
  return new Set(['config', ...own, ...GROUPS.filter((g) => [...g.languages].some((l) => own.has(l))).flatMap((g) => [...g.languages])])
}

export const createIndex = (facts: ReadonlyMap<string, FileFacts>, unread: readonly Unread[] = [], paths: Iterable<string> = facts.keys()): CodeIndex => new Linker(facts, paths, unread).index()

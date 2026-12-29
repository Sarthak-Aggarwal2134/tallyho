// The further languages: a name is found by an import that says it, in the same folder, or in a file that is included. When only the name fits,
// it stays unsure.
import { folderOf, join, type Repo } from './repo'
import { allOf, type Evaluator, type Found, type Known, type LinkedFile, NONE, type Rules, UNKNOWN } from './values'

interface Ways {
  /** All files of a package share their names, whichever folders they are in. `isNested`: and see those of the packages around theirs. */
  byPackage?: true
  isNested?: true
  /** Files are taken in by their path. */
  endings?: readonly string[]
}

/** They begin with a function of this name. */
const HAS_MAIN: ReadonlySet<string> = new Set(['java', 'csharp', 'rust', 'cpp'])
/** A file that takes in more than this takes in everything. */
const MAX_TAKEN_IN = 2_000
const stemOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.\w+$/, '')

export const commonRules = (ways: Ways) =>
  function create(repo: Repo, languages: ReadonlySet<string>): Rules {
    const top = new Map<string, Known[]>()
    const added = new Map<string, Known[]>()
    const byBase = new Map<string, LinkedFile[]>()
    const put = <V>(map: Map<string, V[]>, key: string, value: V): void => void (map.get(key)?.push(value) ?? map.set(key, [value]))
    const isTop = (d: Known): boolean => d.raw.owner === undefined || d.file.definitions[d.raw.owner]!.raw.kind === 'namespace'
    for (const file of repo.ofLanguages(languages)) {
      put(byBase, stemOf(file.path), file)
      for (const d of file.definitions) {
        if (d.raw.ownerName !== undefined) put(added, d.raw.ownerName, d)
        else if (isTop(d) && d.raw.kind !== 'namespace') put(top, d.raw.name, d)
      }
    }
    let evaluator: Evaluator | undefined
    const found = (defs: readonly Known[]): Found => (defs.length === 0 ? UNKNOWN : allOf(evaluator, defs))
    const taken = new Map<string, readonly LinkedFile[] | 'outside'>()
    /** The files that a path means: `shop.orders.Client` is …/shop/orders/Client.java, `net/client.h` a file that ends so. */
    const filesOf = (file: LinkedFile, from: string): readonly LinkedFile[] | 'outside' => {
      const key = `${folderOf(file.path)}\0${from}`
      const known = taken.get(key)
      if (known) return known
      let files: readonly LinkedFile[] = []
      if (ways.endings) {
        const beside = join(folderOf(file.path), from)
        const own = ['', ...ways.endings].map((e) => repo.files.get(`${beside ?? ''}${e}`)).find((x) => x !== undefined)
        if (own) files = [own]
        else {
          const base = stemOf(from)
          const ending = `/${from.replace(/^(?:\.\.?\/)+/, '')}`
          files = (byBase.get(base) ?? []).filter((f) => ['', ...ways.endings!].some((e) => `/${f.path}`.endsWith(`${ending}${e}`)))
        }
      } else {
        const parts = from.split('.').filter((x) => !['crate', 'self', 'super'].includes(x))
        // The name is of a class in the file, or of the file itself.
        for (const size of [parts.length, parts.length - 1]) {
          const path = parts.slice(0, size).join('/')
          if (files.length > 0 || path === '') continue
          files = (byBase.get(parts[size - 1]!) ?? []).filter((f) => `/${f.path.replace(/\.\w+$/, '')}`.toLowerCase().endsWith(`/${path}`.toLowerCase()))
        }
      }
      const result = files.length > 0 ? files : 'outside'
      taken.set(key, result)
      return result
    }

    const seen = new Map<LinkedFile, { files: Set<LinkedFile>; stems: Set<string> }>()
    /** All files that one takes in as a whole, and those that these take in; and their paths without the ending. */
    const seenFrom = (file: LinkedFile): { files: Set<LinkedFile>; stems: Set<string> } => {
      const known = seen.get(file)
      if (known) return known
      const all = new Set<LinkedFile>()
      const queue = [file]
      for (let at = queue.pop(); at !== undefined && all.size < MAX_TAKEN_IN; at = queue.pop()) {
        for (const { from, name } of at.facts.imports) {
          const files = name === undefined || name === '*' ? filesOf(at, from) : 'outside'
          for (const x of files === 'outside' ? [] : files) if (!all.has(x)) queue.push(x)
          if (files !== 'outside') for (const x of files) all.add(x)
        }
      }
      const result = { files: all, stems: new Set([...all].map((f) => stemOf(f.path))) }
      seen.set(file, result)
      return result
    }

    return {
      start: (e) => void (evaluator = e),
      filesOf(file, { from, name }) {
        // `use Shop\\Orders\\Client`, wherever the file of it lies.
        const [own] = name === undefined || !ways.byPackage ? [] : (top.get(name) ?? []).filter((d) => `${d.file.facts.package ?? ''}.${name}` === from)
        if (own) return [own.file]
        const files = filesOf(file, from)
        // Brought by its name, and no file is called so: it can still be here.
        return files === 'outside' && name !== undefined && name !== '*' && top.has(name) ? undefined : files
      },
      free(file, name) {
        if (name === '') return UNKNOWN
        const all = top.get(name) ?? []
        // A type of another library; or a local that nothing in the file says more of.
        if (all.length === 0) return /^\p{Lu}/u.test(name) ? NONE : UNKNOWN
        const here = all.filter((d) => d.file === file)
        if (here.length > 0) return found(here)
        if (ways.byPackage) {
          const own = file.facts.package ?? ''
          const beside = all.filter((d) => (d.file.facts.package ?? '') === own)
          if (beside.length > 0) return found(beside)
          const parts = own.split('.')
          const seen = new Set([...(ways.isNested ? parts.map((_, i) => parts.slice(0, i + 1).join('.')) : []), ...file.facts.imports.filter((i) => i.name === undefined || i.name === '*').map((i) => i.from)])
          const named = all.filter((d) => seen.has(d.file.facts.package ?? ''))
          if (named.length > 0) return found(named)
        }
        const { files, stems } = seenFrom(file)
        const named = all.filter((d) => files.has(d.file))
        if (named.length > 0) return found(named)
        // C: what a header names stands in the file beside it.
        const near = ways.endings ? all.filter((d) => stems.has(stemOf(d.file.path))) : []
        if (near.length > 0) return found(near)
        // What it holds is not followed: a method of it would seem sure.
        return { defs: [...all], value: undefined, state: 'partly' }
      },
      exported(e, files, name) {
        for (const file of files) {
          const term = Object.hasOwn(file.facts.exports, name) ? file.facts.exports[name]!.value : undefined
          if (term) return e.find(term, file)
        }
        const all = files.flatMap((f) => (top.get(name) ?? []).filter((d) => d.file === f))
        return found(all)
      },
      moreMembers(d) {
        const all = added.get(d.raw.name) ?? []
        if (all.length === 0 || !['class', 'enum', 'interface'].includes(d.raw.kind)) return []
        const own = all.filter((m) => m.file === d.file)
        if (own.length === all.length || (top.get(d.raw.name) ?? []).length === 1) return all
        return all.filter((m) => folderOf(m.file.path) === folderOf(d.file.path))
      },
      ownerOf: (d) => {
        const types = d.raw.ownerName === undefined ? [] : (top.get(d.raw.ownerName) ?? []).filter((x) => ['class', 'enum', 'interface'].includes(x.raw.kind))
        return types.find((x) => x.file === d.file) ?? types.find((x) => folderOf(x.file.path) === folderOf(d.file.path)) ?? (types.length === 1 ? types[0] : undefined)
      },
      constructors: [],
      callsDown: true,
      hasOverloads: true,
      byContract: ({ raw, file }) => (HAS_MAIN.has(file.facts.language) && ['main', 'Main'].includes(raw.name) && (raw.kind === 'function' || raw.kind === 'method') ? 'language' : undefined)
    }
  }

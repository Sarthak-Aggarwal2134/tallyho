// All files of a repo with their facts, and what is looked up in all of them.
import type { FileFacts } from '../facts'
import type { Known, LinkedFile } from './values'

/** The folder of a path; '' for the root. */
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))
/** `a/b` and `../c` to `a/c`; undefined when it leads out of the repo. */
export function join(folder: string, path: string): string | undefined {
  const parts = folder === '' ? [] : folder.split('/')
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.length === 0) return undefined
    else parts.pop()
  }
  return parts.join('/')
}
/** From a folder up to the root. */
export function* upFrom(folder: string): Generator<string> {
  for (let at = folder; ; at = folderOf(at)) {
    yield at
    if (at === '') return
  }
}

export class Repo {
  readonly files = new Map<string, LinkedFile>()
  /** Every path of the repo, those without facts too. */
  readonly paths: ReadonlySet<string>
  private readonly names = new Map<string, Map<string, Known[]>>()

  constructor(facts: ReadonlyMap<string, FileFacts>, paths: Iterable<string>) {
    this.paths = new Set(paths)
    for (const [path, own] of facts) {
      const file: LinkedFile = { path, facts: own, definitions: [] }
      const ids = new Map<string, number>()
      for (const raw of own.definitions) {
        // The one around it can stand below: a method of an object, whose name was read later.
        const names = [raw.name]
        const passed = new Set([raw])
        for (let at = raw.owner; at !== undefined; at = own.definitions[at]!.owner) {
          const outer = own.definitions[at]!
          if (passed.has(outer)) break
          passed.add(outer)
          names.unshift(outer.name)
        }
        if (raw.ownerName !== undefined && raw.owner === undefined) names.unshift(raw.ownerName)
        const id = `${path}#${names.join('.')}`
        const count = (ids.get(id) ?? 0) + 1
        ids.set(id, count)
        file.definitions.push({ id: count === 1 ? id : `${id}~${count}`, file, raw })
      }
      this.files.set(path, file)
    }
  }

  /** The files of these languages. */
  *ofLanguages(languages: ReadonlySet<string>): Generator<LinkedFile> {
    for (const file of this.files.values()) if (languages.has(file.facts.language)) yield file
  }

  /** Definitions by name, of a group of languages that can call each other. */
  named(group: string, languages: ReadonlySet<string>, name: string): readonly Known[] {
    let names = this.names.get(group)
    if (!names) {
      names = new Map()
      this.names.set(group, names)
      for (const file of this.ofLanguages(languages)) {
        for (const d of file.definitions) {
          const list = names.get(d.raw.name)
          if (list) list.push(d)
          else names.set(d.raw.name, [d])
        }
      }
    }
    return names.get(name) ?? []
  }
}

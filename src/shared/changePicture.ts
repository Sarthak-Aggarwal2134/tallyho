// What Claude says of a change and what the app found, as one: git has the files, Claude the words, the code graph who relies on them.
// Claude's paths are text from outside: they are compared here, and opened only through main, which checks them.
import type { ChangedFile, ChangeImpact, Dependant, UsingFunction } from './changeImpact'
import type { AffectedPlace, FileChange, TicketSummary } from './summary'

export interface ChangedCard extends ChangedFile {
  /** Claude's words on it: none when Claude has not described it, and now and then more than one entry. */
  words: FileChange[]
  /** False when the code graph does not know it; absent without a graph. */
  isInGraph?: boolean
  /** The graph knows it, and some of its changed lines lie in nothing that the graph knows. */
  isUnsure?: true
  /** Changed files that it relies on itself. */
  reliesOn: string[]
}

/** A place that Claude looked at. */
export interface CheckedPlace extends AffectedPlace {
  /** The changed files it comes from; empty when it is the change as a whole. */
  cards: string[]
  /** Claude named a file that git does not list as changed. */
  isFromUnchanged?: true
  /** What the code graph found in the same file. */
  functions: UsingFunction[]
}

export interface FoundFolder {
  /** Empty for the root of the repository. */
  folder: string
  files: Dependant[]
}

export interface ChangePicture {
  /** Those with Claude's words first, in Claude's order. */
  changed: ChangedCard[]
  /** Files that Claude described and git does not list as changed: undone since, or merged already. */
  notChanged: FileChange[]
  /** Those that need the user first. Null: nobody has looked. Empty: Claude looked and found nothing. */
  checked: CheckedPlace[] | null
  /** What the graph found and Claude did not name, by folder, the fullest first. Tests are apart. */
  found: FoundFolder[]
  tests: Dependant[]
  /** They use a class, file or function of which only another part may have changed. */
  partly: Dependant[]
  /** Files one step further on. */
  further: Dependant[]
}

const ORDER: Record<AffectedPlace['effect'], number> = { unclear: 0, changes: 1, safe: 2 }
const NOTHING: ChangeImpact = { unknown: [], unsure: [], direct: [], partly: [], among: [], further: [] }

/**
 * A path as git writes it, from the root of the repository: Claude writes it so, with `./`, or absolute in the ticket's folder
 * or in the main one. Null for one that is anywhere else. `roots`: these folders, the ticket's first, as it can lie in the other.
 */
export function repoPath(path: string, roots: readonly string[]): string | null {
  let rest = path.trim()
  if (rest.startsWith('/')) {
    const root = roots.map((r) => `${r.replace(/\/+$/, '')}/`).find((r) => rest.startsWith(r))
    if (root === undefined) return null
    rest = rest.slice(root.length)
  }
  const parts: string[] = []
  for (const part of rest.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.length > 0 ? parts.join('/') : null
}

export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))
/** A folder of its own repository ends in a slash. */
export const fileNameOf = (path: string): string => /[^/]+\/?$/.exec(path)?.[0] ?? path

/** Files by the folder they are in, the fullest first. */
export function byFolder<T extends { path: string }>(files: readonly T[]): Array<{ folder: string; files: T[] }> {
  const folders = new Map<string, T[]>()
  for (const f of files) {
    const list = folders.get(folderOf(f.path))
    if (list) list.push(f)
    else folders.set(folderOf(f.path), [f])
  }
  return [...folders].map(([folder, list]) => ({ folder, files: list })).sort((a, b) => b.files.length - a.files.length || (a.folder < b.folder ? -1 : 1))
}

/** `files`: null while git has not answered. Then there are Claude's words alone, and nothing is said against them. */
export function changePicture(
  { files, impact }: { files: readonly ChangedFile[] | null; impact?: ChangeImpact | undefined },
  summary: Pick<TicketSummary, 'changes' | 'affected'> | null,
  roots: readonly string[]
): ChangePicture {
  const { unknown, unsure, direct, partly, among, further } = impact ?? NOTHING
  const own = new Set(files?.map((f) => f.path))

  const words = new Map<string, FileChange[]>()
  const notChanged: FileChange[] = []
  for (const change of (files && summary?.changes) ?? []) {
    const path = repoPath(change.file, roots)
    if (path === null || !own.has(path)) notChanged.push(change)
    else words.set(path, [...(words.get(path) ?? []), change])
  }
  const [notInGraph, notSure] = [new Set(unknown), new Set(unsure)]
  const relies = new Map(among.map((d) => [d.path, d.from]))
  const place = new Map([...words.keys()].map((path, i) => [path, i]))
  const changed = (files ?? [])
    .map((f): ChangedCard => ({ ...f, words: words.get(f.path) ?? [], ...(impact && { isInGraph: !notInGraph.has(f.path) }), ...(notSure.has(f.path) && { isUnsure: true as const }), reliesOn: relies.get(f.path) ?? [] }))
    .sort((a, b) => (place.get(a.path) ?? Infinity) - (place.get(b.path) ?? Infinity) || 0)

  const graph = new Map([...further, ...partly, ...direct].map((d) => [d.path, d]))
  /** What Claude has checked: this file, for that changed file, or for all of them. */
  const claims = new Map<string, Set<string> | 'all'>()
  const claim = (file: string, from: string | undefined): void => {
    const known = claims.get(file)
    if (from === undefined || known === 'all') claims.set(file, 'all')
    else claims.set(file, new Set([...(known ?? []), from]))
  }
  const checked =
    summary?.affected === undefined
      ? null
      : summary.affected
          .map((a): CheckedPlace => {
            const at = a.file === undefined ? null : repoPath(a.file, roots)
            const found = at === null ? undefined : graph.get(at)
            const from = a.from === undefined ? null : repoPath(a.from, roots)
            const isKnown = from !== null && (files === null || own.has(from))
            if (at !== null && (isKnown || a.from === undefined)) claim(at, from ?? undefined)
            // Without a changed file from Claude, the graph may know from which it comes. "The change as a whole" is Claude's word, and stays.
            const cards = isKnown ? [from] : a.from === undefined ? [] : (found?.from ?? [])
            return { ...a, ...(at !== null && { file: at }), cards, ...(files !== null && a.from !== undefined && !isKnown && { isFromUnchanged: true as const }), functions: found?.functions ?? [] }
          })
          .sort((a, b) => ORDER[a.effect] - ORDER[b.effect])

  // Named from one changed file, a place says nothing of the others that it relies on.
  const rest = (list: readonly Dependant[]): Dependant[] =>
    list.flatMap((d) => {
      const known = claims.get(d.path)
      if (known === undefined) return d
      const from = known === 'all' ? [] : d.from.filter((path) => !known.has(path))
      return from.length > 0 ? { ...d, from } : []
    })
  const left = rest(direct)
  return {
    changed,
    notChanged,
    checked,
    found: byFolder(left.filter((d) => !d.isTest)),
    tests: left.filter((d) => d.isTest),
    partly: rest(partly),
    further: rest(further)
  }
}

/** What each changed file affects: the places Claude checked, the files the graph found beside them, and those that may be. */
export function affectedBy(picture: ChangePicture, path: string): { places: CheckedPlace[]; files: Dependant[]; maybe: Dependant[] } {
  const comesFrom = (d: Dependant): boolean => d.from.includes(path)
  return {
    places: (picture.checked ?? []).filter((c) => c.cards.includes(path)),
    files: [...picture.found.flatMap((f) => f.files), ...picture.tests].filter(comesFrom),
    maybe: picture.partly.filter(comesFrom)
  }
}

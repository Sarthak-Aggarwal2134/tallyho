// Keeps the indexes of a few folders up to date. What a file says is kept by its content, so worktrees of one repo share nearly all of it, and
// an edit costs one file. Facts are packed but for the time in which links are made of them. Runs in a process of its own.
import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { type CodeIndex, type Definition, isLinked, type Search, type Unread, type UnreadReason, type Users } from '@shared/codeIndex'
import { GitError } from '../git/git'
import type { FileFacts } from './facts'
import { blobName, ignoredIn, listCommit, listFiles, lookAt, MAX_FILE_BYTES, MAX_FILES, readBlobs, readBytes, readWhole, textOf, wayIn } from './files'
import { kindOf } from './languages'
import { languagesWith, Linker } from './link/linker'
import { marksIn, mayHave } from './marks'
import { pack, type Packed, unpack } from './packed'
import { type Reader, ReaderCrash } from './read/reader'
import { type InWords, searchFor } from './search'
import { surfaceOf } from './surface'

/** `marks`: of one that was opened, and that is nothing to read for the index, which words it has all the same. */
type Facts = Packed | { why: UnreadReason; marks?: Uint32Array }
/** Of a file with more words, such as a program, they are not kept: it is opened to look for one. */
const MAX_MARKS = 20_000

interface FileState {
  stamp: string
  /** By which its facts are known: the kind of file, and the name of its content. */
  key: string
  facts: Facts
}
const LEFT: FileState = { stamp: 'left', key: '', facts: { why: 'unreadable' } }
const ABSENT: FileState = { stamp: 'absent', key: '', facts: { why: 'absent' } }

interface FolderState {
  files: Map<string, FileState>
  /** What was not looked into without git. */
  left: Unread[]
  index: CodeIndex | undefined
}

export interface Took {
  /** How many files were read, as nothing was known of their content. */
  read: number
  /** How many were linked again: all, those that changed, or none. */
  linked: number
  ms: number
}

const MAX_FOLDERS = 4
/** With more of them all is linked again: a branch was changed, and it takes as long to compare. */
const MAX_REPLACED = 50
/** Packed facts are kept up to so many bytes, whichever folders they are of: those of some 10,000 files. */
const MAX_KEPT_BYTES = 64_000_000

/** Of files that were searched the bytes are kept, up to so many: a common name stands in hundreds, and to open them takes longer than to look. */
const MAX_HELD_BYTES = 16_000_000

export class Indexer {
  /** By kind of file and name of its content; the one used last is last. */
  private readonly known = new Map<string, Packed>()
  private kept = 0
  private readonly folders = new Map<string, FolderState>()
  /** By the state of a file, which is another one as soon as the file changes. The one used last is last. */
  private readonly searched = new Map<FileState, Uint8Array>()
  private searchedBytes = 0
  took: Took = { read: 0, linked: 0, ms: 0 }

  private readonly maxKept: number
  private readonly maxFiles: number
  private readonly avoid: ReadonlySet<string>
  private readonly betweenFiles: () => void

  /** `avoid`: contents that broke a grammar before. `betweenFiles`: is asked again and again while it works, and stops it with an error. */
  constructor(
    private readonly reader: Reader,
    o: { avoid?: ReadonlySet<string>; betweenFiles?(): void; maxKept?: number; maxFiles?: number } = {}
  ) {
    this.avoid = o.avoid ?? new Set()
    this.betweenFiles = o.betweenFiles ?? (() => undefined)
    this.maxKept = o.maxKept ?? MAX_KEPT_BYTES
    this.maxFiles = o.maxFiles ?? MAX_FILES
  }

  /** What this content says in a file of this name. */
  private async factsOf(path: string, blob: string, bytes: () => Uint8Array | undefined): Promise<Facts> {
    const key = keyOf(path, blob)
    const hit = this.known.get(key)
    if (hit) {
      this.known.delete(key)
      this.known.set(key, hit)
      return hit
    }
    const own = this.avoid.has(blob) ? undefined : bytes()
    if (!own) return { why: 'unreadable' }
    const text = textOf(own)
    this.betweenFiles()
    this.took.read++
    if (typeof text !== 'string') {
      const marks = marksIn(own)
      return marks.length > MAX_MARKS ? text : { ...text, marks }
    }
    const facts = pack(
      await this.reader.read(path, text).catch((e: unknown) => {
        if (e instanceof ReaderCrash) e.blob = blob
        throw e
      }),
      text
    )
    this.known.set(key, facts)
    this.kept += facts.size
    for (const [oldest, { size }] of this.known) {
      if (this.kept <= this.maxKept) break
      this.known.delete(oldest)
      this.kept -= size
    }
    return facts
  }

  /** The folder as it is now, with what is not committed. */
  async now(dir: string): Promise<CodeIndex> {
    const start = performance.now()
    this.took = { read: 0, linked: 0, ms: 0 }
    const before = this.folders.get(dir)
    const state: FolderState = before ?? { files: new Map(), left: [], index: undefined }
    const files = new Map<string, FileState>()
    const changed: string[] = []
    const { paths, absent, left } = await listFiles(dir)
    const root = realpathSync(dir)
    const way = wayIn(root)
    for (const [i, path] of paths.entries()) {
      const full = join(root, path)
      const old = state.files.get(path)
      const look = way(path) === 'link' ? { why: 'link' as const } : lookAt(full.replace(/\/$/, ''))
      // Past the most that there is room for, they are only named.
      const named = !look ? (absent.has(path) ? ABSENT : undefined) : i >= this.maxFiles ? LEFT : undefined
      if (named) {
        files.set(path, named)
        if (old !== named) changed.push(path)
        continue
      }
      if (!look) continue
      if ('why' in look) {
        files.set(path, { stamp: look.why, key: '', facts: look })
        if (old?.stamp !== look.why) changed.push(path)
        continue
      }
      if (old?.stamp === look.stamp) {
        files.set(path, old)
        continue
      }
      const bytes = readBytes(full)
      // It went while it was read: as if it had never been listed.
      if (!bytes) {
        if (!lookAt(full)) continue
        files.set(path, { stamp: look.stamp, key: '', facts: { why: 'unreadable' } })
        changed.push(path)
        continue
      }
      const blob = blobName(bytes)
      const key = keyOf(path, blob)
      // Only touched.
      if (old?.key === key) {
        files.set(path, { ...old, stamp: look.stamp })
        continue
      }
      files.set(path, { stamp: look.stamp, key, facts: await this.factsOf(path, blob, () => bytes) })
      changed.push(path)
    }
    // What went on the way counted as deleted: of a folder that is gone that would be an answer about half of it.
    if (!isStill(dir, root)) throw new Error('The folder went away while its code was read.')
    const isSameList = files.size === state.files.size && [...files.keys()].every((path) => state.files.has(path)) && left.join('\0') === state.left.map((u) => u.file).join('\0')
    state.left = left.map((file) => ({ file, why: 'left' }))
    if (!state.index || !isSameList || (changed.length > 0 && !this.patch(state, files, changed))) {
      // The old one goes first: there is no need to have room for two.
      state.index = undefined
      state.index = this.link(new Map([...files].map(([path, { facts }]) => [path, facts])), state.left)
      this.took.linked = files.size
    }
    state.files = files
    this.folders.delete(dir)
    this.folders.set(dir, state)
    for (const oldest of [...this.folders.keys()].slice(0, Math.max(0, this.folders.size - MAX_FOLDERS))) this.folders.delete(oldest)
    this.took.ms = Math.round(performance.now() - start)
    return state.index
  }

  /** Where the word stands by which this definition is known, in the files as they are at this moment. When nothing is found, what was not looked at is said. */
  async search(dir: string, index: CodeIndex, own: Definition, users: Users, words?: InWords): Promise<Search> {
    const { files, left } = this.folders.get(dir)!
    const root = realpathSync(dir)
    const way = wayIn(root)
    const read = (path: string): ReturnType<typeof readWhole> => {
      const state = files.get(path)!
      if (state === ABSENT) return { why: 'absent' }
      const hit = this.searched.get(state)
      if (hit) this.searched.delete(state)
      const found = hit ?? readWhole(root, path, way, (p) => files.has(p))
      // Without a key nobody knows whether it is still the same one.
      if (found && !('why' in found) && (hit || state.key !== '')) this.keep(state, found, hit !== undefined)
      return found
    }
    const search = searchFor(index, own, users, { files: [...files.keys()], read, mayHave: (word) => hasMark(files, word), ...(words && { words }) })
    if (isLinked(users) || search.total > 0) return search
    const ignored = await ignoredIn(root).catch((e: unknown) => {
      if (e instanceof GitError && !e.isTooLong) return []
      throw e
    })
    return { ...search, unread: [...search.unread, ...left, ...ignored.map((file): Unread => ({ file, why: 'ignored' }))] }
  }

  /** Lines of a file that the index has, as they are at this moment, from the first one asked for to the last. Undefined for any other path. */
  lines(dir: string, file: string, from: number, to: number): string[] | undefined {
    if (!this.folders.get(dir)?.files.has(file)) return undefined
    const root = realpathSync(dir)
    const bytes = wayIn(root)(file) === 'own' ? readBytes(join(root, file)) : undefined
    const text = bytes && textOf(bytes)
    return typeof text === 'string' ? text.split('\n').slice(from - 1, to) : undefined
  }

  /** The lines of a file as the index has read it. Undefined for any other path, and when the file is another one by now: its lines would not be those of the answer. */
  asRead(dir: string, file: string): string[] | undefined {
    const state = this.folders.get(dir)?.files.get(file)
    if (!state || state.key === '') return undefined
    const root = realpathSync(dir)
    const bytes = this.searched.get(state) ?? (wayIn(root)(file) === 'own' ? readBytes(join(root, file)) : undefined)
    if (!bytes || keyOf(file, blobName(bytes)) !== state.key) return undefined
    const text = textOf(bytes)
    return typeof text === 'string' ? text.split('\n') : undefined
  }

  private keep(state: FileState, bytes: Uint8Array, isHere: boolean): void {
    this.searched.set(state, bytes)
    if (!isHere) this.searchedBytes += bytes.length
    for (const [oldest, { length }] of this.searched) {
      if (this.searchedBytes <= MAX_HELD_BYTES) break
      this.searched.delete(oldest)
      this.searchedBytes -= length
    }
  }

  /** Puts the new versions in the place of the old ones, when no other file can see a difference. */
  private patch(state: FolderState, files: ReadonlyMap<string, FileState>, changed: readonly string[]): boolean {
    if (changed.length > MAX_REPLACED) return false
    const languages: string[] = []
    for (const path of changed) {
      const [old, now] = [state.files.get(path)!.facts, files.get(path)!.facts]
      if ('why' in old || 'why' in now || !looksSame(unpack(old), unpack(now))) return false
      languages.push(now.language)
    }
    const asked = languagesWith(languages)
    const facts = new Map([...files].flatMap(([path, { facts: own }]): Array<[string, FileFacts]> => ('why' in own || !asked.has(own.language) ? [] : [[path, unpack(own)]])))
    state.index = new Linker(facts, files.keys()).patch(state.index!, new Set(changed))
    this.took.linked = changed.length
    return true
  }

  /** The repo as it was at a commit. Nothing is checked out: git gives the contents that are not known yet. */
  async at(dir: string, commit: string): Promise<CodeIndex> {
    const start = performance.now()
    this.took = { read: 0, linked: 0, ms: 0 }
    const list = await listCommit(dir, commit)
    const same = this.asCommitted(dir, list)
    if (same) return same
    const missing = list.slice(0, this.maxFiles).filter(({ path, blob, size }) => size !== undefined && size <= MAX_FILE_BYTES && !this.known.has(keyOf(path, blob)))
    const contents = await readBlobs(dir, [...new Set(missing.map((f) => f.blob))])
    const all = new Map<string, Facts>()
    for (const [i, { path, blob, size }] of list.entries()) {
      const isKnown = this.known.has(keyOf(path, blob))
      // A clone without all contents: what is missing is not fetched.
      const isMissing = !isKnown && (size === undefined || (size <= MAX_FILE_BYTES && !contents.has(blob)))
      all.set(path, i >= this.maxFiles ? LEFT.facts : isMissing ? ABSENT.facts : (size ?? 0) > MAX_FILE_BYTES ? { why: 'large' } : await this.factsOf(path, blob, () => contents.get(blob)))
    }
    const index = this.link(all)
    this.took.linked = all.size
    this.took.ms = Math.round(performance.now() - start)
    return index
  }

  /** The index of the folder, when nothing in it differs from the commit: there is no need to make links twice. */
  private asCommitted(dir: string, list: Awaited<ReturnType<typeof listCommit>>): CodeIndex | undefined {
    const state = this.folders.get(dir)
    const names = new Map(list.map((f) => [f.path, f]))
    for (const [path, { key, facts }] of state?.files ?? []) {
      const own = names.get(path)
      // Links and repos inside of it are not in the list of a commit.
      if (!own && 'why' in facts && (facts.why === 'link' || facts.why === 'submodule')) continue
      if (!own || ((own.size ?? 0) > MAX_FILE_BYTES ? !('why' in facts) : key !== keyOf(path, own.blob))) return undefined
      names.delete(path)
    }
    return names.size === 0 ? state?.index : undefined
  }

  /** Opens all facts, for as long as it takes. */
  private link(all: ReadonlyMap<string, Facts>, left: readonly Unread[] = []): CodeIndex {
    const facts = new Map<string, FileFacts>()
    const unread: Unread[] = [...left]
    for (const [path, own] of all) {
      this.betweenFiles()
      if ('why' in own) unread.push({ file: path, why: own.why })
      else facts.set(path, unpack(own))
    }
    return new Linker(facts, all.keys(), unread).index(this.betweenFiles)
  }

  /** Lets go of a folder that is gone. */
  forget(dir: string): void {
    this.folders.delete(dir)
  }
}

/** The same folder as at the start. */
function isStill(dir: string, root: string): boolean {
  try {
    return realpathSync(dir) === root
  } catch {
    return false
  }
}

/** Of what the index did not read nobody can say it. */
function hasMark(files: ReadonlyMap<string, FileState>, word: string): (path: string) => boolean {
  const isIn = mayHave(word)
  return (path) => {
    const { facts } = files.get(path)!
    return !facts.marks || isIn(facts.marks)
  }
}

const keyOf = (path: string, blob: string): string => `${kindOf(path)}\0${blob}`

function looksSame(old: FileFacts, facts: FileFacts): boolean {
  try {
    return surfaceOf(old) === surfaceOf(facts)
  } catch {
    // Too deep to be compared.
    return false
  }
}

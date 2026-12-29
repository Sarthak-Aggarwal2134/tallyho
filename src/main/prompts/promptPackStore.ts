// The user's prompt packs (spec §5.9 item 6): `<appData>/prompt-packs/*.json`. Everything in that folder is untrusted,
// as with themes: a file is read as text, at most 16 KB of it, and checked with `parsePromptPack` on every list and
// every session launch, so a file edited after its import is judged again. Importing copies a pack in; it never enables it.
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PromptPackImportResult, PromptPackInfo } from '@shared/ipc'
import { parsePromptPack, PROMPT_PACK_MAX_BYTES, type PromptPack } from '@shared/promptPack'
import { capReason, insideFolder, readCappedText, UNREADABLE, type TextRead } from '../untrustedFile'

const TOO_LARGE = 'The prompt pack file is larger than 16 KB.'
const OUTSIDE = 'The file points outside the prompt packs folder.'
const NOT_SAVED = 'The prompt pack could not be saved in the prompt packs folder.'
/** Files read per list, so a huge folder cannot stall the app; the rest are skipped, never read. */
export const MAX_PACK_FILES = 200
const MORE_FILES = `Only the first ${MAX_PACK_FILES} prompt pack files are shown.`

export interface PromptPackStore {
  /** The folder's `.json` files by file name, valid or not: at most MAX_PACK_FILES, then a note without a `file`. */
  list(): Promise<PromptPackInfo[]>
  /**
   * Checks the file at `path`, then copies the validated pack into the folder as `<id>.json`. `beforeReplace` runs with
   * the pack's id once the file has passed its check and before anything in the folder changes; if it throws, nothing
   * is copied and the import rejects with its error.
   */
  importFrom(path: string, beforeReplace?: (id: string) => Promise<void>): Promise<PromptPackImportResult>
  /** The pack with this id as `list` would show it usable, with its content hash, or null: read and checked again each time. */
  get(id: string): Promise<{ pack: PromptPack; hash: string } | null>
}

const readPackText = (path: string): Promise<TextRead> => readCappedText(path, PROMPT_PACK_MAX_BYTES, TOO_LARGE)

/**
 * A pack's content hash: of the checked, cleaned pack, which is what Settings shows and a session gets, so a change of
 * spacing in the file does not count, and any change to its text does.
 */
export const packHash = (pack: PromptPack): string => createHash('sha256').update(JSON.stringify(pack)).digest('hex')

type Entry = { file: string; pack: PromptPack } | { file: string; reason: string }

const invalid = (file: string, reason: string): PromptPackInfo => ({ id: file, name: file, file, problems: [capReason(reason)] })

export function createPromptPackStore(dir: string): PromptPackStore {
  /** Links must resolve inside the folder; anything else is read only after that check. */
  async function readEntry(root: string, file: string): Promise<Entry> {
    const real = await realpath(join(root, file)).catch(() => null)
    if (real === null) return { file, reason: UNREADABLE }
    if (!insideFolder(root, real)) return { file, reason: OUTSIDE }
    const read = await readPackText(real)
    if (!read.ok) return { file, reason: read.reason }
    const parsed = parsePromptPack(read.text)
    return parsed.ok ? { file, pack: parsed.pack } : { file, reason: parsed.reason }
  }

  async function list(): Promise<PromptPackInfo[]> {
    const root = await realpath(dir).catch(() => null)
    if (root === null) return []
    const all = (await readdir(root).catch(() => [] as string[])).filter((f) => f.toLowerCase().endsWith('.json')).sort()
    const files = all.slice(0, MAX_PACK_FILES)
    const entries = await Promise.all(files.map((f) => readEntry(root, f)))
    // Two files with one id: the one named `<id>.json` (where Import writes) wins, then the first by file name.
    const owner = new Map<string, string>()
    for (const e of entries) {
      if ('reason' in e) continue
      if (!owner.has(e.pack.id) || e.file === `${e.pack.id}.json`) owner.set(e.pack.id, e.file)
    }
    const listed = entries.map((e): PromptPackInfo => {
      if ('reason' in e) return invalid(e.file, e.reason)
      const { file, pack } = e
      const head = { id: pack.id, name: pack.name, ...(pack.author !== undefined && { author: pack.author }), file }
      const winner = owner.get(pack.id) ?? file
      if (winner !== file) return { ...head, problems: [capReason(`Same id as another prompt pack file (${winner})`)] }
      return { ...head, problems: [], pack, hash: packHash(pack) }
    })
    return all.length > files.length ? [...listed, { id: '(more files)', name: MORE_FILES, problems: [MORE_FILES] }] : listed
  }

  return {
    list,

    async get(id) {
      const found = (await list()).find((p) => p.pack?.id === id)
      return found?.pack && found.hash !== undefined ? { pack: found.pack, hash: found.hash } : null
    },

    async importFrom(path, beforeReplace) {
      const read = await readPackText(path)
      if (!read.ok) return { ok: false, reason: read.reason }
      const parsed = parsePromptPack(read.text)
      if (!parsed.ok) return { ok: false, reason: capReason(parsed.reason) }
      const { pack } = parsed
      await beforeReplace?.(pack.id)
      // The validated, cleaned pack, not the source bytes. Written beside the target and renamed over it, so a link
      // planted at `<id>.json` is replaced, never written through. The id pattern keeps the name inside the folder.
      const target = join(dir, `${pack.id}.json`)
      const temp = join(dir, `.${pack.id}.${randomUUID()}.tmp`)
      try {
        await mkdir(dir, { recursive: true })
        await writeFile(temp, `${JSON.stringify(pack, null, 2)}\n`, { flag: 'wx' })
        await rename(temp, target)
      } catch {
        await rm(temp, { force: true }).catch(() => undefined)
        return { ok: false, reason: NOT_SAVED }
      }
      return { ok: true, id: pack.id }
    }
  }
}

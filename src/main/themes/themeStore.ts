// The user's theme files (spec §5.6 "Community themes"): `<appData>/themes/*.json`. Everything in that folder is
// untrusted. A file is read as text (never `require`d or imported), at most 64 KB of it, and checked with
// `parseThemeFile` on every list, so a file edited after its import is judged again.
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ThemeImportResult, ThemeInfo } from '@shared/ipc'
import { parseThemeFile, themeWarnings, THEME_FILE_MAX_BYTES, type Theme } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import { builtinThemeInfos, themeInfo } from '@shared/themes/themeInfo'
import { capReason as cap, insideFolder as inside, readCappedText, UNREADABLE, type TextRead } from '../untrustedFile'

export const SAME_AS_BUILTIN = 'Same id as a built-in theme'
const TOO_LARGE = 'The theme file is larger than 64 KB.'
const OUTSIDE = 'The file points outside the themes folder.'
const NOT_SAVED = 'The theme could not be saved in the themes folder.'
/** Files read per list, so a huge folder cannot stall the app; the rest are skipped, never read. */
export const MAX_THEME_FILES = 200
const MORE_FILES = `Only the first ${MAX_THEME_FILES} theme files are shown.`

export interface ThemeStore {
  /**
   * Built-ins first, then the folder's `.json` files by file name, valid or not: at most MAX_THEME_FILES of them, then
   * an entry without a `file` saying the rest were skipped.
   */
  list(): Promise<ThemeInfo[]>
  /** Checks the file at `path`, then copies the validated theme into the folder as `<id>.json`. */
  importFrom(path: string): Promise<ThemeImportResult>
  /** Creates the folder when missing and returns its path; refuses a folder that is a link (opening it must open only it). */
  folder(): Promise<string>
}

const BUILTIN_IDS = new Set(BUILTIN_THEMES.map((t) => t.id))

/** A file that is not a theme: listed under its own name, with the reason and no theme data. */
const invalid = (file: string, reason: string): ThemeInfo => ({ id: file, name: file, origin: 'user', file, problems: [cap(reason)] })

/** One `.json` file from the folder: a theme, or the reason it is not one. */
type Entry = { file: string; theme: Theme } | { file: string; reason: string }

/** At most 64 KB of a regular file, as text (see readCappedText). */
const readThemeText = (path: string): Promise<TextRead> => readCappedText(path, THEME_FILE_MAX_BYTES, TOO_LARGE)

export function createThemeStore(dir: string): ThemeStore {
  /** Links must resolve inside the folder; anything else is read only after that check. */
  async function readEntry(root: string, file: string): Promise<Entry> {
    const real = await realpath(join(root, file)).catch(() => null)
    if (real === null) return { file, reason: UNREADABLE }
    if (!inside(root, real)) return { file, reason: OUTSIDE }
    const read = await readThemeText(real)
    if (!read.ok) return { file, reason: read.reason }
    const parsed = parseThemeFile(read.text)
    return parsed.ok ? { file, theme: parsed.theme } : { file, reason: parsed.reason }
  }

  async function userThemes(): Promise<ThemeInfo[]> {
    const root = await realpath(dir).catch(() => null)
    if (root === null) return []
    const all = (await readdir(root).catch(() => [] as string[])).filter((f) => f.toLowerCase().endsWith('.json')).sort()
    const files = all.slice(0, MAX_THEME_FILES)
    const entries = await Promise.all(files.map((f) => readEntry(root, f)))
    // Two files with one id: the one named `<id>.json` (where Import writes) wins, then the first by file name.
    const owner = new Map<string, string>()
    for (const e of entries) {
      if ('reason' in e || BUILTIN_IDS.has(e.theme.id)) continue
      if (!owner.has(e.theme.id) || e.file === `${e.theme.id}.json`) owner.set(e.theme.id, e.file)
    }
    const listed = entries.map((e): ThemeInfo => {
      if ('reason' in e) return invalid(e.file, e.reason)
      const { file, theme } = e
      // A built-in wins an id collision.
      if (BUILTIN_IDS.has(theme.id)) return themeInfo(theme, 'user', [SAME_AS_BUILTIN], { file, loads: false })
      const winner = owner.get(theme.id) ?? file
      if (winner !== file) return themeInfo(theme, 'user', [cap(`Same id as another theme file (${winner})`)], { file, loads: false })
      // Warnings ("Low contrast", "Accent matches a status colour") never keep a theme out.
      return themeInfo(theme, 'user', themeWarnings(theme), { file, loads: true })
    })
    // One closing entry with no file says the rest were skipped; its id can never be a theme id.
    return all.length > files.length ? [...listed, { id: '(more files)', name: MORE_FILES, origin: 'user', problems: [MORE_FILES] }] : listed
  }

  return {
    async list() {
      return [...builtinThemeInfos(), ...(await userThemes())]
    },

    async importFrom(path) {
      const read = await readThemeText(path)
      if (!read.ok) return { ok: false, reason: read.reason }
      const parsed = parseThemeFile(read.text)
      if (!parsed.ok) return { ok: false, reason: cap(parsed.reason) }
      const { theme } = parsed
      if (BUILTIN_IDS.has(theme.id)) return { ok: false, reason: `${SAME_AS_BUILTIN} ("${theme.id}"). Give the theme its own id and import it again.` }
      // The validated theme, not the source bytes. Written beside the target and renamed over it, so a link planted at
      // `<id>.json` is replaced, never written through. The id pattern keeps the name inside the folder.
      const target = join(dir, `${theme.id}.json`)
      const temp = join(dir, `.${theme.id}.${randomUUID()}.tmp`)
      try {
        await mkdir(dir, { recursive: true })
        await writeFile(temp, `${JSON.stringify(theme, null, 2)}\n`, { flag: 'wx' })
        await rename(temp, target)
      } catch {
        // The window shows the reason, so it is a sentence, never Node's error with its paths.
        await rm(temp, { force: true }).catch(() => undefined)
        return { ok: false, reason: NOT_SAVED }
      }
      return { ok: true, id: theme.id }
    },

    async folder() {
      const found = await mkdir(dir, { recursive: true })
        .then(() => lstat(dir))
        .catch(() => null)
      if (found === null) throw new Error('The themes folder cannot be created.')
      if (!found.isDirectory()) throw new Error('The themes folder is not a plain folder.')
      return dir
    }
  }
}

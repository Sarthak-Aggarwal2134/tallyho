// settings.json: reading it, repairing what was edited by hand, setting aside what is not JSON, and the backup before the
// first save after either. The ticket store hands these on as `readSettings`, `writeSettings` and `settingsNotices`.
import { copyFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { DONE_FOLDER } from '@shared/doneFolder'
import { PROMPT_ADDITION_MAX } from '@shared/promptPack'
import { DEFAULT_WATCHER_TOOLS, WATCHER_TOOL_PATTERN, defaultSettings, firstSettings, jqlError, settingsSchema, unknownSettings, type Settings } from '@shared/settings'
import { shorten } from '@shared/text'
import { closeToOthers, codeOf, UnreadableFileError, unlessMissing, writeAtomic } from './files'

export interface SettingsFile {
  /**
   * While settings.json cannot be read: the settings last read or saved in this run, else an UnreadableFileError. With
   * `fresh` always the error: a save must build on what the file says now.
   */
  read(o?: { fresh?: boolean }): Promise<Settings>
  /** Rejects with an UnreadableFileError while the file cannot be read. A file that needed a repair is copied first. */
  write(s: Settings): Promise<void>
  /** What was repaired in this run, a file that was set aside or could not be read, and settings that nobody knows, in plain words. */
  notices(): string[]
}

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The defaults for a file that cannot say what the user wanted: with the watcher off, as he may have paused it, and the folders of done tickets left. */
const defaultsWatcherOff = (): Settings => ({ ...structuredClone(defaultSettings), watcherEnabled: false, doneFolder: 'leave' })

const own = (o: object, key: string): unknown => (Object.hasOwn(o, key) ? (o as Json)[key] : undefined)

/**
 * One notice for each value in `raw` that `used` does not hold as it was written; `path` names it. `places` are the
 * positions a list's entries had in the file, when some were dropped before.
 */
function replacedNotices(raw: unknown, used: unknown, path: string, places?: number[]): string[] {
  if (isObject(raw) && isObject(used)) return Object.keys(raw).flatMap((k) => replacedNotices(raw[k], own(used, k), `${path}.${k}`))
  if (Array.isArray(raw) && Array.isArray(used)) return raw.flatMap((v, i) => replacedNotices(v, used[i], `${path}[${places?.[i] ?? i}]`))
  if (raw === used) return []
  const where = `${path} in settings.json was`
  if (used === undefined) return [`${where} not valid, so it is left out.`]
  // The one text that is cut, not dropped: the user's own prompt lines.
  if (typeof used === 'string' && used.length === PROMPT_ADDITION_MAX) return [`${where} too long, so it is cut to ${PROMPT_ADDITION_MAX} characters.`]
  return [`${where} not valid, so ${typeof used === 'number' ? used : 'the default'} is used.`]
}

const LIST = new Intl.ListFormat('en-GB')
const MAX_NAMED = 10

/**
 * What this version does not know is kept, and is no repair. But a misspelt name would do nothing without a word: with
 * `watcherEnabld` set to false the watcher runs. The file does not say which version wrote it, so one of a newer one is told of too.
 */
function unknownNotice(saved: object): string[] {
  const names = unknownSettings(saved).map((n) => shorten(n, 60))
  if (names.length === 0) return []
  const more = names.length - MAX_NAMED
  const listed = LIST.format(more > 0 ? [...names.slice(0, MAX_NAMED), `${more} more`] : names)
  const isOne = names.length === 1
  return [
    `settings.json has ${isOne ? 'a setting' : `${names.length} settings`} that this version of the app does not know: ${listed}. ` +
      (isOne ? 'It is misspelt or from a newer version, so it is kept and does nothing.' : 'They are misspelt or from a newer version, so they are kept and do nothing.')
  ]
}

/**
 * A hand-edited value that is not valid is repaired by itself, and reported, so it never resets the rest of the file.
 * The one exception to "the default is used" is the watcher switch: damaged, it means off.
 */
function repairSettings(v: unknown): { settings: Settings; notices: string[] } {
  if (!isObject(v)) {
    return { settings: defaultsWatcherOff(), notices: ['settings.json held no settings, so the defaults are used, with the watcher left off.'] }
  }
  const out: Json = { ...v }
  const notices: string[] = []
  const tools = out['watcherTools']
  if (Array.isArray(tools)) {
    const isTool = (t: unknown): boolean => typeof t === 'string' && WATCHER_TOOL_PATTERN.test(t)
    const good: unknown[] = tools.filter(isTool)
    const bad: unknown[] = tools.filter((t) => !isTool(t))
    // Everything invalid would leave the watcher with no tools at all, so the defaults stand in.
    const defaults = tools.length > 0 && good.length === 0
    out['watcherTools'] = defaults ? [...DEFAULT_WATCHER_TOOLS] : good
    if (bad.length > 0) {
      const names = bad.map((t) => JSON.stringify(t)).join(', ')
      notices.push(`Removed ${bad.length} invalid watcher tool name${bad.length === 1 ? '' : 's'} from settings.json: ${names}.${defaults ? ' The default tools are used.' : ''}`)
    }
  }
  const jql = out['jiraJql']
  if (jql !== undefined && (typeof jql !== 'string' || jqlError(jql) !== undefined)) {
    delete out['jiraJql']
    notices.push('The Jira search (JQL) in settings.json was not valid, so the default is used.')
  }
  if (out['doneFolder'] !== undefined && !DONE_FOLDER.some((choice) => choice === out['doneFolder'])) {
    out['doneFolder'] = 'leave'
    notices.push('doneFolder in settings.json was not valid, so the folders of done tickets are left.')
  }
  // It uses the user's limit, so nothing but a plain yes is one.
  if (out['findMatches'] !== undefined && typeof out['findMatches'] !== 'boolean') {
    out['findMatches'] = false
    notices.push('findMatches in settings.json was not valid, so the app does not look for tickets about the same work.')
  }
  // What the schema refuses: a field, or single entries of a list field (repos, teamHandles).
  const refused = new Map<string, Set<number>>()
  for (const { path } of settingsSchema.safeParse(out).error?.issues ?? []) {
    const field = String(path[0])
    const entries = refused.get(field) ?? new Set<number>()
    if (typeof path[1] === 'number') entries.add(path[1])
    refused.set(field, entries)
  }
  const places = new Map<string, number[]>()
  for (const [field, entries] of refused) {
    const value = out[field]
    if (field === 'watcherEnabled') {
      out[field] = false
      notices.push('watcherEnabled in settings.json was not valid, so the watcher was left off.')
    } else if (Array.isArray(value) && entries.size > 0) {
      out[field] = value.filter((_, i) => !entries.has(i))
      places.set(field, [...value.keys()].filter((i) => !entries.has(i)))
      for (const i of entries) {
        const entry: unknown = value[i]
        const label = isObject(entry) && typeof entry['path'] === 'string' ? ` (${entry['path']})` : ''
        notices.push(`${field}[${i}]${label} in settings.json was not valid, so it is left out.`)
      }
    } else {
      delete out[field]
      notices.push(`${field} in settings.json was not valid, so the default is used.`)
    }
  }
  // What the schema replaces without a word: its own fallbacks, numbers out of range, text that is too long.
  const settings = settingsSchema.parse(out)
  return { settings, notices: [...notices, ...Object.keys(out).flatMap((k) => replacedNotices(out[k], own(settings, k), k, places.get(k)))] }
}

export interface SettingsFileOptions {
  /** For tests: how to wait. */
  wait?(ms: number): Promise<unknown>
}

/** Long enough for an editor that empties the file and then writes it. */
const HALF_WRITTEN_MS = 200

export function createSettingsFile(root: string, o: SettingsFileOptions = {}): SettingsFile {
  const settingsPath = join(root, 'settings.json')
  const wait = o.wait ?? sleep
  /** One read or save of the settings at a time, in call order. */
  let settingsQueue: Promise<unknown> = Promise.resolve()
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const next = settingsQueue.then(run)
    settingsQueue = next.catch(() => undefined)
    return next
  }
  /** The settings last read or saved in this run. */
  let lastGood: Settings | undefined
  /** What the last read of the settings had to repair or do without. */
  let readNotices: string[] = []
  /** Of the settings as they are now, for a save keeps them. */
  let unknown: string[] = []
  /** What happened to the settings once: a later read does not show it, so it is kept until the app is closed. */
  const runNotices = new Set<string>()

  async function readOnce(): Promise<{ json: unknown } | 'missing' | 'not JSON'> {
    const text = await unlessMissing('settings.json', () => readFile(settingsPath, 'utf8'))
    if (text === undefined) return 'missing'
    try {
      return { json: JSON.parse(text) }
    } catch {
      return 'not JSON'
    }
  }

  /** What settings.json holds. An editor that saves in place empties the file first, so "not JSON" is read again after a moment. */
  async function readFound(): ReturnType<typeof readOnce> {
    const found = await readOnce()
    if (found !== 'not JSON') return found
    await wait(HALF_WRITTEN_MS)
    return readOnce()
  }

  /**
   * Copies settings.json to a backup, whose name it gives, then replaces it in one step. There is always a settings.json:
   * a missing one means the defaults, and those would start a watcher the user may have paused.
   */
  async function replaceWithBackup(next: Settings): Promise<string> {
    const backup = `settings.json.bak-${Date.now()}`
    try {
      await copyFile(settingsPath, join(root, backup))
      await closeToOthers(join(root, backup))
      await writeAtomic(settingsPath, next)
    } catch (e) {
      // The original is still in place, so the copy adds nothing, and each new try would leave another.
      await rm(join(root, backup), { force: true }).catch(() => undefined)
      throw e
    }
    return backup
  }

  /** For a file that is not JSON: a new one with the defaults takes its place, and the user's text is kept in a backup. */
  async function setAside(): Promise<Settings> {
    const fresh = defaultsWatcherOff()
    const used = 'the defaults are used, with the watcher left off.'
    try {
      const backup = await replaceWithBackup(fresh)
      runNotices.add(`settings.json was not valid JSON, so it was set aside as ${backup} and ${used}`)
    } catch (e) {
      readNotices = [`settings.json was not valid JSON and could not be set aside (${codeOf(e)}), so nothing was changed in it, and ${used}`]
    }
    return fresh
  }

  async function loadSettings(): Promise<Settings> {
    const found = await readFound()
    readNotices = []
    unknown = typeof found === 'object' && isObject(found.json) ? unknownNotice(found.json) : []
    if (found === 'missing') return structuredClone(firstSettings)
    if (found === 'not JSON') return setAside()
    const { settings, notices } = repairSettings(found.json)
    readNotices = notices
    return settings
  }

  return {
    notices: () => [...runNotices, ...readNotices, ...unknown],

    read: (o) =>
      inTurn(async () => {
        try {
          lastGood = await loadSettings()
        } catch (e) {
          const { message } = e as Error
          if (lastGood) readNotices = [`${message} The settings read before are used.`]
          else runNotices.add(`${message} The app started with the default notification settings and with the watcher off.`)
          if (!lastGood || o?.fresh) throw e
        }
        return structuredClone(lastGood)
      }),

    write: (s) =>
      inTurn(async () => {
        const next = settingsSchema.parse(s)
        const found = await readFound()
        const repairs =
          found === 'missing' ? [] : found === 'not JSON' ? ['settings.json was not valid JSON, so it was replaced.'] : repairSettings(found.json).notices
        if (repairs.length === 0) {
          await writeAtomic(settingsPath, next)
        } else {
          const backup = await replaceWithBackup(next).catch((e: unknown) => {
            throw new UnreadableFileError(`settings.json needed a repair, and its copy or the new file could not be written (${codeOf(e)})`)
          })
          // The file is clean from here on, so no later read would say this.
          for (const n of [...repairs, `The settings.json from before is kept as ${backup}.`]) runNotices.add(n)
        }
        lastGood = next
        readNotices = []
        unknown = unknownNotice(next)
      })
  }
}

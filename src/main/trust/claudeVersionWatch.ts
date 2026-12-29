// Claude Code updates are detected and shown, never forced (spec §5.10). The last version seen is kept in
// <appData>/state.json; the first time a different one is seen, a plain sentence says so, once.
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import * as z from 'zod'
import type { ClaudeInfo } from '@shared/ipc'
import { compareVersions } from '../claude/capabilities'
import type { ClaudeInfoSource } from '../claude/info'

const VERSION = /^\d+\.\d+\.\d+(?:\.\d+)*$/

/** "Claude Code updated from 2.1.352 to 2.1.353"; null on first sight or when nothing changed. */
export function claudeVersionChange(prev: string | null, now: string): string | null {
  if (prev === null || prev === now) return null
  return `Claude Code ${compareVersions(now, prev) > 0 ? 'updated' : 'changed'} from ${prev} to ${now}`
}

export interface ClaudeVersionWatch {
  /** Records the version found now. Returns the change the first time a new version is seen, else null. */
  seen(version: string): Promise<string | null>
  /** The change seen in this launch, if any, so the window can still show it after it loads. */
  lastChange(): string | null
}

const stateSchema = z.object({ claudeVersion: z.string().regex(VERSION).optional().catch(undefined) })

/**
 * The file's other keys stay as they are; a missing, broken or hand-edited file counts as a first sight. One that cannot
 * be read right now throws: `check` would write over it.
 */
async function readState(file: string): Promise<{ raw: Record<string, unknown>; version: string | null }> {
  const text = await readFile(file, 'utf8').catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return ''
    throw e
  })
  try {
    const raw: unknown = JSON.parse(text)
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { raw: {}, version: null }
    return { raw: raw as Record<string, unknown>, version: stateSchema.parse(raw).claudeVersion ?? null }
  } catch {
    return { raw: {}, version: null }
  }
}

async function writeState(file: string, data: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${randomBytes(6).toString('hex')}`
  await writeFile(tmp, JSON.stringify(data, null, 2))
  await rename(tmp, file)
}

export function createClaudeVersionWatch(o: { file: string }): ClaudeVersionWatch {
  /** The version already recorded in this launch: the same one again needs no disk read. */
  let known: string | null = null
  let change: string | null = null
  /** One check at a time, so two lookups at once cannot both report the same change. */
  let queue: Promise<unknown> = Promise.resolve()

  async function check(version: string): Promise<string | null> {
    if (version === known || !VERSION.test(version)) return null
    const { raw, version: prev } = await readState(o.file)
    const message = claudeVersionChange(prev, version)
    if (prev !== version) await writeState(o.file, { ...raw, claudeVersion: version })
    known = version
    if (message !== null) change = message
    return message
  }

  return {
    seen(version) {
      const next = queue.then(() => check(version))
      queue = next.catch(() => undefined)
      return next
    },
    lastChange: () => change
  }
}

/**
 * Claude Code info with this launch's version change on it, for the window to pull after it loads. `onChange` gets each
 * change once, when it is first seen: an update while the app is open (a watcher check or a Start looks it up) is shown
 * then. A failed state.json write never breaks the lookup.
 */
export function withVersionChange(source: ClaudeInfoSource, watch: ClaudeVersionWatch, onChange?: (message: string) => void): ClaudeInfoSource {
  return {
    async info(again): Promise<ClaudeInfo> {
      const info = await source.info(again)
      const fresh = info.version === null ? null : await watch.seen(info.version).catch(() => null)
      if (fresh !== null) onChange?.(fresh)
      const versionChange = watch.lastChange()
      return versionChange === null ? info : { ...info, versionChange }
    },
    invalidate: () => source.invalidate()
  }
}

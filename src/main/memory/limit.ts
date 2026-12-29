// Where the user's own Claude Code makes a conversation shorter, from the environment and the user's settings. Both are only read. Claude Code's
// documents say how they go together ("Set the auto-compact window"); whatever is not certain by them is not known, and nothing is guessed.
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { MODELS } from '@shared/modelChoice'
import { readCappedText } from '../untrustedFile'

/** `claude`: the user has set nothing for this model, for certain, or says that Claude Code is to choose. */
export type OwnLimit = { is: 'own'; tokens: number } | { is: 'off' } | { is: 'claude' } | { is: 'unknown' }
const UNKNOWN: OwnLimit = { is: 'unknown' }

export type Json = Record<string, unknown>
export const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

const MAX_BYTES = 1024 * 1024
/**
 * Empty when there are none, undefined when they cannot be read. The file may be a link: many keep it with their other settings. What is no
 * plain file is not opened: a read of a pipe would wait for ever, and take one of the few threads with it that read files at all.
 */
export async function readClaudeSettings(claudeDir: string): Promise<Json | undefined> {
  const path = join(claudeDir, 'settings.json')
  try {
    await stat(path)
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? {} : undefined
  }
  const read = await readCappedText(path, MAX_BYTES, 'Too large.')
  if (!read.ok) return undefined
  try {
    const all: unknown = JSON.parse(read.text)
    return isJson(all) ? all : undefined
  } catch {
    return undefined
  }
}

const withoutSize = (name: string): string => name.replace(/\[1m\]$/i, '')
/** `claude-opus-5-6` for the same with a date or `[1m]` behind it. Undefined for a short name, and for that of another service. */
function plainName(name: string | undefined): string | undefined {
  const plain = withoutSize(name ?? '').replace(/-\d{8}$/, '')
  return /^claude(?:-[a-z0-9]+)+$/.test(plain) && !plain.endsWith('-latest') ? plain : undefined
}
/** Plainly one of Claude's, by its whole name: no alias of a gateway, and not one that holds 1,000,000 only by the mark `[1m]`. */
const OF_CLAUDE = new RegExp(`^claude-(?:${MODELS.join('|')})-\\d{1,2}(?:-\\d{1,2})?$`)
export const isPlainlyClaudes = (name: string | undefined): boolean => name !== undefined && withoutSize(name) === name && OF_CLAUDE.test(plainName(name) ?? '')

export function sameModel(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return false
  return withoutSize(a) === withoutSize(b) || (plainName(a) !== undefined && plainName(a) === plainName(b))
}

/** Claude Code takes nothing below in its settings, and this for a variable that says less (its documents, "Values and warnings"). */
const LEAST = 100_000
const own = (tokens: unknown): OwnLimit => (typeof tokens === 'number' && Number.isInteger(tokens) && tokens >= LEAST ? { is: 'own', tokens } : UNKNOWN)

function fromVariable(said: string): OwnLimit {
  const [, number, unit] = /^(\d+)([km])?$/i.exec(said.trim()) ?? []
  const tokens = Number(number) * (unit === undefined ? 1 : unit.toLowerCase() === 'k' ? 1000 : 1_000_000)
  return own(tokens > 0 ? Math.max(LEAST, tokens) : undefined)
}
const SIZE = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW'
/** Shortens at a share of the size, and moves the size that Claude Code chooses. */
const SHARE = 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE'
const SWITCHES = ['DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT'] as const
/** The variables that can change where a conversation is shortened. */
export const SHORTENING_VARIABLES: readonly string[] = [SIZE, SHARE, ...SWITCHES]

const isEmpty = (said: string | undefined): said is undefined | '' => said === undefined || said.trim() === ''
/** Undefined for a word that is none of Claude Code's. */
function isOn(said: string | undefined): boolean | undefined {
  if (isEmpty(said) || /^(?:0|false|no|off)$/i.test(said.trim())) return false
  return /^(?:1|true|yes|on)$/i.test(said.trim()) ? true : undefined
}
/** A size that is set, or `auto`, or that nothing is. */
const sizeOf = (said: unknown): OwnLimit => (said === undefined || said === 'auto' ? { is: 'claude' } : own(said))

/** `settings`: as `readClaudeSettings` gives them. `model`: as the record names it. */
export function limitIn(model: string | undefined, env: NodeJS.ProcessEnv, settings: Json | undefined): OwnLimit {
  if (settings === undefined) return UNKNOWN
  const { env: ofSettings = {}, modelSettings = {}, autoCompactWindow, autoCompactEnabled = true } = settings
  if (!isJson(ofSettings) || !isJson(modelSettings) || typeof autoCompactEnabled !== 'boolean') return UNKNOWN
  /** Claude Code writes those of the settings over what the shell has. */
  const variable = (name: string): string | undefined => (ofSettings[name] !== undefined ? String(ofSettings[name]) : env[name])
  const switches = SWITCHES.map((name) => isOn(variable(name)))
  if (!autoCompactEnabled || switches.includes(true)) return { is: 'off' }
  if (switches.includes(undefined) || !isEmpty(variable(SHARE))) return UNKNOWN
  const said = variable(SIZE)
  if (!isEmpty(said)) return fromVariable(said)

  const entries = Object.entries(modelSettings)
  if (!entries.every(([, s]) => isJson(s))) return UNKNOWN
  const sized = entries.flatMap(([name, s]) => (isJson(s) && s['autoCompactWindow'] !== undefined ? [{ name: plainName(name), size: s['autoCompactWindow'] }] : []))
  const plain = plainName(model)
  const its = sized.filter((s) => plain !== undefined && s.name === plain)
  // "auto" among them: Claude Code decides itself then, whatever stands there for all models.
  if (its.length === 1) return sizeOf(its[0]!.size)
  // One of these may be this model, and nobody can tell.
  if (its.length > 1 || sized.some((s) => plain === undefined || s.name === undefined)) return UNKNOWN
  return sizeOf(autoCompactWindow)
}

/** Claude Code's documents ("Model configuration", 28 December 2026): what `auto` is for a model that holds 1,000,000. */
const USUAL = 400_000
const LARGE = 1_000_000

/**
 * The hundred percent, for a model that can hold `size` and a conversation that held `tokens` with its last answer. `models`: how the hook
 * and the record name it.
 */
export function hundredOf(limit: OwnLimit, size: number, tokens: number, models: ReadonlyArray<string | undefined>): { of: number; limit: 'own' | 'off' | 'usual' | 'unknown' } {
  if (limit.is === 'own') return { of: Math.min(limit.tokens, size), limit: 'own' }
  // The size says it. By its documents Claude Code goes by the whole size for a model that it does not know, and for an older one with `[1m]`.
  // One that holds more by now was plainly not shortened there.
  if (limit.is === 'claude' && size >= LARGE && tokens <= USUAL && models.every(isPlainlyClaudes)) return { of: USUAL, limit: 'usual' }
  return { of: size, limit: limit.is === 'off' ? 'off' : 'unknown' }
}

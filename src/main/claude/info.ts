import type { ClaudeInfo } from '@shared/ipc'
import type { Capabilities } from './capabilities'

export interface ClaudeInfoDeps {
  findBinary(): Promise<string | null>
  getVersion(binary: string): Promise<string | null>
  detect(version: string): Capabilities
  now(): number
  ttlMs?: number
}

export interface ClaudeInfoSource {
  /** `again`: an answer without a version is not taken from the cache. Only for a press of the user: on a busy Mac each look can take seconds. */
  info(again?: boolean): Promise<ClaudeInfo>
  /** Drops the cache, e.g. after the user changes the Claude binary setting. */
  invalidate(): void
}

export interface KeptClaudeInfo extends ClaudeInfoSource {
  /** What was found last, however old; undefined while nobody has looked. Starts nothing. */
  known(): Promise<ClaudeInfo> | undefined
}

export const CLAUDE_INFO_TTL_MS = 60_000

/** Looks up the Claude Code binary, version and capabilities; caches the answer. Never throws. */
export function createClaudeInfo(deps: ClaudeInfoDeps): KeptClaudeInfo {
  const ttl = deps.ttlMs ?? CLAUDE_INFO_TTL_MS
  let cached: { at: number; value: Promise<ClaudeInfo>; hasFailed?: boolean } | undefined

  async function lookup(): Promise<ClaudeInfo> {
    const binary = await deps.findBinary()
    if (!binary) return { binary: null, version: null, caps: null, problem: 'Claude Code is not installed' }
    const version = await deps.getVersion(binary)
    if (!version) return { binary, version: null, caps: null, problem: "Couldn't read the Claude Code version" }
    const caps = deps.detect(version)
    return caps.supported
      ? { binary, version, caps }
      : { binary, version, caps, problem: `Update Claude Code to ${caps.floor} or newer` }
  }

  return {
    info(again = false) {
      const at = deps.now()
      if (!cached || at - cached.at >= ttl || (again && cached.hasFailed)) {
        const value = lookup().catch(
          (): ClaudeInfo => ({ binary: null, version: null, caps: null, problem: 'Claude Code is not installed' })
        )
        const mine: typeof cached = { at, value }
        cached = mine
        void value.then((found) => (mine.hasFailed = found.version === null))
      }
      return cached.value
    },
    known: () => cached?.value,
    invalidate() {
      cached = undefined
    }
  }
}

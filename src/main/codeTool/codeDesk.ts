// Between Claude and the code index: whoever asks gets words in time, whatever becomes of the index, and never an error.
import type { CodeAsk, Told } from '@shared/codeTool'

/** A first reading of a large repo takes longer. Claude waits for it no more than this, and it goes on all the same. */
const WAIT_MS = 20_000
export const STILL_READING = 'The code is still being read. Ask again in a moment, or search as usual.'
export const NOT_NOW = 'The code index cannot answer now: search as usual.'

export interface CodeDesk {
  /** `folder`: whose code, by the token of whoever asks and never by what it says. `repo`: what a later start is known by, when it is not that folder. */
  ask(folder: string, ask: CodeAsk, repo?: string): Promise<string>
  /** Whether a session that starts now gets the tool. Never rejects. */
  isOffered(repo: string): Promise<boolean>
}

export function createCodeDesk(d: { tell(ask: { dir: string } & CodeAsk): Promise<Told>; isOn(): Promise<boolean>; waitMs?: number; onError(e: unknown): void }): CodeDesk {
  /** Questions without an answer yet: the same one again waits with the first. */
  const open = new Map<string, Promise<string>>()
  /** Repos without code, for as long as the app runs: one can get some any day, and nobody would ask again if it were written down. */
  const without = new Set<string>()

  const answer = ({ text, hasNoCode }: Told, repo: string): string => {
    if (hasNoCode) without.add(repo)
    else without.delete(repo)
    return text
  }

  return {
    async ask(folder, { ask, name, to, in: within }, repo = folder) {
      const asked = { dir: folder, ask, name, ...(to !== undefined && { to }), ...(within !== undefined && { in: within }) }
      const key = JSON.stringify(asked)
      let running = open.get(key)
      if (!running) {
        running = d.tell(asked).then(
          (told) => answer(told, repo),
          (e: unknown) => {
            d.onError(e)
            return NOT_NOW
          }
        )
        open.set(key, running)
        void running.then(() => open.delete(key))
      }
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<string>((resolve) => (timer = setTimeout(() => resolve(STILL_READING), d.waitMs ?? WAIT_MS)))
      return Promise.race([running, late]).finally(() => clearTimeout(timer))
    },
    async isOffered(repo) {
      return !without.has(repo) && (await d.isOn().catch(() => false))
    }
  }
}

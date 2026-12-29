// The film of a scene as a clock: which moment it is, and whether the dot is still on its way there. It draws nothing.
import type { Cue, Part } from '@shared/storyScene'

/** `cue`: its number, or null at rest, when the whole picture is there. `isWaiting`: nobody can see it, so it stands still. */
export interface PlayerState {
  cue: number | null
  isTravelling: boolean
  isWaiting: boolean
}
export const AT_REST: PlayerState = { cue: null, isTravelling: false, isWaiting: false }

/** How long the dot is on its way to a step, and to a place. */
export const travelTime = (cue: Cue): number => (cue.step !== undefined ? 750 : cue.place !== undefined ? 600 : 0)
/** Long enough to read the caption: a long one is some 160 characters. */
export const holdTime = (cue: Pick<Cue, 'say'> & Partial<Cue>): number => Math.min(6000, Math.max(cue.place !== undefined ? 1100 : 1500, cue.say.length * 48))

export interface Player {
  /** From the first moment of that part, or from the beginning. `cues` is asked before each moment. `isCalm`: nothing travels. */
  play(cues: () => readonly Cue[], o?: { part?: Part; isCalm?: boolean }): void
  /** Stands still where it is, and `goOn` goes on from there. */
  wait(): void
  goOn(): void
  /** To the finished picture. */
  stop(): void
}

/** `onEnd`: the film ran to its end by itself. */
export function createPlayer(onChange: (state: PlayerState) => void, onEnd: () => void = () => undefined): Player {
  let state = AT_REST
  let timer: ReturnType<typeof setTimeout> | undefined
  /** What comes next, and in how many ms from `since`. */
  let next = { run: (): void => undefined, ms: 0, since: 0 }
  const say = (now: Partial<PlayerState>): void => onChange((state = { ...state, ...now }))
  const start = (): void => {
    next.since = performance.now()
    timer = setTimeout(next.run, next.ms)
  }
  const after = (ms: number, run: () => void): void => {
    next = { run, ms, since: 0 }
    // Who hears of the moment that has just begun may have asked it to wait.
    if (!state.isWaiting) start()
  }
  const stop = (): void => {
    clearTimeout(timer)
    say(AT_REST)
  }
  return {
    stop,
    wait() {
      if (state.cue === null || state.isWaiting) return
      clearTimeout(timer)
      next.ms = Math.max(0, next.ms - (performance.now() - next.since))
      say({ isWaiting: true })
    },
    goOn() {
      if (!state.isWaiting) return
      say({ isWaiting: false })
      start()
    },
    play(cues, { part, isCalm = false } = {}) {
      clearTimeout(timer)
      const at = (i: number): void => {
        const cue = cues()[i]
        if (!cue) {
          stop()
          return onEnd()
        }
        const travel = isCalm ? 0 : travelTime(cue)
        const hold = (): void => {
          say({ cue: i, isTravelling: false })
          after(holdTime(cue), () => at(i + 1))
        }
        if (travel === 0) return hold()
        say({ cue: i, isTravelling: true })
        after(travel, hold)
      }
      state = AT_REST
      at(part === undefined ? 0 : Math.max(0, cues().findIndex((c) => c.part === part)))
    }
  }
}

/** What is lit at a moment: all that came before it, and its own step or place once the dot is there. */
export function litAt(cues: readonly Cue[], { cue, isTravelling }: Pick<PlayerState, 'cue' | 'isTravelling'>): { steps: ReadonlySet<string>; hasPlace(i: number): boolean } | null {
  if (cue === null) return null
  const seen = cues.slice(0, isTravelling ? cue : cue + 1)
  const places = new Set(seen.map((c) => c.place))
  const own = new Set(cues.map((c) => c.place))
  const hasRest = seen.some((c) => c.isRest)
  return { steps: new Set(seen.flatMap((c) => c.step ?? [])), hasPlace: (i) => places.has(i) || (hasRest && !own.has(i)) }
}

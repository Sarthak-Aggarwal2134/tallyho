// What a walk over the window goes through: the steps of the tour (way.ts), or features of the guide (features.ts), and what is new to
// somebody who has seen an older guide.
import type { Settings } from '@shared/settings'
import { FEATURES, type Feature } from './features'

/** One card over the window. A feature of the guide is one too. */
export interface Step {
  id: string
  title: string
  body: string
  /** What it says instead in a window narrower than 900 px, which has no rail. */
  bodyNarrow?: string
  keys?: string[]
  /** The `data-tour` value of its place. */
  anchor: string
  /** Lit with it, and never alone. */
  also?: string
  /** The place counts only with this in it: an empty list shows nobody what a list is for. */
  holds?: string
  /** The place is only the way in, such as a tab. The card shows its large picture beside it too. */
  isDoor?: true
  /** The last card, which is no step. */
  isEnd?: true
  /** How to get to a place that is not on screen. */
  away?: string
  image?: string | undefined
  /** The large ones, for a light theme and a dark one. */
  pictures?: { light: string; dark: string } | undefined
}

/**
 * The number of this guide, saved as `onboarding.tourSeen` by whoever has seen it. It goes up by itself with the newest entry. Version
 * 1.1 has the number 1 and shows its tour for a lower one alone, so nothing here ever saves a lower one than there is.
 */
export const TOUR_VERSION = Math.max(...FEATURES.map((f) => f.since))

/**
 * The tour starts by itself for somebody who has seen no guide at all, once there is a repo or a ticket (a new user sees the welcome
 * first), and never in a smoke, end-to-end or screenshot run (`devRun`).
 */
export function shouldAutoStart(s: Settings, hasRepoOrTicket: boolean, devRun: boolean): boolean {
  return !devRun && hasRepoOrTicket && s.onboarding.tourSeen < 1
}

/** What is new to somebody who has seen the guide with this number. Who has seen none gets the tour, and nothing is new to them. */
export const newSince = (tourSeen: number): Feature[] => (tourSeen < 1 ? [] : FEATURES.filter((f) => f.since > tourSeen))

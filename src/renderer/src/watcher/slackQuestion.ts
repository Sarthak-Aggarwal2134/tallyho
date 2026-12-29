// The one question that comes before any check: what may the background checks read of the user's Slack? Slack's connector wants the
// user's consent before private messages are searched, and nobody but the user can give it. Main waits for the answer and says so in
// the watcher's status (`asks`); here is when the window asks, and in which words.
import { create } from 'zustand'
import type { WatcherStatus } from '@shared/ipc'
import type { SlackScope } from '@shared/settings'
import { useUi } from '../store'
import { useStillMoment } from './stillMoment'
import { besideTeams, type JiraWay } from './whatIsRead'

/** Exported for tests. */
export const questionStore = create<{ open: boolean; byItself: boolean }>()(() => ({ open: false, byItself: false }))
export const openQuestion = (): void => questionStore.setState({ open: true, byItself: false })
export const closeQuestion = (): void => questionStore.setState({ open: false })

/** Session storage lives as long as the window, so ⌘R keeps it and the next start of the app asks again. */
const KEY = 'td.slackAsked'
function wasAsked(): boolean {
  try {
    return sessionStorage.getItem(KEY) !== null
  } catch {
    return false
  }
}
function setAsked(): void {
  try {
    sessionStorage.setItem(KEY, '1')
  } catch {
    // Blocked storage: a reload asks once more.
  }
}

/** Main waits for the answer, and the window has not asked yet or asks now: whatever comes after the question waits too. */
export const questionIsNext = (): boolean => (useUi.getState().watcher.asks === true && !wasAsked()) || questionStore.getState().open

/** The same for what is drawn: it hears when main asks, and when the question comes and goes. */
export function useQuestionIsNext(): boolean {
  useUi((s) => s.watcher.asks === true)
  questionStore((s) => s.open)
  return questionIsNext()
}

/**
 * Asks by itself, once in a launch: with the window in front, nothing else open and nobody typing. `ready`: App has no dialog of its
 * own open, does not show the welcome, and the tour neither shows nor is about to.
 */
export function useSlackQuestion(ready: boolean): void {
  const asks = useUi((s) => s.watcher.asks === true)
  useStillMoment(asks && ready, {
    isOver: () => wasAsked() || questionStore.getState().open,
    open() {
      setAsked()
      questionStore.setState({ open: true, byItself: true })
    }
  })
}

export const QUESTION = 'May the app look into your Slack?'

/** How far back a check goes. `olderTickets`: what one check reads once beyond that, which most users have nothing of. */
export function howFarBack(olderTickets: WatcherStatus['olderTickets'] = []): string {
  const days = 'The first check goes back 24 hours. Later ones read what came since: up to three days back, and up to 14 if you ask for it.'
  const once = [olderTickets.includes('threads') && 'reads their threads', olderTickets.includes('messages') && 'looks for your own direct messages of up to 14 days'].filter((x) => x !== false)
  return once.length === 0 ? days : `${days} Once, for older tickets that are still open, it also ${once.join(', and ')}.`
}

export interface Answer {
  scope: SlackScope
  label: string
  /** What follows from it, in the question. */
  means: string
}

const WITHOUT_SLACK: Record<JiraWay, string> = {
  checks: 'Nothing of Slack is read. The checks still run, for your Jira tickets alone.',
  token: 'Nothing of Slack is read, and no check runs. Jira goes on with your API token.',
  none: 'Nothing of Slack is read, and no check runs.'
}

/** None of them is the right one, so they look alike and stand in the order of how much is read. */
export const answers = (jira: JiraWay, hasTeams: boolean): Answer[] => [
  { scope: 'all', label: 'All I can see, with private channels and direct messages', means: 'Everything that is listed above.' },
  { scope: 'public', label: 'Only public channels', means: 'Direct messages, group conversations and private channels are not searched. What people ask you there does not show up here.' },
  { scope: 'off', label: 'Do not check Slack', means: besideTeams(WITHOUT_SLACK[jira], hasTeams) }
]

/** The time of the last check: one without Slack is known by its Jira list. */
export const lastCheckOf = (s: WatcherStatus, scope: SlackScope | undefined): WatcherStatus => (scope === 'off' && s.lastJiraSyncAt !== undefined ? { ...s, lastCheckAt: s.lastJiraSyncAt } : s)

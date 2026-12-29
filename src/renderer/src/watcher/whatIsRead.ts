// What the app says that the watcher reads. It follows from two things: the user's answer to the question about Slack, and how Jira is
// read. (Of a single thread also from whether checks go on.) So every sentence about it is here, and has to be true for each of them (whatIsRead.test.ts has the whole table).
import type { WatcherStatus } from '@shared/ipc'
import type { Settings, SlackScope } from '@shared/settings'
import { isJiraSearch, isThreadRead, readsWholeIssue, toolsFor } from '@shared/watcherTools'
import type { AppName } from '@shared/appName'
import { useUi } from '../store'

/** With a token the app reads Jira itself, otherwise the checks look for it on the way. */
export type JiraWay = 'token' | 'checks' | 'none'
export const jiraWay = (settings: Pick<Settings, 'watcherTools'>, hasToken: boolean): JiraWay =>
  hasToken ? 'token' : settings.watcherTools.some(isJiraSearch) ? 'checks' : 'none'

export function useWhatIsRead(): { scope: SlackScope | undefined; jira: JiraWay; hasTeams: boolean } {
  const settings = useUi((s) => s.settings)
  const hasToken = useUi((s) => s.jira.configured)
  return { scope: settings?.slackScope, jira: settings ? jiraWay(settings, hasToken) : 'none', hasTeams: settings?.teamsEnabled === true }
}

/** The checks of Teams are apart from those of Slack and Jira, and run also when there is none of these. */
export const besideTeams = (sentence: string, hasTeams: boolean): string => (hasTeams ? sentence.replace(/\b([Nn])o check runs/, '$1o check of Slack or Jira runs') : sentence)

/** The first version of Claude Code that asks the app before each call: `RUN_SETTINGS_SINCE` of main. */
const TEAMS_SINCE = '2.1.353'
/** Settings → Watcher, beside the switch for Teams: all that somebody has to know before they turn it on. */
export const teamsFacts = (intervalMin: number): string[] => [
  'It is off until you turn it on. What you allow for Slack does not count for Teams.',
  `While it is on and you are at your computer, the app runs Claude Code in the background ${intervalMin === 60 ? 'once an hour' : `every ${intervalMin} minutes`} to look for messages in Teams that wait for you. Each check uses some of your Claude limit.`,
  'A check can read any chat you are in, with one person or with several, and your channels. What it reads goes to Anthropic, like anything that Claude Code reads.',
  'It never sends anything, and it never reads your mail, files or calendar.',
  `You need a work or school account, a Microsoft administrator who has approved Claude's Microsoft 365 connector, that connector in your Claude Code, and Claude Code ${TEAMS_SINCE} or newer.`,
  'Not yet tried with a real Teams account.'
]

const WITHOUT_BOTH: Record<Exclude<JiraWay, 'checks'>, string> = {
  token: 'No check runs: you do not want Slack read, and Jira is read with your API token.',
  none: "No check runs: you do not want Slack read, and no Jira search is among the watcher's tools."
}
/** Why there is nothing to check, if so. */
const whyNone = (scope: SlackScope | undefined, jira: JiraWay): string | undefined => (scope === 'off' && jira !== 'checks' ? WITHOUT_BOTH[jira] : undefined)

/** "a", "a and b", "a, b and c" */
const listed = (words: string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)
const only = (words: Array<string | false>): string[] => words.filter((w) => w !== false)

/** Settings → Watcher, above the answers. */
export function settingsSentence(scope: SlackScope | undefined, jira: JiraWay, hasTeams = false): string {
  if (scope === undefined) return besideTeams('No check runs until you have answered below. A check runs Claude Code in the background, every few minutes while you are at your computer.', hasTeams)
  const what = only([scope === 'all' && 'Slack messages', scope === 'public' && "messages in Slack's public channels", jira === 'checks' && 'Jira tickets'])
  const none = whyNone(scope, jira)
  return none ? besideTeams(none, hasTeams) : `${scope === 'off' ? 'Once an hour' : 'Every few minutes'}, while you are at your computer, it runs Claude Code in the background to look for ${listed(what)} that need you.`
}

/** The Watcher panel. */
export function panelSentence(scope: SlackScope | undefined, jira: JiraWay, hasTeams = false): string {
  if (scope === undefined) return besideTeams('No check runs until you have said what it may read of your Slack.', hasTeams)
  if (scope === 'off') return besideTeams(whyNone(scope, jira) ?? 'Looks for your open Jira tickets, through your own connector. It does not read Slack.', hasTeams)
  const what = only([
    ...(scope === 'all' ? ['Slack messages that mention you or your team', 'for your direct messages'] : ["messages in Slack's public channels that mention you or your team"]),
    jira === 'checks' && 'for your open Jira tickets'
  ])
  const looksFor = what.length < 2 ? what.join('') : `${what.slice(0, -1).join(', ')}, and ${what.at(-1)}`
  return `Looks for ${looksFor}, through your own ${jira === 'checks' ? 'connectors' : 'connector'}.`
}

/** Settings → About. */
export function aboutSentence(scope: SlackScope | undefined, jira: JiraWay, hasTeams = false): string {
  if (!hasTeams) return aboutSlackAndJira(scope, jira)
  const others = scope === undefined ? 'The watcher reads nothing of Slack and Jira until you have said what it may read of Slack.' : whyNone(scope, jira) ? 'The watcher reads nothing of Slack and Jira.' : aboutSlackAndJira(scope, jira)
  return `${others} It also reads Microsoft Teams, through your Microsoft 365 connector.`
}

function aboutSlackAndJira(scope: SlackScope | undefined, jira: JiraWay): string {
  if (scope === undefined) return 'The watcher reads nothing until you have said what it may read of Slack.'
  if (scope === 'off') return whyNone(scope, jira) === undefined ? 'The watcher reads Jira through your Claude Code connector, and nothing of Slack.' : 'The watcher runs no check, so it reads nothing.'
  const what = only([scope === 'all' ? 'Slack' : "Slack's public channels", jira === 'checks' && 'Jira'])
  return `The watcher reads ${listed(what)} through your Claude Code ${what.length > 1 ? 'connectors' : 'connector'}.`
}

/**
 * Under a thread of a channel that no check has read, of which `count` messages are here. Only a check that may read everything
 * reads a thread in which its searches found nothing (watcher.ts), so without that nobody can say when the rest comes, if ever. Nor
 * of a thread in Teams, of which a check reads only what has something new.
 */
export function restSentence(settings: Pick<Settings, 'slackScope' | 'watcherTools'> | null, { state }: Pick<WatcherStatus, 'state'>, count: number, app: AppName = 'Slack'): string {
  const isRead = app === 'Slack' && settings?.slackScope === 'all' && settings.watcherTools.some(isThreadRead) && state !== 'off' && state !== 'stopped'
  if (isRead) return 'The rest of this thread arrives with one of the next checks'
  return count === 1 ? 'Only this message was saved' : 'Only these messages were saved'
}

/** Settings → Jira. `hasSearch`: a Jira search is among the watcher's tools. */
export function jiraSentence(scope: SlackScope | undefined, hasSearch: boolean): string {
  if (!hasSearch) return "Without a token no Jira tickets come in: there is no Jira search among the watcher's tools."
  const comesIn = "Without a token, Jira tickets come in with the watcher's checks, through your Claude Code Jira connector."
  return scope === undefined ? `${comesIn} None runs until you have said what it may read of your Slack.` : comesIn
}

/** Beside the list of tools in Settings, when the answer goes before it. */
export function toolsNote(scope: SlackScope | undefined, tools: readonly string[]): string | undefined {
  const notWhole = tools.some(readsWholeIssue) && 'getJiraIssue is not used: a check reads only the title, status, priority and dates of an issue and what is above it, such as its epic, and the search has these.'
  return only([slackNote(scope, tools.filter((t) => !readsWholeIssue(t))) ?? false, notWhole]).join(' ') || undefined
}

function slackNote(scope: SlackScope | undefined, tools: readonly string[]): string | undefined {
  if (scope === undefined || scope === 'all') return undefined
  const { allowed, search } = toolsFor(scope, tools)
  const bare = (tool: string): string => tool.slice(tool.lastIndexOf('__') + 2)
  const left = tools.filter((t) => t.trim() !== '' && !allowed.includes(t)).map(bare)
  if (left.length === 0) return undefined
  // Its public search is taken, although the list does not have it.
  const instead = search !== undefined && !tools.includes(search) ? `: the checks take ${bare(search)} of the same connector` : ''
  return `${scope === 'public' ? 'You allow only public channels.' : 'You do not want Slack read.'} So ${listed([...new Set(left)])} ${left.length === 1 ? 'is' : 'are'} not used${instead}.`
}

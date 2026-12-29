// What the app says that the watcher reads, for each answer to the question about Slack and each way that Jira is read.
import { describe, expect, it } from 'vitest'
import type { WatcherStatus } from '@shared/ipc'
import { DEFAULT_WATCHER_TOOLS, type SlackScope } from '@shared/settings'
import { aboutSentence, jiraSentence, panelSentence, restSentence, settingsSentence, toolsNote, type JiraWay } from '../../src/renderer/src/watcher/whatIsRead'

const EVERY = 'Every few minutes, while you are at your computer, it runs Claude Code in the background to look for'
// Jira alone is brought once an hour, whatever the interval is.
const HOURLY = EVERY.replace('Every few minutes', 'Once an hour')
const [TOKEN, NO_SEARCH] = ['you do not want Slack read, and Jira is read with your API token', "you do not want Slack read, and no Jira search is among the watcher's tools"]
const FIRST = 'No check runs until you have answered below. A check runs Claude Code in the background, every few minutes while you are at your computer.'
const FIRST_PANEL = 'No check runs until you have said what it may read of your Slack.'
const FIRST_ABOUT = 'The watcher reads nothing until you have said what it may read of Slack.'

const TABLE: Array<[SlackScope | undefined, JiraWay, string, string, string]> = [
  [undefined, 'checks', FIRST, FIRST_PANEL, FIRST_ABOUT],
  [undefined, 'token', FIRST, FIRST_PANEL, FIRST_ABOUT],
  [undefined, 'none', FIRST, FIRST_PANEL, FIRST_ABOUT],
  ['all', 'checks', `${EVERY} Slack messages and Jira tickets that need you.`, 'Looks for Slack messages that mention you or your team, for your direct messages, and for your open Jira tickets, through your own connectors.', 'The watcher reads Slack and Jira through your Claude Code connectors.'],
  ['all', 'token', `${EVERY} Slack messages that need you.`, 'Looks for Slack messages that mention you or your team, and for your direct messages, through your own connector.', 'The watcher reads Slack through your Claude Code connector.'],
  ['all', 'none', `${EVERY} Slack messages that need you.`, 'Looks for Slack messages that mention you or your team, and for your direct messages, through your own connector.', 'The watcher reads Slack through your Claude Code connector.'],
  ['public', 'checks', `${EVERY} messages in Slack's public channels and Jira tickets that need you.`, "Looks for messages in Slack's public channels that mention you or your team, and for your open Jira tickets, through your own connectors.", "The watcher reads Slack's public channels and Jira through your Claude Code connectors."],
  ['public', 'token', `${EVERY} messages in Slack's public channels that need you.`, "Looks for messages in Slack's public channels that mention you or your team, through your own connector.", "The watcher reads Slack's public channels through your Claude Code connector."],
  ['public', 'none', `${EVERY} messages in Slack's public channels that need you.`, "Looks for messages in Slack's public channels that mention you or your team, through your own connector.", "The watcher reads Slack's public channels through your Claude Code connector."],
  ['off', 'checks', `${HOURLY} Jira tickets that need you.`, 'Looks for your open Jira tickets, through your own connector. It does not read Slack.', 'The watcher reads Jira through your Claude Code connector, and nothing of Slack.'],
  ['off', 'token', `No check runs: ${TOKEN}.`, `No check runs: ${TOKEN}.`, 'The watcher runs no check, so it reads nothing.'],
  ['off', 'none', `No check runs: ${NO_SEARCH}.`, `No check runs: ${NO_SEARCH}.`, 'The watcher runs no check, so it reads nothing.']
]

describe('what the watcher is said to read is what it reads', () => {
  it.each(TABLE)('answer %s, Jira by %s', (scope, jira, settings, panel, about) => {
    expect(settingsSentence(scope, jira)).toBe(settings)
    expect(panelSentence(scope, jira)).toBe(panel)
    expect(aboutSentence(scope, jira)).toBe(about)
  })

  it.each(TABLE)('and with Teams turned on none of it says that nothing runs or is read: answer %s, Jira by %s', (scope, jira) => {
    for (const says of [settingsSentence(scope, jira, true), panelSentence(scope, jira, true), aboutSentence(scope, jira, true)]) expect(says).not.toMatch(/No check runs|runs no check|reads nothing(?! of Slack)/)
    expect(aboutSentence(scope, jira, true)).toMatch(/ It also reads Microsoft Teams, through your Microsoft 365 connector\.$/)
  })

  it('how Jira tickets come in without a token', () => {
    const comesIn = "Without a token, Jira tickets come in with the watcher's checks, through your Claude Code Jira connector"
    for (const scope of ['all', 'public', 'off'] as const) expect(jiraSentence(scope, true)).toBe(`${comesIn}.`)
    expect(jiraSentence(undefined, true)).toBe(`${comesIn}. None runs until you have said what it may read of your Slack.`)
    for (const scope of [undefined, 'all', 'public', 'off'] as const) expect(jiraSentence(scope, false)).toBe("Without a token no Jira tickets come in: there is no Jira search among the watcher's tools.")
  })

  it('the rest of a thread is promised only where a check reads it without a new message in it', () => {
    const [COMES, ONE, SOME] = ['The rest of this thread arrives with one of the next checks', 'Only this message was saved', 'Only these messages were saved']
    const says = (slackScope: SlackScope | undefined, state: WatcherStatus['state'], count = 1, watcherTools: string[] = DEFAULT_WATCHER_TOOLS): string => restSentence({ slackScope, watcherTools }, { state }, count)
    // Away or after a failure, the next check comes all the same.
    for (const state of ['idle', 'checking', 'paused', 'error'] as const) {
      expect(says('all', state)).toBe(COMES)
      // Of a public channel a check reads only the threads that its searches find.
      for (const scope of ['public', 'off', undefined] as const) expect(says(scope, state)).toBe(ONE)
    }
    for (const state of ['off', 'stopped'] as const) expect(says('all', state)).toBe(ONE)
    expect(says('off', 'idle', 2)).toBe(SOME)
    // Without the tool for it no thread is read.
    expect(says('all', 'idle', 1, DEFAULT_WATCHER_TOOLS.filter((t) => !t.endsWith('slack_read_thread')))).toBe(ONE)
    expect(restSentence(null, { state: 'idle' }, 1)).toBe(ONE)
  })

  it('which tools of the list are not used', () => {
    const [ALL, PUBLIC, CHAT] = ['mcp__claude_ai_Slack__slack_search_public_and_private', 'mcp__claude_ai_Slack__slack_search_public', 'mcp__chat__search_messages']
    expect(toolsNote('public', DEFAULT_WATCHER_TOOLS)).toBe('You allow only public channels. So slack_search_public_and_private is not used: the checks take slack_search_public of the same connector.')
    expect(toolsNote('public', [PUBLIC, ...DEFAULT_WATCHER_TOOLS.slice(1)])).toBeUndefined()
    expect(toolsNote('public', [PUBLIC, CHAT, 'mcp__my_slack__search_public'])).toBe('You allow only public channels. So search_messages and search_public are not used.')
    expect(toolsNote('off', [ALL, 'mcp__claude_ai_Slack__slack_read_thread', CHAT, DEFAULT_WATCHER_TOOLS.at(-1)!])).toBe('You do not want Slack read. So slack_search_public_and_private, slack_read_thread and search_messages are not used.')
    expect(toolsNote('off', ['', DEFAULT_WATCHER_TOOLS.at(-1)!])).toBeUndefined()
    for (const scope of ['all', undefined] as const) expect(toolsNote(scope, [ALL, CHAT])).toBeUndefined()
    const ISSUE = 'mcp__claude_ai_Atlassian__getJiraIssue'
    const NOT_WHOLE = 'getJiraIssue is not used: a check reads only the title, status, priority and dates of an issue and what is above it, such as its epic, and the search has these.'
    for (const scope of ['all', undefined] as const) expect(toolsNote(scope, [ALL, ISSUE])).toBe(NOT_WHOLE)
    expect(toolsNote('off', [ISSUE])).toBe(NOT_WHOLE)
    expect(toolsNote('off', [ALL, ISSUE])).toBe(`You do not want Slack read. So slack_search_public_and_private is not used. ${NOT_WHOLE}`)
  })
})

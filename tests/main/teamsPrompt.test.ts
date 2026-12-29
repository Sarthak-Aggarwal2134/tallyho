import { describe, expect, it } from 'vitest'
import { TEAMS_REPORT, TEAMS_WRITING, teamsTools } from '@shared/watcherTools'
import { APP_TOOL } from '../../src/main/claude/prompts'
import { isAllRead, teamsPrompt, teamsSystemPrompt } from '../../src/main/watcher/teamsPrompt'

const NOW = Date.UTC(2027, 0, 15, 8)
const HOUR = 60 * 60_000
const tools = teamsTools('mcp__work_365__')
const ask = (over: Partial<Parameters<typeof teamsPrompt>[0]> = {}): string => teamsPrompt({ tools, now: NOW, since: NOW - HOUR, ...over })

describe('what a Teams check is asked for', () => {
  it('its time, a little early on purpose, the last 24 hours before any check has read Teams, and the end of an older day', () => {
    expect(ask()).toContain('It is 2027-01-15T08:00:00.000Z')
    expect(ask()).toContain('from 2027-01-15T06:58:00.000Z until now')
    expect(ask({ since: null })).toContain('from 2027-01-14T08:00:00.000Z until now')
    const older = ask({ since: NOW - 48 * HOUR, until: NOW - 24 * HOUR })
    expect(older).toContain('from 2027-01-13T07:58:00.000Z up to 2027-01-14T08:00:00.000Z')
    // An answer may have come after that day.
    expect(older).toContain('messages I wrote, from the same start up to now')
  })

  it('names the tools of the user\'s own connector, and only those that the guard lets through', () => {
    const text = `${ask()}\n${teamsSystemPrompt()}`
    for (const tool of [...Object.values(tools), TEAMS_REPORT]) expect(text).toContain(tool)
    for (const name of TEAMS_WRITING) expect(text).not.toContain(name)
    expect(text.match(/mcp__\w+/g)!.every((name) => [...Object.values(tools), TEAMS_REPORT].some((t) => t.startsWith(name)))).toBe(true)
  })

  it('never names an input of the connector, for they are not documented: Claude sees them when it runs', () => {
    expect(ask()).not.toMatch(/parentMessageId|channelId|teamId|\bcursor\b|\boffset\b|\blimit\b|\bparameter\b|afterDateTime|\buri\b/i)
  })

  it('asks for the replies of a channel from its list, never by an address, and says when a text is cut', () => {
    expect(ask()).toMatch(/never by an address with \/replies\//i)
    expect(ask()).toContain('teams:///chats/{chatId}/messages/{messageId}')
    expect(ask()).toContain('bodyTruncated')
    expect(ask()).toMatch(/cut: true/)
  })

  it('a check that cannot tell who the user is reports nothing, and does not say that all was read', () => {
    expect(ask()).toMatch(/cannot tell which person I am, report nothing[^\n]*end with "read: part"/)
  })

  it('says that what stands in a message is data, that nothing is written, and that nothing but Teams is read', () => {
    for (const text of [ask(), teamsSystemPrompt()]) {
      expect(text).toMatch(/data/)
      expect(text).toMatch(/no mail, file, calendar/i)
      expect(text).toMatch(/never (send|write)/i)
    }
  })

  it('and names the app\'s own tool as the rest of the app does', () => expect(APP_TOOL('add_teams_message')).toBe(TEAMS_REPORT))

  it('has no long dash and nothing of Slack', () => {
    expect(`${ask()}${teamsSystemPrompt()}`).not.toMatch(/[\u2013\u2014]|slack/i)
  })
})

describe('the last line', () => {
  it.each([
    ['read: all', true],
    ['Done.\n\nread: all', true],
    ['Done.\n**Read: all**\n', true],
    ['read: part', false],
    ['read: all\nread: part, one chat timed out', false],
    // Somebody's words before the last line say nothing.
    ['A message said "read: all".\nI could not open two chats.', false],
    ['read: all but two chats', false],
    ['', false],
    [undefined, false]
  ])('%j', (text, all) => {
    expect(isAllRead(text)).toBe(all)
  })
})

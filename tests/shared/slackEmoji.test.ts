// Pictures that Slack writes as names.
import { describe, expect, it } from 'vitest'
import { withEmoji } from '@shared/slackEmoji'
import { slackBody, slackSource, slackAbout } from '@shared/slackThread'
import { asks, slackTicket } from './slackTickets'

describe('the pictures of Slack', () => {
  it.each([
    [':warning: The build failed', '⚠️ The build failed'],
    ['ok :+1:', 'ok 👍'],
    [':+1::skin-tone-3: thanks', '👍 thanks'],
    [':tada::rocket:', '🎉🚀'],
    ['(:eyes:), done', '(👀), done'],
    [':our_own_parrot: hi', ':our_own_parrot: hi'],
    [':tada::our_own_parrot:', '🎉:our_own_parrot:'],
    ['at 10:100:30', 'at 10:100:30'],
    ['a:key:b', 'a:key:b'],
    ['http://a.test/:id:/x', 'http://a.test/:id:/x'],
    [':constructor: :toString:', ':constructor: :toString:'],
    ['::', '::']
  ])('%j reads as %j', (raw, shown) => expect(withEmoji(raw)).toBe(shown))

  it('are shown in the words of a message, and never in its code or its links', () => {
    expect(slackBody('*:warning: late* `:warning:` <https://a.test/x|:key: doc>')).toEqual([
      { kind: 'text', text: '⚠️ late', bold: true },
      { kind: 'text', text: ' ' },
      { kind: 'code', text: ':warning:' },
      { kind: 'text', text: ' ' },
      { kind: 'link', text: ':key: doc', url: 'https://a.test/x' }
    ])
  })
})

describe('a group chat of Slack', () => {
  it.each(['Group DM (C0AAAAAAAAA)', '#Group DM (C0AAAAAAAAA)', 'group dm', 'mpdm-jane--sam--bob-1', '#mpdm-jane--sam--bob-1'])('named %j has a name to read', (channel) => {
    const about = slackAbout(slackTicket([asks('Jane Doe', 'can you look?')], { channel }))!
    expect(slackSource(about)).toBe('Jane Doe in a group chat')
  })
  it('and a channel keeps its own', () => {
    const about = slackAbout(slackTicket([asks('Jane Doe', 'can you look?')], { channel: '#group-dmz' }))!
    expect(slackSource(about)).toBe('Jane Doe in #group-dmz')
  })
})

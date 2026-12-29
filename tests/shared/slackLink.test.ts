import { describe, expect, it } from 'vitest'
import { CHANNEL_ID_PATTERN, isDirectMessage, MESSAGE_TS_PATTERN, messageLink, parseSlackLink, slackTsToMs } from '@shared/slackLink'

describe('parseSlackLink', () => {
  it('reads the channel, the message and the thread', () => {
    expect(parseSlackLink('https://x.slack.com/archives/C0123ABCD/p1797857559353509?thread_ts=1797330728.483089&cid=C0123ABCD')).toEqual({
      channelId: 'C0123ABCD',
      messageTs: '1797857559.353509',
      threadTs: '1797330728.483089'
    })
  })

  it('a message outside a thread has no threadTs', () => {
    const link = parseSlackLink('https://x.slack.com/archives/D0123ABCD/p1797857559353509')
    expect(link).toEqual({ channelId: 'D0123ABCD', messageTs: '1797857559.353509' })
    expect(link).not.toHaveProperty('threadTs')
  })

  it.each([
    ['slack.com itself', 'https://slack.com/archives/C1/p1797857559353509'],
    ['an enterprise host', 'https://x.enterprise.slack.com/archives/C1/p1797857559353509'],
    ['capitals in the host', 'https://X.Slack.com/archives/C1/p1797857559353509'],
    ['a slash at the end', 'https://x.slack.com/archives/C1/p1797857559353509/']
  ])('accepts %s', (_name, raw) => {
    expect(parseSlackLink(raw)).toEqual({ channelId: 'C1', messageTs: '1797857559.353509' })
  })

  it.each(['', 'yesterday', '1797330728', '1797330728.48308', '1797330728.4830899', '1797330728.483089 or so', '../../etc'])(
    'a bad thread_ts (%j) keeps the rest',
    (thread) => {
      const link = parseSlackLink(`https://x.slack.com/archives/C1/p1797857559353509?thread_ts=${encodeURIComponent(thread)}`)
      expect(link).toEqual({ channelId: 'C1', messageTs: '1797857559.353509' })
      expect(link).not.toHaveProperty('threadTs')
    }
  )

  it.each([
    ['http', 'http://x.slack.com/archives/C1/p1797857559353509'],
    ['another host that starts like Slack', 'https://slack.com.evil.test/archives/C1/p1797857559353509'],
    ['another host that ends like Slack', 'https://notslack.com/archives/C1/p1797857559353509'],
    ['a user name before another host', 'https://x.slack.com@evil.test/archives/C1/p1797857559353509'],
    ['a user name and password', 'https://me:secret@x.slack.com/archives/C1/p1797857559353509'],
    ['no message', 'https://x.slack.com/archives/C1'],
    ['a message without its p', 'https://x.slack.com/archives/C1/1797857559353509'],
    ['15 digits', 'https://x.slack.com/archives/C1/p179785755935350'],
    ['17 digits', 'https://x.slack.com/archives/C1/p17978575593535090'],
    ['something after the message', 'https://x.slack.com/archives/C1/p1797857559353509/more'],
    ['a channel name instead of its id', 'https://x.slack.com/archives/general/p1797857559353509'],
    ['an id with other characters', 'https://x.slack.com/archives/C1%0AC2/p1797857559353509'],
    ['no channel', 'https://x.slack.com/archives//p1797857559353509'],
    ['an id of one character', 'https://x.slack.com/archives/C/p1797857559353509'],
    ['an id of 21 characters', `https://x.slack.com/archives/${'C'.repeat(21)}/p1797857559353509`],
    ['another page', 'https://x.slack.com/files/C1/p1797857559353509'],
    ['no link', 'not a link'],
    ['nothing', '']
  ])('is undefined for %s', (_name, raw) => {
    expect(parseSlackLink(raw)).toBeUndefined()
  })

  it.each([undefined, null, 5, {}])('never throws, also for %j', (raw) => {
    expect(parseSlackLink(raw as unknown as string)).toBeUndefined()
  })
})

describe('messageLink', () => {
  it('is the link of another message outside a thread, in the same place', () => {
    const link = messageLink('https://x.slack.com/archives/D0123ABCD/p1797857559353509?thread_ts=1797330728.483089&cid=D0123ABCD#a', '1700000000.000100')
    expect(link).toBe('https://x.slack.com/archives/D0123ABCD/p1700000000000100')
    expect(parseSlackLink(link)).toEqual({ channelId: 'D0123ABCD', messageTs: '1700000000.000100' })
    expect(messageLink('https://x.slack.com/archives/D0123ABCD/p1797857559353509/', '1700000000.000100')).toBe(link)
  })

  it('names the thread of a reply', () => {
    const link = messageLink('https://x.slack.com/archives/D0123ABCD/p1797857559353509', '1700000005.000100', '1700000000.000100')
    expect(link).toBe('https://x.slack.com/archives/D0123ABCD/p1700000005000100?thread_ts=1700000000.000100&cid=D0123ABCD')
    expect(parseSlackLink(link)).toEqual({ channelId: 'D0123ABCD', messageTs: '1700000005.000100', threadTs: '1700000000.000100' })
  })
})

describe('the ids', () => {
  it.each([
    ['C1', true],
    ['D0123ABCD', true],
    ['C'.repeat(20), true],
    ['C', false],
    ['C'.repeat(21), false],
    ['general', false],
    ['C1\n', false],
    ['', false]
  ])('%j is a channel id: %j', (id, ok) => expect(CHANNEL_ID_PATTERN.test(id)).toBe(ok))

  it.each([
    ['1797857559.353509', true],
    ['1797857559', false],
    ['1797857559.353509\n', false]
  ])('%j is the id of a message: %j', (ts, ok) => expect(MESSAGE_TS_PATTERN.test(ts)).toBe(ok))
})

describe('isDirectMessage', () => {
  it.each([
    ['D0123ABCD', true],
    ['C0123ABCD', false],
    ['G0123ABCD', false],
    ['', false]
  ])('%j: %j', (id, direct) => expect(isDirectMessage(id)).toBe(direct))
})

describe('slackTsToMs', () => {
  it.each([
    ['1797857559.353509', 1797857559353],
    // Cut, not rounded.
    ['1797857559.999999', 1797857559999],
    ['1797857559.001000', 1797857559001],
    ['1797857559.000000', 1797857559000]
  ])('%s is %d', (ts, ms) => expect(slackTsToMs(ts)).toBe(ms))

  it.each(['', '1797857559', '1797857559353509', '1797857559.35350', '1797857559.3535090', '-797857559.353509', ' 1797857559.353509', '1797857559.353509\n', 'now'])(
    'is undefined for %j',
    (ts) => expect(slackTsToMs(ts)).toBeUndefined()
  )
})

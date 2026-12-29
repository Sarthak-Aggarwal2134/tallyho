// What counts as "it is in Slack": only an answer that names the draft or the message, in the conversation that was asked for.
import { describe, expect, it } from 'vitest'
import { readReplyAnswer } from '../../src/main/slack/replyAnswer'

const NOW = 1766700100_000
const D = 'D0EXAMPLE1'
const text = 'See https://example.slack.com/archives/C0EXAMPLE9/p1766700099000100, channel_not_found'
const draft = { place: { channelId: D }, how: 'draft' as const, text, after: '1766700000.000100', now: NOW }
const send = { place: { channelId: 'C0EXAMPLE1', threadTs: '1766700000.000100' }, how: 'send' as const, text, after: '1766700050.000100', now: NOW }
const says = (o: unknown, isError = false) => ({ isError, content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o) }] })
/** A real one, with other ids. */
const REAL = {
  channel_link: `https://example.slack.com/archives/${D}`,
  widget_id: 'w1',
  draft_id: 'Dr0EXAMPLE1',
  channel_info: { channel_id: D, name: 'Robin', is_dm: true },
  result: 'Draft created. The user can review, edit, and send it from Drafts & Sent in Slack.'
}

describe('a draft', () => {
  it('is there when the answer names it in that conversation', () => {
    expect(readReplyAnswer(says(REAL), draft)).toEqual({ is: 'drafted' })
    expect(readReplyAnswer({ isError: false, content: [{ type: 'text', text: 'A notice.' }, { type: 'text', text: JSON.stringify({ ...REAL, message: text }) }] }, draft)).toEqual({ is: 'drafted' })
  })

  it.each([
    ['another conversation', { ...REAL, channel_info: { channel_id: 'D0EXAMPLE2' } }],
    ['another conversation in its link alone', { ...REAL, channel_link: 'https://example.slack.com/archives/D0EXAMPLE2' }],
    ['no conversation', { draft_id: 'Dr0EXAMPLE1' }],
    ['no draft', { ...REAL, draft_id: undefined }],
    ['words alone', 'Draft created.'],
    ['an error nobody knows', { ...REAL, error: 'odd' }]
  ])('may be there after %s', (_name, o) => {
    expect(readReplyAnswer(says(o), draft)).toEqual({ is: 'unsure' })
  })

  it.each([
    ['attached_draft_exists', 'A draft already waits in this conversation. Send or delete it in Slack first.'],
    ['not_in_channel', 'You are not in this channel, so Slack takes no draft for it.'],
    ['failed_to_create_draft', 'Slack could not make the draft. Try again.']
  ])('was refused with %s', (code, reason) => {
    expect(readReplyAnswer(says(`Error: ${code}`, true), draft)).toEqual({ is: 'refused', reason })
    expect(readReplyAnswer(says({ error: code }), draft)).toEqual({ is: 'refused', reason })
    // Said without an error it proves nothing.
    expect(readReplyAnswer(says(`Error: ${code}`), draft)).toEqual({ is: 'unsure' })
  })

  it('a code that stands in the text itself is no refusal', () => {
    expect(readReplyAnswer(says(`timed out: ${text}`, true), draft)).toEqual({ is: 'unsure' })
    expect(readReplyAnswer(says('timed out', true), draft)).toEqual({ is: 'unsure' })
  })
})

describe('a message', () => {
  const ts = '1766700100.000200'
  const link = 'https://example.slack.com/archives/C0EXAMPLE1/p1766700100000200?thread_ts=1766700000.000100&cid=C0EXAMPLE1'
  it.each([
    ['its link', { message_link: link }],
    ['its time and channel', { ok: true, channel: 'C0EXAMPLE1', ts, message: { text, thread_ts: '1766700000.000100', ts } }],
    ['its link in words', `Sent: ${link}`],
    ['its link in words that repeat the text', `Sent "${text}": ${link}`]
  ])('was sent when the answer has %s', (_name, o) => {
    expect(readReplyAnswer(says(o), send)).toEqual({ is: 'sent', ts })
  })

  it.each<[string, unknown, boolean?]>([
    ['the link of the thread', { message_link: 'https://example.slack.com/archives/C0EXAMPLE1/p1766700000000100' }],
    ['a message that was there before', { channel: 'C0EXAMPLE1', ts: '1766700050.000100' }],
    ['one of another day', { channel: 'C0EXAMPLE1', ts: '1766800000.000100' }],
    ['another channel', { channel: 'C0EXAMPLE2', ts }],
    ['another thread', { channel: 'C0EXAMPLE1', ts, thread_ts: '1766700001.000100' }],
    ['two messages', { channel: 'C0EXAMPLE1', messages: [{ ts }, { ts: '1766700101.000200' }] }],
    ['a time without a channel', { ts }],
    ['nothing', ''],
    ['that it worked', { ok: true }],
    ['a draft instead', { draft_id: 'Dr1', channel_id: 'C0EXAMPLE1' }],
    ['an error with a link', { message_link: link }, true],
    ['an error that a draft can have', 'channel_not_found', true]
  ])('may have gone through after %s', (_name, o, isError) => {
    expect(readReplyAnswer(says(o, isError), send)).toEqual({ is: 'unsure' })
  })

  it('in direct messages a message of the conversation itself is in no thread', () => {
    const direct = { ...send, place: { channelId: D } }
    expect(readReplyAnswer(says({ channel: D, ts }), direct)).toEqual({ is: 'sent', ts })
    expect(readReplyAnswer(says({ channel: D, ts, thread_ts: ts }), direct)).toEqual({ is: 'sent', ts })
    expect(readReplyAnswer(says({ channel: D, ts, thread_ts: '1766700000.000100' }), direct)).toEqual({ is: 'unsure' })
  })
})

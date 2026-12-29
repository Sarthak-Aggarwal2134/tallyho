// A message that says nothing but thanks waits for nobody. One word more, and it asks as before.
import { describe, expect, it } from 'vitest'
import { isWaiting, latestAsk, MAX_MESSAGES, meantForUser, mergeMessages, openAsks, slackPreview } from '@shared/slackThread'
import type { SlackMessage, SlackRef } from '@shared/ticket'
import { cpuMs } from './cpuTime'
import { asks, directTicket, mine, MINUTE, SENT, slackLink, slackTicket, tsAt, withThreads } from './slackTickets'

const ME = '<@U0EXAMPLE1|sam>'
/** As Jane writes it in a channel, after an answer of the user's, whose name is Sam Roe. */
const waitsFor = (text: string, over: Partial<SlackMessage> = {}): boolean =>
  isWaiting(slackTicket([asks('Jane Doe', 'can you look?'), mine('fixed', SENT + MINUTE), { ...asks('Jane Doe', text, SENT + 2 * MINUTE), ...over }]))
const says = (author: string, text: string, at: number): SlackMessage => ({ ts: tsAt(at), author, text })

describe('nothing but thanks', () => {
  it.each([
    'thanks', 'Thanks!', 'THANK YOU', 'thank you.', 'thx', 'ty', 'Ty :)', 'Many thanks!', 'thanks so much', 'Thanks a lot!!', 'Thanks again', 'thank you so much again', 'Thanks, again',
    'Thanks! Thank you so much', '*Thanks* _a lot_', '"thanks"', 'thanks\n\nthank you', 'thank\u00A0you', 'thanks\u200B',
    // The user, by a mention, and by the name that stands on his own messages.
    `Thank you ${ME}!`, `${ME} thanks`, `${ME}, <!subteam^S0EXAMPLE1|@web-crew> thank you`, 'Thank you @you!', 'Thanks Sam', 'Sam, thank you!', 'thanks so much, Sam Roe', 'Thanks @Sam Roe', 'thanks @sam',
    // Her own name below it.
    'Thanks,\nJane', 'Thank you, Jane Doe',
    // Pictures: Slack's, those of a workspace, and typed ones.
    'Thanks :pray:', ':pray::skin-tone-3: thank you :tada:', 'thanks :blob-dance:', 'Thank you 🙏🏽❤️', '👩‍💻 thx', 'thanks 🇩🇪'
  ])('waits for nobody: %s', (text) => expect(waitsFor(text)).toBe(false))
})

describe('anything else in it, and it asks as before', () => {
  it.each([
    'Thanks, can you also look at the export', 'thanks! one more thing', 'Thanks for the fix', 'thanks but no', 'no thanks', 'Thanks, done', 'thanks 1', 'thanks +1',
    'thanks?', 'Thanks ❓', 'thanks :question:', 'thanks :grey_question:', 'thanks :interrobang:', 'thanks ⁉️', 'thanks？', '¿thanks',
    'Thanks https://example.com/a', 'thanks <https://example.com/a|here>', 'thanks <https://example.com/a|thanks>', 'thanks `x`', '```thanks```', 'Thanks <#C0EXAMPLE1|web-shop>', 'thanks a@b.test', 'thanks ABC-12', '> thanks',
    // It may go on where nobody can see it.
    'Thanks…', 'thanks...',
    // A name that nobody has here can be a word with a meaning.
    'Thanks Robin', 'thanks all', 'Thanks deploy', '@sam',
    // Not in the list: "Done" often means "look again".
    'Done', 'ok', 'approved', '+1', ':+1:', ':pray:', '🙏', 'so much', 'again', 'a lot', 'cheers', 'thankyou', 'thankless', ME, '', ' '
  ])('waits: %s', (text) => expect(waitsFor(text)).toBe(true))

  it('a text that was cut, and one that the user has made a ticket of himself', () => {
    expect(waitsFor('Thanks', { cut: true })).toBe(true)
    expect(waitsFor('Thanks', { byApp: false })).toBe(true)
  })

  it('"Ty" alone to somebody of that name is a call, and no thanks', () => {
    const me = { ...mine('hello', SENT), author: 'Ty Roe' }
    expect(isWaiting(directTicket([me, says('Jane Doe', 'Ty!', SENT + MINUTE)]))).toBe(true)
    expect(isWaiting(directTicket([me, says('Jane Doe', 'Thanks Ty!', SENT + MINUTE)]))).toBe(false)
  })

  it('a name counts as one from the user and from whoever wrote it, not from others: these can be left out of a long thread', () => {
    const thread = [asks('Bob Loe', 'can you look?'), mine('fixed', SENT + MINUTE)]
    expect(isWaiting(slackTicket([...thread, asks('Jane Doe', 'Thanks Bob', SENT + 2 * MINUTE)]))).toBe(true)
    expect(isWaiting(slackTicket([...thread, asks('Bob Loe', 'Thanks, Bob', SENT + 2 * MINUTE)]))).toBe(false)
  })
})

describe('what follows from it', () => {
  it('in a direct message too, with one person, and in a chat of Teams', () => {
    expect(isWaiting(directTicket([says('Jane Doe', 'thank you!', SENT)]))).toBe(false)
    expect(isWaiting(directTicket([says('Jane Doe', 'can you look?', SENT), says('Jane Doe', 'thank you!', SENT + MINUTE)]))).toBe(true)
  })

  it('an older ask waits as before, and the row and the time of the ticket are of that one', () => {
    const t = slackTicket([asks('Jane Doe', 'can you look?'), asks('Jane Doe', `thank you ${ME}`, SENT + MINUTE)])
    expect(isWaiting(t)).toBe(true)
    expect(openAsks(t.slack!).map((m) => m.ts)).toEqual([tsAt(SENT)])
    expect(latestAsk(t.slack!)).toBe(tsAt(SENT))
    expect(slackPreview(t)).toMatchObject({ author: 'Jane Doe', text: 'can you look?', at: SENT })
  })

  it('it is shown like any other message: alone, and as the latest one when nothing waits', () => {
    expect(slackPreview(slackTicket([asks('Jane Doe', 'Thank you!')]))).toMatchObject({ author: 'Jane Doe', text: 'Thank you!', at: SENT })
    expect(slackPreview(slackTicket([asks('Jane Doe', 'can you look?'), mine('fixed', SENT + MINUTE), asks('Jane Doe', 'Thank you!', SENT + 2 * MINUTE)]))).toMatchObject({ text: 'Thank you!' })
    expect(meantForUser(slackTicket([asks('Jane Doe', 'Thank you!')]).slack!)).toHaveLength(1)
  })

  it('a thread that is attached to a ticket waits for nobody either', () => {
    const jira = { ...slackTicket([]), source: 'jira' as const }
    delete (jira as { slack?: SlackRef }).slack
    expect(isWaiting(withThreads(jira, [asks('Jane Doe', 'thanks!')]))).toBe(false)
    expect(isWaiting(withThreads(jira, [asks('Jane Doe', 'thanks!')], [asks('Bob Loe', 'thanks, and the export?')]))).toBe(true)
  })

  it('a mark on thanks says that this is no direct message, also without a link: nobody else begins to ask', () => {
    const ref: SlackRef = { channel: '#x', author: 'Jane Doe', permalink: '', threadTs: tsAt(SENT), messages: [says('Bob Loe', 'I will do it', SENT), asks('Jane Doe', 'thanks', SENT + MINUTE)] }
    expect(isWaiting({ slack: ref, done: false })).toBe(false)
    // Nor when so many follow that some are left out.
    const more = Array.from({ length: 40 }, (_, i) => says('Bob Loe', `step ${i}`, SENT + (i + 2) * MINUTE))
    const messages = mergeMessages(ref.messages, more)
    expect(messages).toHaveLength(MAX_MESSAGES)
    expect(isWaiting({ slack: { ...ref, messages }, done: false })).toBe(false)
  })

  it('leaving out messages changes nothing of it: the ask that waits stays, not the thanks behind it', () => {
    const all = [says('Jane Doe', 'hello', SENT), asks('Jane Doe', 'can you look?', SENT + MINUTE), asks('Jane Doe', 'thanks!', SENT + 2 * MINUTE), ...Array.from({ length: 40 }, (_, i) => says('Bob Loe', `step ${i}`, SENT + (i + 3) * MINUTE))]
    const ref = { permalink: `${slackLink(SENT)}?thread_ts=${tsAt(SENT)}` }
    const messages = mergeMessages(undefined, all, ref)
    expect(openAsks({ ...ref, messages }).map((m) => m.ts)).toEqual([tsAt(SENT + MINUTE)])
  })

  it('costs next to nothing, as every row asks for it', () => {
    const long = `${'thanks '.repeat(280)}x`
    const t = slackTicket(Array.from({ length: 30 }, (_, i) => asks('Jane Doe', long, SENT + i * MINUTE)))
    expect(cpuMs(() => { for (let i = 0; i < 300; i++) isWaiting(t) })).toBeLessThan(300)
  })
})

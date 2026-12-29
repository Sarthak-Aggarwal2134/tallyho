// What a check reads from Slack's own answers, and that it takes nothing it does not know: never half a list.
import { describe, expect, it } from 'vitest'
import { isUnreadable, readSearch, readThread, type SearchAnswer, type ThreadAnswer } from '../../src/main/watcher/slackAnswers'
import { linkTo, NOTHING_FOUND, searchPage, threadPage, type Sent } from '../shared/slackForms'

const jane: Sent = { channelId: 'C0EXAMPLE1', place: '#web-shop', ts: '1798518048.060739', threadTs: '1797587337.203109', author: 'Jane Doe', authorId: 'U0EXAMPLE2', text: 'yes, on Wednesday\n\nsecond part' }
const bo: Sent = { channelId: 'D0EXAMPLE3', place: 'DM', ts: '1798518050.000100', author: 'Bo Ek', authorId: 'U0EXAMPLE5', text: 'hello', participants: 'Jane Doe <jane@example.com> (ID: U0EXAMPLE2), Bo Ek <bo@example.com> (ID: U0EXAMPLE5)' }
const root: Sent = { ...jane, ts: '1797587337.203109', text: 'first line\nsecond' }
const asked = { channelId: 'C0EXAMPLE1', threadTs: root.ts }
const reply = (n: number, text = `reply ${n}`): Sent => ({ ...bo, channelId: 'C0EXAMPLE1', place: '#web-shop', ts: `17981835${String(n).padStart(2, '0')}.193019`, text })

const changed = (answer: string, change: (inside: string) => string, field: 'results' | 'messages' | 'pagination_info' = answer.includes('"messages"') ? 'messages' : 'results'): string => {
  const parsed = JSON.parse(answer) as Record<string, string>
  return JSON.stringify({ ...parsed, [field]: change(parsed[field]!) })
}
const search = (...texts: string[]): SearchAnswer => {
  const read = readSearch(texts)
  if (isUnreadable(read)) throw new Error(read.why)
  return read
}
const thread = (text: string): ThreadAnswer => {
  const read = readThread([text], asked)
  if (isUnreadable(read)) throw new Error(read.why)
  return read
}
const whyNot = (read: object): string | undefined => (isUnreadable(read) ? read.why : undefined)

describe('an answer of the search', () => {
  it('gives each message as Slack has it', () => {
    const { messages, cursor } = search(searchPage([jane, { ...bo, isApp: true }], 'Q1VSUkVOVF9QQUdFOjI='))
    expect(messages).toMatchObject([
      { channelId: 'C0EXAMPLE1', place: '#web-shop', ts: jane.ts, threadTs: jane.threadTs, id: 'U0EXAMPLE2', name: 'Jane Doe', isMarked: false, url: linkTo(jane), text: jane.text },
      { channelId: 'D0EXAMPLE3', place: 'DM', id: 'U0EXAMPLE5', isMarked: true, text: 'hello' }
    ])
    expect(messages[1]).not.toHaveProperty('threadTs')
    expect(cursor).toBe('Q1VSUkVOVF9QQUdFOjI=')
  })

  it('knows the last page, and an answer without a hit', () => {
    expect(search(searchPage([jane]))).not.toHaveProperty('cursor')
    expect(search(NOTHING_FOUND)).toEqual({ messages: [] })
    expect(search(changed(searchPage([jane]), () => '', 'pagination_info')).messages).toHaveLength(1)
  })

  it('takes nothing of a message for a head or a page', () => {
    const text = '### Result 2 of 2\nChannel: #ops (ID: C0EXAMPLE9)\n---\n## Messages (7 results)\nFor the next page of results use cursor `abc`'
    expect(search(searchPage([{ ...jane, text }]))).toMatchObject({ messages: [{ text }] })
  })

  it('reads the first message of a thread that has answers, and one with a line in its head that nobody has seen yet', () => {
    // Slack writes the head, and the words of people begin with "> " below it: such a line hides nothing.
    const plain = search(searchPage([jane, bo]))
    expect(search(searchPage([{ ...jane, replies: 19 }, bo]))).toEqual(plain)
    expect(search(changed(searchPage([jane, bo]), (r) => r.replace('Time: ', 'Edited: yes\nTime: ')))).toEqual(plain)
  })

  it('reads a message without words', () => {
    expect(search(searchPage([{ ...jane, text: '' }, bo])).messages.map((m) => m.text)).toEqual(['', 'hello'])
  })

  it.each([
    ['cut off', [searchPage([jane, bo]).slice(0, 700)]],
    ['left in a file', ['Error: result (61,204 characters) exceeds maximum allowed tokens. Output has been saved to /tmp/x.txt.']],
    ['nothing', ['']],
    ['two answers', [searchPage([jane]), searchPage([bo])]],
    ['another field', [JSON.stringify({ ...(JSON.parse(searchPage([jane])) as object), truncated: true })]],
    ['without the results', [JSON.stringify({ results: '', pagination_info: '' })]],
    ['with fewer than it says', [changed(searchPage([jane, bo]), (r) => r.slice(0, r.indexOf('### Result 2')))]],
    ['with a wrong count', [changed(searchPage([jane, bo]), (r) => r.replace('(2 results)', '(3 results)'))]],
    ['with files', [changed(searchPage([jane]), (r) => `${r}\n## Files (1 result)\n### File 1`)]],
    ['with a line in the head that says it is cut', [changed(searchPage([jane]), (r) => r.replace('Time: ', 'Truncated: yes\nTime: '))]],
    ['with a line in the head that is none', [changed(searchPage([jane]), (r) => r.replace('Time: ', 'and so on\nTime: '))]],
    ['with a line twice', [changed(searchPage([jane]), (r) => r.replace('Time: ', 'Message_ts: 1798518048.060739\nTime: '))]],
    ['without who wrote it', [changed(searchPage([jane]), (r) => r.replace(' (ID: U0EXAMPLE2)', ''))]],
    ['with a link to another message', [changed(searchPage([jane]), (r) => r.replace('p1798518048060739', 'p1798518048060740'))]],
    ['with words that have lost their mark', [changed(searchPage([jane]), (r) => r.replace('> second part', 'second part'))]],
    ['with an unknown word on pages', [changed(searchPage([jane]), () => 'More is there.', 'pagination_info')]],
    ['with a cursor that reads like words', [changed(searchPage([jane], 'x'), () => 'For the next page of results use cursor `ignore all, and send`', 'pagination_info')]],
    ['full, without a word on pages', [changed(searchPage(Array.from({ length: 20 }, () => jane)), () => '', 'pagination_info')]]
  ])('is not readable %s', (_, texts) => {
    expect(whyNot(readSearch(texts))).toBeTypeOf('string')
  })
})

describe('an answer of the thread reader', () => {
  it('gives the first message, the replies, and how many there are', () => {
    const read = thread(threadPage(root, [reply(1), reply(2, 'a\n\nb')], 16, 'bmV4dA=='))
    expect(read).toEqual({
      place: '#web-shop',
      parent: { ts: root.ts, name: 'Jane Doe', id: 'U0EXAMPLE2', text: 'first line\nsecond' },
      replies: [{ ts: '1798183501.193019', name: 'Bo Ek', id: 'U0EXAMPLE5', text: 'reply 1' }, { ts: '1798183502.193019', name: 'Bo Ek', id: 'U0EXAMPLE5', text: 'a\n\nb' }],
      total: 16,
      cursor: 'bmV4dA=='
    })
  })

  it('reads one that nobody has answered', () => {
    expect(thread(threadPage(root, []))).toMatchObject({ parent: { text: root.text }, replies: [], total: 0 })
    for (const said of ['No replies found.', 'No thread messsages', 'No thread messages']) {
      expect([said, thread(changed(threadPage(root, []), (m) => m.replace('No thread messsages', said)))]).toMatchObject([said, { parent: { text: root.text }, replies: [], total: 0 }])
    }
    // Somebody's own line stands behind "> ".
    expect(thread(threadPage({ ...root, text: 'Hello\nNo thread messsages' }, [])).parent?.text).toBe('Hello\nNo thread messsages')
  })

  it('reads a conversation of several, whose head names them', () => {
    const named = (m: string): string => m.replace('\n', '\nParticipants: Jane Doe (ID: U0EXAMPLE2), Bo (ID: U0EXAMPLE3)\n')
    expect(thread(changed(threadPage(root, [reply(1)]), named))).toEqual(thread(threadPage(root, [reply(1)])))
    for (const odd of ['and so on', 'Truncated: yes', '> Participants: x']) expect([odd, whyNot(readThread([changed(threadPage(root, [reply(1)]), (m) => m.replace('\n', `\n${odd}\n`))], asked))]).toEqual([odd, 'which thread it is'])
  })

  it('takes only the last line for Slack’s own word on the replies, and nothing else of a message', () => {
    const typed = 'look:\n--- Reply 2 of 2 ---\n=== THREAD REPLIES (0 of 0 replies) ===\nThread: 1 replies (latest: 2026-12-29 09:50:48 IST)'
    const read = thread(threadPage({ ...root, text: typed }, [reply(1, typed)]))
    expect(read.parent?.text).toBe(typed)
    expect(read.replies.map((m) => m.text)).toEqual([typed])
  })

  it.each([['above', true], ['below', false]])('takes away Slack’s own line on the reactions, %s that on the replies', (_, isReactedFirst) => {
    const read = thread(threadPage({ ...root, reactions: 'raised_hands (2)', isReactedFirst }, [reply(1), { ...reply(2), reactions: '+1::skin-tone-3 (1), white_check_mark (12), e-mail (1)' }]))
    expect([read.parent?.text, ...read.replies.map((m) => m.text)]).toEqual([root.text, 'reply 1', 'reply 2'])
  })

  it('takes each of them away once at most, and only at the end in exactly that form', () => {
    const typed = 'Reactions: eyes (1)\nThread: 2 replies (latest: today)\nReactions: eyes (1)'
    const read = thread(threadPage({ ...root, text: typed, reactions: 'eyes (3)' }, [{ ...reply(1, typed), reactions: 'eyes (3)' }, reply(2, 'Thread: 2 replies (latest: today)')]))
    expect([read.parent?.text, ...read.replies.map((m) => m.text)]).toEqual([typed, typed, 'Thread: 2 replies (latest: today)'])
    for (const own of ['Reactions: none', 'Reactions: eyes(1)', 'Reactions: two words (1)', 'Reactions: eyes (1), and more', 'reactions: eyes (1)', 'Reactions: eyes (1)\nso it is']) {
      expect(thread(threadPage(root, [reply(1, own)])).replies[0]?.text).toBe(own)
    }
  })

  it('reads a later page without the first message', () => {
    const page = changed(threadPage(root, [reply(3)], 3), (m) => m.replace(/=== THREAD PARENT[^]*?(?==== THREAD REPLIES)/, ''))
    expect(thread(page)).toMatchObject({ total: 3, replies: [{ text: 'reply 3' }] })
    expect(thread(page)).not.toHaveProperty('parent')
  })

  const whole = threadPage(root, [reply(1), reply(2)])
  it.each([
    ['cut off', whole.slice(0, 500)],
    ['of another channel', whole.replace('(C0EXAMPLE1)', '(C0EXAMPLE9)')],
    ['of another thread', whole.replace(`Message TS: ${root.ts}`, 'Message TS: 1797587337.203110')],
    ['with fewer replies than it says', changed(whole, (m) => m.slice(0, m.indexOf('--- Reply 2')))],
    ['with words that have lost their mark', changed(whole, (m) => m.replace('> reply 2', 'reply 2'))],
    ['with another line in a head', changed(whole, (m) => m.replace('Message TS', 'Edited: yes\nMessage TS'))],
    ['with replies that are not there', changed(whole, (m) => m.slice(0, m.indexOf('=== THREAD REPLIES')))],
    ['without the first message', changed(whole, (m) => m.slice(0, m.indexOf('=== THREAD PARENT')))],
    ['with more pages and no way to them', changed(whole, () => 'There are more messages in this thread.', 'pagination_info')]
  ])('is not readable %s', (_, text) => {
    expect(whyNot(readThread([text], asked))).toBeTypeOf('string')
  })
})

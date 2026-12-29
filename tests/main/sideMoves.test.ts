// What was typed and not sent while the chat goes into a window of its own and back: it is in one place, and never lost or there twice.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KeptUnsent } from '@shared/sideChat'
import type { KeptReply, PageWords } from '@shared/pageWords'
import type { ReplyPlace } from '@shared/slackReply'
import { createSideMoves, type SideMoves } from '../../src/main/side/sideMoves'

/** As the calls do it: what a window sends has both. */
const keep = (pageId: number, k: KeptUnsent): void => {
  m.keep(pageId, k)
  if (k.page) m.keepPage(pageId, { taken: k.taken, page: k.page })
}
const APP = 1
const [ONE, TWO] = [2, 3]
let asked: Set<string>
let tell: ReturnType<typeof vi.fn<(ticketId: string, pageId: number | undefined) => void>>
let m: SideMoves
/** Whose thread an answer names. */
let isOwnPlace: (ticketId: string, place: ReplyPlace) => Promise<boolean>
const kept = (over: Partial<KeptUnsent> = {}): KeptUnsent => ({ taken: 0, questions: [], ...over })
const take = (page = APP, id = 'A'): Array<{ text: string; about?: string; question?: string }> => m.take(page, id).map(({ text, about, question }) => ({ text, ...(about !== undefined && { about }), ...(question !== undefined && { question }) }))
beforeEach(() => {
  asked = new Set()
  tell = vi.fn()
  isOwnPlace = async () => true
  m = createSideMoves({ tell, isOwnPlace, wasAsked: async (_id, q) => asked.has(q) })
})

describe('out', () => {
  it('what the app gives waits for the window, which is told, and nobody else can take it', () => {
    m.opened(ONE, 'A')
    m.give('A', { text: 'Half a thou', about: 'The ideas behind it' })
    expect(tell.mock.calls).toEqual([['A', ONE]])
    expect([take(APP), take(ONE, 'B')]).toEqual([[], []])
    expect(take(ONE)).toEqual([{ text: 'Half a thou', about: 'The ideas behind it' }])
  })

  it('it waits until the window says that it has it, as the window could go in between', () => {
    m.opened(ONE, 'A')
    m.give('A', { text: 'one' })
    const [first] = m.take(ONE, 'A')
    m.give('A', { text: 'two' })
    keep(ONE, kept({ taken: first!.n, draft: { text: 'one' } }))
    expect(take(ONE)).toEqual([{ text: 'two' }])
  })
})

describe('back', () => {
  it('the app gets what the window had last: a question on its way, a held one, and the field, each once', async () => {
    m.opened(ONE, 'A')
    keep(ONE, kept({ draft: { text: 'And th' } }))
    keep(ONE, kept({ questions: [{ id: 'q1', text: 'Why?', about: 'The change' }, { id: 'q2', text: 'How?' }], draft: { text: 'And then' } }))
    asked.add('q2')
    m.left(ONE)
    expect(take()).toEqual([])
    await m.gone(ONE)
    expect(tell).toHaveBeenLastCalledWith('A', undefined)
    expect(take()).toEqual([{ text: 'Why?', about: 'The change' }, { text: 'And then' }])
    expect(take()).toEqual([])
    // Gone is told more than once, as a window that broke is closed too.
    await m.gone(ONE)
    expect(take()).toEqual([])
  })

  it('a letter that comes while the window closes still counts', async () => {
    m.opened(ONE, 'A')
    keep(ONE, kept({ draft: { text: 'Wh' } }))
    m.left(ONE)
    keep(ONE, kept({ draft: { text: 'Why' } }))
    await m.gone(ONE)
    keep(ONE, kept({ draft: { text: 'of nobody' } }))
    expect(take()).toEqual([{ text: 'Why' }])
  })

  it('what the window never took comes back; a press that was to be asked there is asked nowhere, and only names its part', async () => {
    m.opened(ONE, 'A')
    m.give('A', { text: 'typed' })
    m.give('A', { text: '', about: 'The ideas behind it', question: 'What does it mean?' })
    await m.gone(ONE)
    expect(take()).toEqual([{ text: 'typed' }, { text: '', about: 'The ideas behind it' }])
  })

  it('a page that is loaded again finds there what it had, and only that', async () => {
    m.opened(ONE, 'A')
    await m.began(ONE)
    expect(tell).not.toHaveBeenCalled()
    m.give('A', { text: 'given' })
    keep(ONE, kept({ taken: 1, questions: [{ id: 'q1', text: 'Why?' }, { id: 'q2', text: 'How?' }], draft: { text: 'And' } }))
    asked.add('q2')
    const again = m.began(ONE)
    // The new page says at once that it has nothing.
    keep(ONE, kept())
    await again
    expect([take(APP), take(ONE)]).toEqual([[], [{ text: 'Why?' }, { text: 'And' }]])
    await m.gone(ONE)
    expect(take()).toEqual([{ text: 'Why?' }, { text: 'And' }])
  })

  it('opened again at once, the words go to the new window', async () => {
    m.opened(ONE, 'A')
    keep(ONE, kept({ draft: { text: 'Why' } }))
    m.left(ONE)
    m.opened(TWO, 'A')
    await m.gone(ONE)
    expect([take(APP), take(TWO)]).toEqual([[], [{ text: 'Why' }]])
  })

  it('what the app gives when the window has just gone comes back to the app', async () => {
    m.opened(ONE, 'A')
    m.left(ONE)
    m.give('A', { text: 'late' })
    expect(take()).toEqual([{ text: 'late' }])
  })
})

const reply = (text: string, threadTs = '1.000001'): KeptReply => ({ text, place: { channelId: 'C0EXAMPLE1', threadTs }, since: '' })
const page = (...replies: KeptReply[]): PageWords => ({ replies, lines: [] })
const replies = (pageId = APP, id = 'A'): string[] => m.take(pageId, id).flatMap((w) => w.page?.replies.map((r) => r.text) ?? [])

describe('a window with the whole ticket', () => {
  const CHAT = 7

  it('has the chat and the words of the page, and the app has neither', () => {
    m.opened(ONE, 'A', 'ticket')
    m.give('A', { text: 'Half a thou' })
    m.give('A', { text: '', page: page(reply('Dear')) })
    expect(m.take(APP, 'A')).toEqual([])
    expect([take(ONE)[0]?.text, replies(ONE)]).toEqual(['Half a thou', ['Dear']])
    expect(tell.mock.calls).toEqual([['A', ONE], ['A', ONE]])
  })

  it('beside the window of its chat it has the words of the page alone', async () => {
    m.opened(ONE, 'A', 'ticket')
    m.opened(CHAT, 'A')
    m.give('A', { text: 'Why?', page: page(reply('Dear')) })
    expect([take(CHAT), replies(CHAT), take(ONE).map((w) => w.text), replies(ONE)]).toEqual([[{ text: 'Why?' }], [], [''], ['Dear']])
    // The chat's window goes: its words are where the page is, and not in the app.
    keep(CHAT, kept({ taken: 99, draft: { text: 'Why not?' } }))
    m.left(CHAT)
    await m.gone(CHAT)
    expect([take(APP), take(ONE).map((w) => w.text)]).toEqual([[], ['', 'Why not?']])
  })

  it('what it hands on to the window of its chat is not its own from that moment, though it goes before it has said so', async () => {
    m.opened(ONE, 'A', 'ticket')
    keep(ONE, kept({ draft: { text: 'why?' }, questions: [{ id: 'q1', text: 'How?' }], page: page(reply('Dear')) }))
    m.opened(CHAT, 'A')
    m.give('A', { text: 'How?\nwhy?' }, ONE)
    m.left(ONE)
    await m.gone(ONE)
    expect([take(CHAT), take(APP), replies()]).toEqual([[{ text: 'How?\nwhy?' }], [{ text: '' }], []])
  })

  it('what it had goes to the app when it is gone, the page and the chat', async () => {
    m.opened(ONE, 'A', 'ticket')
    keep(ONE, kept({ draft: { text: 'Why?' }, page: page(reply('Dear all')) }))
    m.left(ONE)
    // The last letter.
    keep(ONE, kept({ draft: { text: 'Why?' }, page: page(reply('Dear all,')) }))
    await m.gone(ONE)
    expect(m.waiting()).toEqual(['A'])
    const all = m.take(APP, 'A')
    expect([all.flatMap((w) => w.page?.replies.map((r) => r.text) ?? []), all.filter((w) => !w.page).map((w) => w.text)]).toEqual([['Dear all,'], ['Why?']])
    expect(m.waiting()).toEqual([])
  })

  it('while the window of its chat stays, that keeps its own words', async () => {
    m.opened(ONE, 'A', 'ticket')
    m.opened(CHAT, 'A')
    keep(ONE, kept({ page: page(reply('Dear')) }))
    m.left(ONE)
    await m.gone(ONE)
    m.give('A', { text: 'Why?' })
    expect([take(CHAT), replies()]).toEqual([[{ text: 'Why?' }], ['Dear']])
  })

  it('takes along what still waits for the app', () => {
    m.give('A', { text: '', page: page(reply('Dear')) })
    m.opened(ONE, 'A', 'ticket')
    expect([replies(APP), replies(ONE)]).toEqual([[], ['Dear']])
    expect(tell).toHaveBeenLastCalledWith('A', ONE)
  })

  it('an answer that has arrived in Slack is nowhere any more, also when the window has not heard of that', async () => {
    m.opened(ONE, 'A', 'ticket')
    keep(ONE, kept({ page: { ...page(reply('Dear'), reply('Other', '2.000002')), heard: 0 } }))
    m.sent({ n: 1, place: { channelId: 'C0EXAMPLE1', threadTs: '1.000001' }, text: 'Dear' })
    // On its way before it heard.
    keep(ONE, kept({ page: { ...page(reply('Dear'), reply('Other', '2.000002')), heard: 0 } }))
    m.left(ONE)
    await m.gone(ONE)
    expect(replies()).toEqual(['Other'])
    // Joined with others on the way: these are left.
    m.give('A', { text: '', page: { ...page(reply('Dear\nPS')), heard: 0 } })
    expect(replies()).toEqual(['PS'])
    // The same words, written again after it: these are new.
    m.give('A', { text: '', page: { ...page(reply('Dear')), heard: 1 } })
    expect(replies()).toEqual(['Dear'])
  })

  it('is for the file at each moment, wherever the words are, until the app has them', async () => {
    const saved: Array<Record<string, KeptReply[]>> = []
    m = createSideMoves({ tell, isOwnPlace, wasAsked: async () => new Promise(() => undefined), onReplies: (all) => void saved.push(all) })
    const now = (): string => Object.entries(saved.at(-1) ?? {}).map(([id, all]) => `${id}: ${all.map((r) => r.text).join('+')}`).join()
    m.opened(ONE, 'A', 'ticket')
    m.give('A', { text: '', page: page(reply('Dear')) })
    expect(now()).toBe('A: Dear')
    keep(ONE, kept({ taken: 1, page: page(reply('Dear all')), questions: [{ id: 'q1', text: 'Why?' }] }))
    expect(now()).toBe('A: Dear all')
    m.left(ONE)
    // Though nobody knows yet what becomes of its question.
    void m.gone(ONE)
    expect(now()).toBe('A: Dear all')
    m.take(APP, 'A')
    expect(now()).toBe('')
  })

  it('after a restart they wait for the window that is there again, or for the app', () => {
    m = createSideMoves({ tell, isOwnPlace, wasAsked: async () => false, kept: { A: [reply('Dear')], B: [reply('Hello')] } })
    m.opened(ONE, 'A', 'ticket')
    expect(m.waiting()).toEqual(['B'])
    expect([replies(ONE), replies(APP, 'B')]).toEqual([['Dear'], ['Hello']])
  })
})

describe('whose thread an answer is for', () => {
  const FOREIGN = '9.000009'
  let saved: string
  beforeEach(() => {
    saved = ''
    isOwnPlace = async (id, place) => id === 'A' && place.threadTs !== FOREIGN
    m = createSideMoves({ tell, wasAsked: async () => false, isOwnPlace: (...a) => isOwnPlace(...a), onReplies: (all) => void (saved += JSON.stringify(all)) })
    m.opened(ONE, 'A', 'ticket')
  })
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve))

  it('is looked up, and one of another ticket is not taken: neither for the app nor for the file', async () => {
    keep(ONE, kept({ page: page(reply('Dear'), reply('Not mine', FOREIGN)) }))
    await settle()
    m.left(ONE)
    await m.gone(ONE)
    expect(replies()).toEqual(['Dear'])
    expect([saved.includes('Dear'), saved.includes('Not mine')]).toEqual([true, false])
  })

  it('what such a window gives by itself of a page is not taken: it has said that by then', async () => {
    m.give('A', { text: 'why?', page: page(reply('Not mine', FOREIGN)) }, ONE)
    m.left(ONE)
    await m.gone(ONE)
    expect([replies(), saved.includes('Not mine')]).toEqual([[], false])
  })

  it('a thread that goes to another ticket while he writes: what he wrote is still his', async () => {
    keep(ONE, kept({ page: page(reply('De')) }))
    await settle()
    isOwnPlace = async () => false
    keep(ONE, kept({ page: page(reply('Dear')) }))
    await m.gone(ONE)
    expect(replies()).toEqual(['Dear'])
  })

  it('so is what the app gave along', async () => {
    isOwnPlace = async () => false
    m.give('A', { text: '', page: page(reply('Dear')) })
    keep(ONE, kept({ taken: 1, page: page(reply('Dear all')) }))
    await m.gone(ONE)
    expect(replies()).toEqual(['Dear all'])
  })

  it('a window that goes, or is loaded again, before that was looked up loses nothing, and a quit waits for it', async () => {
    for (const how of ['gone', 'began'] as const) {
      let answer: (isOwn: boolean) => void = () => undefined
      isOwnPlace = () => new Promise((resolve) => void (answer = resolve))
      keep(ONE, kept({ page: page(reply(how, how === 'gone' ? '1.000001' : '3.000003')) }))
      expect(m.looking()).toBeDefined()
      const over = m[how](ONE)
      // The page that is loaded again has nothing yet, and says so.
      if (how === 'began') keep(ONE, kept({ page: page() }))
      answer(true)
      await over
      await m.looking()
      expect(replies(how === 'gone' ? APP : ONE), how).toEqual([how])
      expect([saved.includes(how), m.looking()], how).toEqual([true, undefined])
      if (how === 'gone') m.opened(ONE, 'A', 'ticket')
    }
  })
})

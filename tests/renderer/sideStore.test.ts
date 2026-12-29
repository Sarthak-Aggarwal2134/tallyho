import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { DEAR_TOKENS, MAX_QUESTION_CHARS, type KeptUnsent, type SideChat, type SideResult } from '@shared/sideChat'
import { setApi } from '../../src/renderer/src/api'
import { ask, askAbout, askInItsWindow, askTyped, clear, handOver, keepInMain, leadToWords, letHeldGo, listenForChats, readSide, resetSide, sendHeld, setChatsOut, setClosed, setDraft, stop, takeWaiting, useSide, watchSide } from '../../src/renderer/src/dashboard/why/sideStore'
import { fakeSide, sideTurn } from './sideFake'

let side: ReturnType<typeof fakeSide>
let end: () => void
const now = (): ReturnType<typeof useSide.getState> => useSide.getState()
const settle = async (): Promise<void> => void (await new Promise((r) => setTimeout(r, 0)))
async function open(initial: Partial<SideChat> = {}): Promise<void> {
  side = fakeSide(initial)
  setApi({ side } as unknown as TdApi)
  end = watchSide('t')
  await settle()
}
beforeEach(() => {
  localStorage.clear()
  resetSide()
})
afterEach(() => {
  end?.()
  setApi(null)
})

describe('what was said', () => {
  it('is read once at first, and heard of after that; nothing is asked by looking', async () => {
    await open({ turns: [sideTurn({ answer: 'Because.' })] })
    expect(now().chats['t']?.turns[0]?.answer).toBe('Because.')
    side.push({ turns: [] })
    expect(now().chats['t']?.turns).toEqual([])
    expect(side.ask).not.toHaveBeenCalled()
    end()
    expect(side.listeners()).toBe(0)
  })

  it('an answer that was read does not take away what came in the meantime', async () => {
    side = fakeSide()
    let give: (c: SideChat) => void = () => undefined
    side.read.mockReturnValue(new Promise((r) => (give = r)))
    setApi({ side } as unknown as TdApi)
    end = watchSide('t')
    side.push({ turns: [sideTurn({ answer: 'new' })] })
    give({ ticketId: 't', turns: [] })
    await settle()
    expect(now().chats['t']?.turns).toHaveLength(1)
  })

  it('takes words only for an answer that is being written, and never fewer than it has', async () => {
    await open({ turns: [sideTurn({ id: 'a', state: 'done', answer: 'whole' }), sideTurn({ id: 'b', state: 'waiting' })] })
    side.words('b', 'One two')
    expect(now().chats['t']?.turns[1]).toMatchObject({ answer: 'One two', state: 'answering' })
    side.words('b', 'One')
    side.words('a', 'whole and late')
    side.words('b', 'for another', 'other')
    expect(now().chats['t']?.turns.map((t) => t.answer)).toEqual(['whole', 'One two'])
  })

  it('that it could not be read is said, and can be tried again', async () => {
    side = fakeSide()
    side.read.mockRejectedValueOnce(new Error('disk'))
    setApi({ side } as unknown as TdApi)
    end = watchSide('t')
    await settle()
    expect(now().unread['t']).toBe('disk')
    end()
    end = watchSide('t')
    await settle()
    expect([now().unread['t'], now().chats['t']?.turns]).toEqual([undefined, []])
  })
})

describe('what was said, read twice at once', () => {
  it('the read that began later says how it is, whichever comes first', async () => {
    await open()
    const gives: Array<(c: SideChat) => void> = []
    side.read.mockImplementation(() => new Promise((r) => gives.push(r)))
    const [first, second] = [readSide('t'), readSide('t')]
    gives[1]!({ ticketId: 't', turns: [], cannot: 'no-folder' })
    expect((await second)?.cannot).toBe('no-folder')
    gives[0]!({ ticketId: 't', turns: [] })
    // Who waits for the older one hears what is known by now.
    expect((await first)?.cannot).toBe('no-folder')
    expect(now().chats['t']?.cannot).toBe('no-folder')
  })
})

/** Main takes the next question, or not, when the test says so. */
function later(): (r: SideResult) => void {
  let give: (r: SideResult) => void = () => undefined
  side.ask.mockReturnValueOnce(new Promise((r) => (give = r)))
  return (r) => give(r)
}
const type = (text: string, about?: string): void => setDraft('t', { text, about })
const texts = (): string[] => side.ask.mock.calls.map(([, q]) => (q as { text: string }).text)
const DEAR = { tokens: DEAR_TOKENS, isCold: true }

describe('a question', () => {
  it('goes with an id of its own and the part that it is about; the field is empty at once, and the question is known until main has it', async () => {
    await open()
    type('  Why not a queue? ', 'Put failed parts into a queue')
    const done = later()
    const asked = askTyped('t')
    expect(now().drafts['t']).toBeUndefined()
    expect(now().sending['t']).toMatchObject({ text: 'Why not a queue?', about: 'Put failed parts into a queue' })
    await settle()
    done({ ok: true })
    await asked
    expect([now().drafts['t'], now().sending['t']]).toEqual([undefined, undefined])
    const [ticketId, q] = side.ask.mock.calls[0] as [string, { id: string; text: string; about?: string }]
    expect([ticketId, q.text, q.about]).toEqual(['t', 'Why not a queue?', 'Put failed parts into a queue'])
    expect(q.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('that was sent does not go again with what is written on right after Enter', async () => {
    await open()
    type('Why a queue?')
    const done = later()
    const asked = askTyped('t')
    type('And how long?')
    await settle()
    done({ ok: true })
    await asked
    expect(now().drafts['t']?.text).toBe('And how long?')
    await askTyped('t')
    expect(texts()).toEqual(['Why a queue?', 'And how long?'])
  })

  it('that was refused is back in the field with the reason, before what was written on meanwhile', async () => {
    await open()
    side.ask.mockResolvedValueOnce({ ok: false, reason: 'Claude Code did not start.' })
    type('Why?', 'Impact')
    await askTyped('t')
    expect([now().drafts['t'], now().problems['t']]).toEqual([{ text: 'Why?', about: 'Impact' }, 'Claude Code did not start.'])
    const done = later()
    const asked = askTyped('t')
    expect(now().problems['t']).toBeUndefined()
    type('And how?')
    await settle()
    done({ ok: false, reason: 'No.' })
    await asked
    expect(now().drafts['t']).toEqual({ text: 'Why?\nAnd how?', about: 'Impact' })
  })

  it('goes one at a time, never empty, too long, or where nothing can be asked, and the field keeps it then', async () => {
    await open()
    await ask('t', '   ')
    await ask('t', 'x'.repeat(MAX_QUESTION_CHARS + 1))
    // Both before the chat was read again.
    const one = ask('t', 'One')
    type('Two')
    await Promise.all([one, askTyped('t'), ask('t', 'Three')])
    expect([texts(), now().drafts['t']?.text]).toEqual([['One'], 'Two'])
    side.push({ turns: [sideTurn({ state: 'waiting' })] })
    await askTyped('t')
    side.push({ turns: [], cannot: 'no-folder' })
    await askTyped('t')
    expect([texts(), now().drafts['t']?.text]).toEqual([['One'], 'Two'])
  })

  it('that comes upon a folder that is gone by now is not sent, stays, and the page knows why', async () => {
    await open()
    type('Why?')
    side.turnsOut({ cannot: 'no-folder' })
    await askTyped('t')
    expect(side.ask).not.toHaveBeenCalled()
    expect([now().chats['t']?.cannot, now().drafts['t']?.text]).toEqual(['no-folder', 'Why?'])
  })

  it('of a button leaves alone what stands in the field, also when it is refused', async () => {
    await open()
    type('Mine', 'Impact')
    side.ask.mockResolvedValueOnce({ ok: false, reason: 'No.' })
    await ask('t', 'Walk me through it')
    expect(now().drafts['t']).toEqual({ text: 'Mine', about: 'Impact' })
  })

  it('of a button takes the noted part away that no word was written about yet', async () => {
    await open()
    type('', 'Safe twice')
    await ask('t', 'Walk me through it')
    expect(now().drafts['t']).toBeUndefined()
  })
})

describe('a dear question', () => {
  it('no way of asking goes past the card, also after it was brought up to date', async () => {
    await open({ toRead: DEAR })
    type('Why?')
    await askTyped('t')
    expect(now().held['t']).toMatchObject({ text: 'Why?', tokens: DEAR_TOKENS })
    await ask('t', 'Walk me through it')
    askAbout('t', 'Side effects', 'What could go wrong here?')
    await settle()
    expect(side.ask).not.toHaveBeenCalled()
    side.push({ turns: [sideTurn()], toRead: undefined, knowsUntil: 1 })
    letHeldGo('t')
    setDraft('t', undefined)
    await ask('t', 'Next')
    expect(texts()).toEqual(['Next'])
    side.push({ toRead: DEAR, knowsUntil: undefined })
    await ask('t', 'After that')
    expect(texts()).toEqual(['Next'])
  })

  it('is one also when it was cheap as the page opened: what it costs is looked at right before', async () => {
    await open({ toRead: { tokens: 355_210, isCold: false } })
    side.turnsOut({ toRead: { tokens: 355_210, isCold: true } })
    await ask('t', 'Walk me through it')
    expect(side.ask).not.toHaveBeenCalled()
    expect(now().held['t']).toMatchObject({ text: 'Walk me through it', tokens: 355_210 })
  })

  it('may be one when the look fails, or nobody knows how much there is to read: then it asks and says no number', async () => {
    await open()
    side.read.mockRejectedValueOnce(new Error('disk'))
    await ask('t', 'Why?')
    expect(side.ask).not.toHaveBeenCalled()
    expect(now().held['t']).toMatchObject({ text: 'Why?', tokens: undefined })
    side.turnsOut({ toRead: undefined })
    await ask('t', 'How?')
    expect(side.ask).not.toHaveBeenCalled()
    expect(now().held['t']).toMatchObject({ text: 'How?', tokens: undefined })
  })

  it.each<[string, Partial<SideChat>]>([
    ['is still kept at Anthropic', { toRead: { tokens: DEAR_TOKENS * 3, isCold: false } }],
    ['is small', { toRead: { tokens: DEAR_TOKENS - 1, isCold: true } }],
    ['was read already by a side session that is there', { toRead: undefined, knowsUntil: 1 }]
  ])('is none when what it has to read %s', async (_name, chat) => {
    await open(chat)
    await ask('t', 'Why?')
    expect(side.ask).toHaveBeenCalledTimes(1)
  })

  it('goes once with the yes to its own card, and with no other', async () => {
    await open({ toRead: DEAR })
    await ask('t', 'First')
    const first = now().held['t']!.id
    await ask('t', 'Second')
    await sendHeld('t', first)
    expect(side.ask).not.toHaveBeenCalled()
    const second = now().held['t']!.id
    await Promise.all([sendHeld('t', second), sendHeld('t', second)])
    await sendHeld('t', second)
    expect([texts(), now().held['t']]).toEqual([['Second'], undefined])
    expect(side.ask.mock.calls[0]![1]).toMatchObject({ id: second })
  })

  it('that is refused after the yes is back in the field when he had typed it', async () => {
    await open({ toRead: DEAR })
    type('Why?')
    await askTyped('t')
    expect(now().drafts['t']).toBeUndefined()
    side.ask.mockResolvedValueOnce({ ok: false, reason: 'No.' })
    await sendHeld('t', now().held['t']!.id)
    expect([now().drafts['t']?.text, now().problems['t']]).toEqual(['Why?', 'No.'])
  })

  it('that is not wanted goes back where it came from: his words into the field, those of a button nowhere', async () => {
    await open({ toRead: DEAR })
    type('Why?', 'Impact')
    await askTyped('t')
    type('And how?')
    letHeldGo('t')
    expect([now().held['t'], now().drafts['t']]).toEqual([undefined, { text: 'Why?\nAnd how?', about: 'Impact' }])
    setDraft('t', undefined)
    askAbout('t', 'Side effects', 'What could go wrong here?')
    await settle()
    expect(now().held['t']).toMatchObject({ about: 'Side effects' })
    letHeldGo('t')
    expect([now().held['t'], now().drafts['t']]).toEqual([undefined, undefined])
  })

  it('that he typed is not lost when another one takes its card', async () => {
    await open({ toRead: DEAR })
    type('Why?')
    await askTyped('t')
    await ask('t', 'Walk me through it')
    expect([now().held['t']?.text, now().drafts['t']?.text]).toEqual(['Walk me through it', 'Why?'])
    await askTyped('t')
    type('And how?')
    await askTyped('t')
    expect([now().held['t']?.text, now().drafts['t']?.text]).toEqual(['And how?', 'Why?'])
  })
})

describe('"Ask about this"', () => {
  it('asks at once; beside words that he wrote, or while an answer comes, it says what they are about', async () => {
    await open()
    expect(askAbout('t', 'Side effects', 'What could go wrong here?')).toBe('asked')
    // Its question is still on its way.
    expect(askAbout('t', 'Impact', 'What could go wrong here?')).toBe('noted')
    await settle()
    type('Is it')
    expect(askAbout('t', 'Impact', 'What could go wrong here?')).toBe('noted')
    expect(now().drafts['t']).toEqual({ text: 'Is it', about: 'Impact' })
    setDraft('t', undefined)
    side.push({ turns: [sideTurn({ state: 'answering' })] })
    expect(askAbout('t', 'Impact', 'What could go wrong here?')).toBe('noted')
    expect(side.ask).toHaveBeenCalledTimes(1)
  })
})

describe('the rest', () => {
  it('stops, clears and hands over, and says why when that was refused', async () => {
    await open({ turns: [sideTurn({ id: 'a', forMain: 'Do it.' })] })
    await stop('t')
    expect(side.stop).toHaveBeenCalledWith('t')
    side.handOver.mockResolvedValueOnce({ ok: false, reason: 'Answer Claude first.' })
    await handOver('t', 'a')
    expect(now().handProblems['a']).toBe('Answer Claude first.')
    await handOver('t', 'a')
    expect(now().handProblems['a']).toBeUndefined()
    side.clear.mockRejectedValueOnce(new Error('no'))
    await clear('t')
    expect(now().problems['t']).toBe('no')
  })

  it('stays closed for the next window', () => {
    setClosed(true)
    expect(localStorage.getItem('td.whyChat')).toBe('closed')
    resetSide()
    expect(now().isClosed).toBe(true)
    setClosed(false)
    expect(localStorage.getItem('td.whyChat')).toBeNull()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full')
    })
    setClosed(true)
    expect(now().isClosed).toBe(true)
    vi.restoreAllMocks()
  })
})

describe('the chat in a window of its own, in the app', () => {
  const given = (): unknown[] => side.give.mock.calls

  it('what was being written goes along, and the part it is about; the field here is empty then', async () => {
    await open()
    type('Half a thou', 'The ideas behind it')
    setChatsOut(['t'])
    await settle()
    expect([given(), now().drafts['t']]).toEqual([[['t', { text: 'Half a thou', about: 'The ideas behind it' }]], undefined])
    setChatsOut(['t', 'other'])
    await settle()
    expect(given()).toHaveLength(1)
  })

  it('a dear question that is held here goes along as words: its card is answered in no other window', async () => {
    await open({ toRead: DEAR })
    type('Why?')
    await askTyped('t')
    type('And how?')
    expect(now().held['t']?.text).toBe('Why?')
    setChatsOut(['t'])
    await settle()
    expect([now().held['t'], given(), texts()]).toEqual([undefined, [['t', { text: 'Why?\nAnd how?' }]], []])
  })

  it('a question that is on its way here goes as it was pressed; refused, its words go along', async () => {
    await open()
    type('Why?')
    const done = later()
    const asked = askTyped('t')
    setChatsOut(['t'])
    await settle()
    expect(given()).toEqual([])
    done({ ok: false, reason: 'no' })
    await asked
    await settle()
    expect([texts(), given()]).toEqual([['Why?'], [['t', { text: 'Why?' }]]])
  })

  it('that comes back before it could go along leaves the words here', async () => {
    await open()
    type('Why?')
    const done = later()
    const asked = askTyped('t')
    setChatsOut(['t'])
    await settle()
    setChatsOut([])
    done({ ok: false, reason: 'no' })
    await asked
    await settle()
    expect([given(), now().drafts['t']?.text]).toEqual([[], 'Why?'])
  })

  it('back, what was typed there stands before what is typed here by then, once', async () => {
    await open()
    setChatsOut(['t'])
    side.waits({ text: 'Why?', about: 'The change' })
    setChatsOut([])
    type('And how?')
    await settle()
    expect(now().drafts['t']).toEqual({ text: 'Why?\nAnd how?', about: 'The change' })
    await takeWaiting('t')
    expect(now().drafts['t']?.text).toBe('Why?\nAnd how?')
  })

  it('only the part of a question comes back without an empty line', async () => {
    await open()
    type('Mine')
    side.waits({ text: '', about: 'The change' })
    await takeWaiting('t')
    expect(now().drafts['t']).toEqual({ text: 'Mine', about: 'The change' })
  })

  it('is heard of from main, also what was so before the page was there; the graphs are none of it', async () => {
    await open()
    let tell: (all: unknown) => void = () => undefined
    const popouts = { ownPages: async () => [{ ticketId: 't', page: 'side' }, { ticketId: 'g', page: 'graph' }], onOwnPages: (cb: typeof tell) => ((tell = cb), () => undefined) }
    const off = listenForChats({ popouts, side } as unknown as TdApi)
    await settle()
    expect(now().out).toEqual(['t'])
    tell([])
    expect(now().out).toEqual([])
    off()
  })

  it('"Ask about this" is handed to that window and asks nothing here', async () => {
    await open()
    setChatsOut(['t'])
    await askInItsWindow('t', 'The change', 'What does it mean?')
    expect([given(), texts(), now().drafts['t']]).toEqual([[['t', { text: '', about: 'The change', question: 'What does it mean?' }]], [], undefined])
  })

  it('leads to the words for the main session only while it is out', async () => {
    await open()
    leadToWords('t', 'a')
    expect(now().led).toBeUndefined()
    setChatsOut(['t'])
    leadToWords('t', 'a')
    expect(now().led).toEqual({ ticketId: 't', turnId: 'a', n: 1 })
    setChatsOut([])
    expect(now().led).toBeUndefined()
  })
})

describe('the chat in a window of its own, in that window', () => {
  let offKeep: () => void
  const kept = (): KeptUnsent | undefined => side.keep.mock.calls.at(-1)?.[0]
  async function own(initial: Partial<SideChat> = {}): Promise<void> {
    await open(initial)
    offKeep = keepInMain('t')
  }
  afterEach(() => offKeep())

  it('main has each letter, and a question on its way with its id, at no moment neither of them', async () => {
    await own()
    type('Wh')
    await settle()
    expect(kept()).toEqual({ taken: 0, draft: { text: 'Wh' }, questions: [] })
    type('Why?', 'The change')
    const done = later()
    const asked = askTyped('t')
    type('And')
    await settle()
    const [, q] = side.ask.mock.calls[0] as [string, { id: string }]
    expect(kept()).toEqual({ taken: 0, draft: { text: 'And' }, questions: [{ id: q.id, text: 'Why?', about: 'The change' }] })
    done({ ok: true })
    await asked
    await settle()
    expect(kept()).toEqual({ taken: 0, draft: { text: 'And' }, questions: [] })
    for (const [all] of side.keep.mock.calls.slice(2)) expect(JSON.stringify(all)).toMatch(/Why|And/)
  })

  it('main has a held one too, and none of a button', async () => {
    await own({ toRead: DEAR })
    type('Why?')
    await askTyped('t')
    await settle()
    expect(kept()?.questions.map((q) => q.text)).toEqual(['Why?'])
    letHeldGo('t')
    setDraft('t', undefined)
    await ask('t', 'Walk me through it')
    await settle()
    expect([now().held['t']?.text, kept()]).toEqual(['Walk me through it', { taken: 0, questions: [] }])
  })

  it('the last letters are told before the window closes', async () => {
    await own()
    type('Why')
    window.dispatchEvent(new Event('beforeunload'))
    expect(kept()?.draft?.text).toBe('Why')
  })

  it('what waits is taken once, and main hears up to where', async () => {
    await own()
    side.waits({ text: 'Half' })
    side.waits({ text: 'a thought' })
    await settle()
    expect([now().drafts['t']?.text, kept()?.taken]).toEqual(['Half\na thought', 2])
    await takeWaiting('t')
    expect(now().drafts['t']?.text).toBe('Half\na thought')
  })

  it('a question that was pressed in the app is asked once; while one is written it is only noted', async () => {
    await own()
    side.waits({ text: '', about: 'The change', question: 'What does it mean?' })
    await settle()
    await takeWaiting('t')
    expect(side.ask.mock.calls.map(([, q]) => q)).toMatchObject([{ text: 'What does it mean?', about: 'The change' }])
    type('Mine')
    side.waits({ text: '', about: 'The ideas', question: 'Why these?' })
    await settle()
    expect([texts().length, now().drafts['t'], now().arrived]).toEqual([1, { text: 'Mine', about: 'The ideas' }, 2])
  })

  it('a dear one that was pressed in the app is held here, for a yes in this window', async () => {
    await own({ toRead: DEAR })
    side.waits({ text: '', about: 'The change', question: 'What does it mean?' })
    await settle()
    expect([texts(), now().held['t']?.text]).toEqual([[], 'What does it mean?'])
  })

  it('one that comes before the chat was read waits for that, and is only noted when it cannot be read', async () => {
    side = fakeSide()
    side.read.mockRejectedValue(new Error('disk'))
    setApi({ side } as unknown as TdApi)
    side.waits({ text: '', about: 'The change', question: 'What does it mean?' })
    end = watchSide('t')
    offKeep = keepInMain('t')
    await settle()
    expect([texts(), now().drafts['t']]).toEqual([[], { text: '', about: 'The change' }])
  })
})

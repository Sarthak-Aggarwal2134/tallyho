// The preview's chat: prepared answers that come as real ones do, and each state that the page has to show.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SideChat, SideWords } from '@shared/sideChat'
import { createDemoSide, DEMO_SIDES } from '../../src/renderer/src/preview/demoSide'
import { createPreviewApi, previewOptionsFrom } from '../../src/renderer/src/preview/previewApi'

let chats: SideChat[]
let words: SideWords[]
let typed: string[]
const make = (scene?: string, hasTalk = true): ReturnType<typeof createDemoSide> =>
  createDemoSide({ scene, now: () => 1000, speed: 1, hasTalk: () => hasTalk, emit: (c) => chats.push(c), emitWords: (w) => words.push(w), type: (_id, text) => typed.push(text) })
const last = (): SideChat => chats.at(-1)!

beforeEach(() => {
  vi.useFakeTimers()
  chats = []
  words = []
  typed = []
})
afterEach(() => vi.useRealTimers())

describe('the chat of the preview', () => {
  it('answers word by word, one question at a time, and offers what could come next', async () => {
    const side = make()
    expect(await side.ask('t', { id: 'a', text: 'What could go wrong?', about: 'Impact' })).toEqual({ ok: true })
    expect(await side.ask('t', { id: 'b', text: 'And?' })).toMatchObject({ ok: false })
    expect(last().turns[0]).toMatchObject({ state: 'waiting', about: 'Impact' })
    await vi.runAllTimersAsync()
    expect(words.length).toBeGreaterThan(20)
    expect(words.every((w, i) => w.answer.startsWith(words[i - 1]?.answer ?? ''))).toBe(true)
    expect(last().turns[0]).toMatchObject({ state: 'done', answer: words.at(-1)!.answer })
    expect(last().turns[0]).not.toHaveProperty('doing')
    expect(last().turns[0]!.next?.length).toBeGreaterThan(0)
    expect(await side.handOver('t', 'a')).toEqual({ ok: true })
    expect([typed, last().turns[0]!.handedAt]).toEqual([[last().turns[0]!.forMain], 1000])
  })

  it('asks a question back, with answers to press', async () => {
    const side = make()
    await side.ask('t', { id: 'a', text: 'Check whether I understood it' })
    await vi.runAllTimersAsync()
    expect(last().turns[0]!.choices).toHaveLength(2)
    await side.ask('t', { id: 'b', text: last().turns[0]!.choices![1]! })
    await vi.runAllTimersAsync()
    expect(last().turns[1]!.answer).toMatch(/^It does arrive/)
  })

  it('can be stopped, breaks off, is cleared, and is brought up to date', async () => {
    const waits = make('waits')
    await waits.ask('t', { id: 'a', text: 'Walk me through it' })
    await vi.runAllTimersAsync()
    expect(last().turns[0]!.state).toBe('answering')
    await waits.stop('t')
    expect(last().turns[0]).toMatchObject({ state: 'stopped', answer: expect.stringMatching(/\w/) })
    await waits.clear('t')
    expect(last().turns).toEqual([])
    const fails = make('fails')
    await fails.ask('t', { id: 'a', text: 'Walk me through it' })
    await vi.runAllTimersAsync()
    expect(last().turns[0]).toMatchObject({ state: 'failed', why: expect.stringMatching(/lost/) })
    const behind = make('behind')
    expect(await behind.read('t')).toMatchObject({ isBehind: true, turns: [{}, {}] })
    await behind.renew('t')
    expect(last()).not.toHaveProperty('isBehind')
  })

  it('has every reason why nothing can be asked, and a dear first question that is none after it', async () => {
    for (const c of ['no-conversation', 'no-folder', 'no-claude', 'old-claude', 'unreadable']) expect((await make(c).read('t')).cannot).toBe(c)
    expect((await make(undefined, false).read('t')).cannot).toBe('no-conversation')
    const dear = make('dear')
    expect((await dear.read('t')).toRead?.isCold).toBe(true)
    await dear.ask('t', { id: 'a', text: 'Why?' })
    expect(last()).not.toHaveProperty('toRead')
    // As from main: known whenever the next question branches off, or the window has to ask first.
    expect((await make().read('t')).toRead?.isCold).toBe(false)
  })

  it('is on the preview page by its address, and tells the window', async () => {
    expect(DEMO_SIDES.map((s) => previewOptionsFrom(`?side=${s}`).side)).toEqual(DEMO_SIDES)
    expect(previewOptionsFrom('?side=nothing&why=nothing')).not.toHaveProperty('side')
    const api = createPreviewApi({ inboxDelayMs: 0, why: 'old' })
    expect(await api.summary.read('SHOP-214')).not.toHaveProperty('ways')
    expect((await createPreviewApi({ inboxDelayMs: 0 }).summary.read('SHOP-214'))?.ways?.length).toBeGreaterThan(2)
    const heard = vi.fn()
    api.side.onChanged(heard)
    await api.side.ask('SHOP-214', { id: 'a', text: 'Why?' })
    expect(heard).toHaveBeenCalled()
  })
})

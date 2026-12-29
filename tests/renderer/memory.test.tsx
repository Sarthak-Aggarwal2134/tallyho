import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { Checkpoint, MemoryReading, TicketMemory } from '@shared/memory'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { TicketLines } from '../../src/renderer/src/dashboard/TicketLines'
import { ColumnMemory, MemoryMeter } from '../../src/renderer/src/memory/MemoryMeter'
import { listenForMemory, resetMemory } from '../../src/renderer/src/memory/memoryStore'
import { DEMO_AT_WORK, DEMO_STORY } from '../../src/renderer/src/preview/demoData'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'
import { fakeMemory } from './memoryFake'

const NOW = new Date(2026, 11, 28, 15, 0).getTime()
const MIN = 60_000
const ticket: Ticket = { id: 'T1', source: 'manual', key: 'T1', title: 'Fix it', createdAt: 1, updatedAt: 1, done: false, sessionId: 's' }
const known = (over: Partial<Extract<MemoryReading, { is: 'known' }>> = {}): MemoryReading => ({ is: 'known', tokens: 340_000, of: 1_000_000, limit: 'unknown', at: NOW - 4 * MIN, ...over })
const kept: Checkpoint = {
  id: 'c2',
  at: NOW - 41 * MIN,
  endedAt: NOW - 40 * MIN,
  by: 'auto',
  commands: [
    { at: NOW - 42 * MIN, command: 'npm test', end: 'failed', error: 'Exit code 1' },
    { at: NOW - 43 * MIN, command: 'echo "<img src=x onerror=alert(1)>"', end: 'well', helper: 'Explore' },
    { at: NOW - 44 * MIN, command: 'sleep 9', end: 'unseen', isCut: true }
  ],
  left: 30,
  ways: [{ name: 'A queue', gist: 'Too much', con: 'Needs a new service' }],
  ideas: [{ name: 'Backoff', what: 'Each wait is longer.' }],
  summary: 'Go on with <b>the retry</b>.',
  summaryChars: 70_000
}
const { id, at, endedAt } = kept
const head = { id, at, endedAt: endedAt! }

let memory: ReturnType<typeof fakeMemory>
function use(over: Partial<TicketMemory> = {}): void {
  memory = fakeMemory(over, [kept])
  setApi({ memory } as unknown as TdApi)
}
const pass = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const settle = (): Promise<void> => pass(0)
const show = async (what: React.ReactElement): Promise<void> => {
  render(what)
  await settle()
}
const meter = (): HTMLElement => document.querySelector<HTMLElement>('.memory-meter')!

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  useUi.setState(useUi.getInitialState(), true)
  resetMemory()
  use()
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('the meter in the header', () => {
  it.each<[string, MemoryReading, string, string]>([
    ['plenty', known(), 'Memory 34%', 'Memory 34%'],
    ['high', known({ tokens: 820_000 }), 'Memory 82%', 'Memory 82%, filling up'],
    ['full', known({ tokens: 934_000 }), 'Memory 93%', 'Memory 93%, nearly full'],
    ['plenty', known({ tokens: 136_000, of: 400_000, limit: 'usual' }), 'Memory about 34%', 'Memory about 34%'],
    ['high', known({ tokens: 280_000, of: 400_000, limit: 'usual' }), 'Memory about 70%', 'Memory about 70%, filling up'],
    ['full', known({ of: 400_000, limit: 'usual' }), 'Memory about 85%', 'Memory about 85%, nearly full'],
    ['unknown', { is: 'unknown' }, 'Memory: not known yet', 'Memory: not known yet'],
    ['unknown', { is: 'shortened' }, 'Memory: just shortened', 'Memory: just shortened']
  ])('is %s for %j', async (level, reading, text, spoken) => {
    use({ reading })
    await show(<MemoryMeter ticket={ticket} />)
    expect(meter().textContent).toBe(text)
    expect(meter().getAttribute('aria-label')).toBe(spoken)
    expect(meter().querySelector('.memory-bar')?.className).toBe(`memory-bar is-${level}`)
  })

  it('says that nothing is known before main has answered, and has no bar that reads as an empty one', () => {
    render(<MemoryMeter ticket={ticket} />)
    expect(meter().textContent).toBe('Memory: not known yet')
    expect(meter().querySelector('.memory-bar > span')).toBeNull()
  })

  it('is there once the ticket was started, as the model beside it', async () => {
    const fresh = { ...ticket }
    delete fresh.sessionId
    await show(<MemoryMeter ticket={fresh} />)
    expect(meter()).toBeNull()
    expect(memory.calls).toEqual([])
  })

  it('follows what main tells', async () => {
    listenForMemory({ memory })
    await show(<MemoryMeter ticket={ticket} />)
    act(() => memory.tell({ ticketId: 'T2', reading: known({ tokens: 990_000 }), checkpoints: [] }))
    expect(meter().textContent).toBe('Memory: not known yet')
    act(() => memory.tell({ ticketId: 'T1', reading: known(), checkpoints: [] }))
    expect(meter().textContent).toBe('Memory 34%')
  })

  it('has main look once when it comes on screen, when the window comes back and when the card is opened, and every 30 seconds while Claude works', async () => {
    const looks = (): number => memory.calls.filter((c) => c === 'look T1').length
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    useUi.setState({ tickets: { T1: ticket }, status: { T1: 'your-turn' }, running: ['T1'] })
    await show(<MemoryMeter ticket={ticket} />)
    await pass(5 * MIN)
    expect(looks()).toBe(1)
    fireEvent.click(meter())
    expect(looks()).toBe(2)
    fireEvent.click(meter())
    expect(looks()).toBe(2)
    act(() => useUi.setState({ status: { T1: 'working' } }))
    expect(looks()).toBe(3)
    await pass(MIN)
    expect(looks()).toBe(5)
    seen.mockReturnValue('hidden')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await pass(5 * MIN)
    expect(looks()).toBe(5)
    seen.mockReturnValue('visible')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(looks()).toBe(6)
    cleanup()
    await pass(5 * MIN)
    expect(looks()).toBe(6)
  })
})

describe('its card', () => {
  const open = async (over: Partial<TicketMemory>): Promise<HTMLElement> => {
    use(over)
    await show(<MemoryMeter ticket={ticket} />)
    fireEvent.click(meter())
    return screen.getByRole('dialog', { name: "Claude's memory" })
  }

  it('says in plain words how much it is, what comes, that nobody knows when, and how old the number is', async () => {
    const card = await open({ reading: known() })
    expect([...card.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'Claude holds about 340,000 of 1,000,000 tokens of this conversation.',
      'When it is nearly full, Claude Code shortens it to a summary and may forget details.',
      'Claude Code may shorten it earlier. Type /autocompact in its terminal to see when.',
      "As of Claude's last answer, 4 min ago."
    ])
  })

  it('says of the usual place that it is usual, and how it can be set', async () => {
    const card = await open({ reading: known({ of: 400_000, limit: 'usual' }) })
    expect([...card.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'Claude holds about 340,000 tokens of this conversation.',
      'When it is nearly full, Claude Code shortens it to a summary and may forget details.',
      'Claude Code usually shortens such a conversation near 400,000 tokens. You can set that with /autocompact in its terminal.',
      "As of Claude's last answer, 4 min ago."
    ])
  })

  it.each<[string, MemoryReading, string]>([
    ["the user's own size", known({ of: 500_000, limit: 'own' }), 'By your settings of Claude Code it does so near 500,000.'],
    ['a conversation that went over it', known({ tokens: 520_000, of: 500_000, limit: 'own' }), 'Claude holds about 520,000 tokens of this conversation, more than the 500,000 of your settings.'],
    ['no shortening at all', known({ limit: 'off' }), 'Your settings of Claude Code turn the shortening off, so Claude cannot go on once this is full.'],
    ['a number of unknown age', { is: 'known', tokens: 5, of: 10, limit: 'unknown' }, 'Nobody knows how old this number is.'],
    ['nothing', { is: 'unknown' }, 'Nobody has said yet how much of this conversation Claude holds.'],
    ['a shortening', { is: 'shortened' }, 'How much Claude holds now is known after its next answer.']
  ])('has words for %s', async (_what, reading, text) => {
    expect((await open({ reading })).textContent).toContain(text)
  })

  it('does not say that it will be shortened when that is turned off, nor that it may come earlier when the user has said when', async () => {
    expect((await open({ reading: known({ limit: 'off' }) })).textContent).not.toMatch(/shortens it|earlier/)
    cleanup()
    resetMemory()
    expect((await open({ reading: known({ limit: 'own' }) })).textContent).not.toContain('earlier')
  })

  it('keeps the way to what was kept, by the keyboard too: Tab stays in it until its last button', async () => {
    const card = await open({ reading: known(), checkpoints: [{ id: 'c3', at: NOW - 5 * MIN }, { ...head, isRead: true }] })
    const [unended, done] = within(card).getAllByRole('button')
    expect([unended!.textContent, done!.textContent]).toEqual(['14:55, its end was not heard', '14:20'])
    fireEvent.keyDown(card, { key: 'Tab' })
    act(() => unended!.focus())
    fireEvent.keyDown(unended!, { key: 'Tab' })
    expect(screen.queryByRole('dialog')).not.toBeNull()
    act(() => done!.focus())
    fireEvent.keyDown(done!, { key: 'Tab' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(meter())
  })

  it('opens one of them, and the keyboard comes back to the meter', async () => {
    const card = await open({ reading: known(), checkpoints: [{ ...head, isRead: true }] })
    fireEvent.click(within(card).getByRole('button', { name: 'What Claude knew at 14:20' }))
    await settle()
    expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('What Claude knew at 14:20')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(meter())
  })
})

describe('the line after a shortening', () => {
  const LINE = "Claude's memory was shortened at 14:20."
  const page = (
    <>
      <MemoryMeter ticket={ticket} />
      <TicketLines ticket={ticket} />
    </>
  )

  it('is not there without one, nor for one whose end was never heard', async () => {
    use({ checkpoints: [{ id: 'c3', at: NOW }] })
    await show(page)
    expect(document.querySelector('.memory-line')).toBeNull()
  })

  it('leads to what Claude knew, and goes when that was read', async () => {
    use({ checkpoints: [head] })
    await show(page)
    expect(screen.getByRole('status').textContent).toBe(LINE)
    fireEvent.click(screen.getByRole('button', { name: 'See what it knew' }))
    await settle()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(memory.calls).toContain('seen T1 c2')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(document.querySelector('.memory-line')).toBeNull()
    await settle()
    expect(document.activeElement).toBe(meter())
  })

  it('goes when it is closed, and the keyboard is not lost', async () => {
    use({ checkpoints: [head] })
    await show(page)
    fireEvent.click(screen.getByRole('button', { name: 'Put this line away' }))
    expect(document.querySelector('.memory-line')).toBeNull()
    expect(memory.calls).toContain('seen T1 c2')
    await settle()
    expect(document.activeElement).toBe(meter())
  })

  it('stays when what was kept cannot be read, and the dialog says so', async () => {
    use({ checkpoints: [head] })
    memory.checkpoint = async () => Promise.reject(new Error('The disk is away'))
    setApi({ memory } as unknown as TdApi)
    await show(page)
    fireEvent.click(screen.getByRole('button', { name: 'See what it knew' }))
    await settle()
    expect(screen.getByRole('alert').textContent).toBe('The disk is away')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('status').textContent).toBe(LINE)
  })
})

describe('the dialog', () => {
  const read = async (more: Partial<Checkpoint> = {}): Promise<HTMLElement> => {
    use({ checkpoints: [head] })
    memory.checkpoint = async () => ({ ...kept, ...more })
    setApi({ memory } as unknown as TdApi)
    await show(<TicketLines ticket={ticket} />)
    fireEvent.click(screen.getByRole('button', { name: 'See what it knew' }))
    await settle()
    return screen.getByRole('dialog')
  }

  it('has the commands with how each ended, the latest first, and says what is not kept', async () => {
    const dialog = await read()
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '✕npm test14:18 · Failed: Exit code 1',
      '✓echo "<img src=x onerror=alert(1)>"14:17 · Went well · by the helper Explore',
      '?sleep 9…14:16 · No end was seen'
    ])
    expect(dialog.textContent).toContain('30 earlier commands are not kept.')
    expect(dialog.textContent).toContain('Claude Code did it by itself.')
  })

  it('has the ways, the ideas and, folded, what Claude goes on with; text of others is text', async () => {
    const dialog = await read()
    expect(dialog.textContent).toMatch(/Ways that were not taken.*A queue.*Needs a new service.*Ideas.*Backoff/)
    expect(dialog.textContent).not.toContain('the retry')
    fireEvent.click(within(dialog).getByRole('button', { name: 'What Claude kept' }))
    expect(dialog.textContent).toContain('Go on with <b>the retry</b>.')
    expect(dialog.textContent).toContain('of 70,000 characters are kept.')
    expect(dialog.querySelector('img, b')).toBeNull()
  })

  it('says that ways and ideas of another conversation are left out', async () => {
    expect((await read({ ways: [], ideas: [], leftOut: true })).textContent).toContain('The ways or the ideas that Why / Impact shows were not written in this conversation, so they are left out here.')
    cleanup()
    resetMemory()
    expect((await read()).textContent).not.toContain('left out here')
  })

  it('says so when no way was marked, when nothing ran, and when Claude Code told no end or no summary', async () => {
    const open = { ...kept }
    for (const gone of ['summary', 'summaryChars', 'endedAt'] as const) delete open[gone]
    const dialog = await read({ noneTaken: true, commands: [], left: 0 })
    expect(dialog.textContent).toContain('Ways, none of them marked as taken')
    expect(dialog.textContent).toContain('None ran in this conversation, as far as the app saw.')
    cleanup()
    resetMemory()
    use({ reading: known(), checkpoints: [{ id: 'c2', at }] })
    memory.checkpoint = async () => open
    setApi({ memory } as unknown as TdApi)
    await show(<MemoryMeter ticket={ticket} />)
    fireEvent.click(meter())
    fireEvent.click(screen.getByRole('button', { name: 'What Claude knew at 14:19' }))
    await settle()
    expect(screen.getByRole('dialog').textContent).toContain('Claude Code never said that this shortening was done.')
  })
})

describe('in the header of a column', () => {
  it('there is the bar alone, with words for a screen reader and a tip, and a sign beside amber and red', async () => {
    for (const [over, text, words] of [[{}, '', 'Memory 34%'], [{ tokens: 820_000 }, '!', 'Memory 82%, filling up'], [{ tokens: 934_000 }, '!!', 'Memory 93%, nearly full'], [{ of: 400_000, limit: 'usual' }, '!!', 'Memory about 85%, nearly full']] as const) {
      use({ reading: known(over) })
      await show(<ColumnMemory ticketId="T1" />)
      const bar = screen.getByRole('img', { name: words })
      expect([bar.textContent, bar.title]).toEqual([text, words])
      cleanup()
      resetMemory()
    }
  })
})

describe('the preview', () => {
  it('has a session at 34%, one at 82%, and one that was shortened', async () => {
    const api = createPreviewApi({ inboxDelayMs: 0 })
    expect((await api.memory.read(DEMO_STORY)).reading).toMatchObject({ tokens: 136_000, of: 400_000, limit: 'usual' })
    expect((await api.memory.read(DEMO_AT_WORK)).reading).toMatchObject({ tokens: 328_000, of: 400_000, limit: 'usual' })
    const short = await api.memory.read('SHOP-198')
    expect(short.reading).toEqual({ is: 'shortened' })
    expect((await api.memory.checkpoint('SHOP-198', short.checkpoints[0]!.id))?.commands.length).toBeGreaterThan(3)
  })
})

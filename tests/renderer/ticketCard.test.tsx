// The card beside the list: the whole message or description of the row that the pointer rests on, or that → was pressed on.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { tourStore } from '../../src/renderer/src/onboarding/useTour'
import { PHONE_QUERY } from '../../src/renderer/src/shell/usePhone'
import { useUi } from '../../src/renderer/src/store'
import { Dialog } from '../../src/renderer/src/tickets/Dialog'
import { GRACE_MS, REST_MS } from '../../src/renderer/src/tickets/TicketCard'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { asks, mine, MINUTE, SENT, slackLink, slackTicket, withThreads } from '../shared/slackTickets'

const LONG = `Can you look?\n\nIt says:\n\`\`\`\nPOST /refunds 422\n\`\`\`\nSee https://example.com/log. ${'word '.repeat(120)}end`
const base: Ticket = { id: 'own', source: 'manual', key: 'TD-1', title: 'Renew the certificate', createdAt: SENT, updatedAt: SENT, done: false }
const slack = slackTicket([asks('Jane Doe', 'first thing'), asks('Ann Poe', LONG, SENT + MINUTE)], {}, { id: 'slack' })
const jira: Ticket = { ...base, id: 'jira', source: 'jira', key: 'SHOP-1', title: `Let customers ${'really '.repeat(20)}download`, sourceStatus: 'In Review', description: '## Why\nThey ask for it.' }

let openLink: ReturnType<typeof vi.fn>
const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-row-id="${id}"] .ticket-main`)!
const card = (): HTMLElement | null => document.querySelector<HTMLElement>('.ticket-card')
const list = (): HTMLElement => document.querySelector<HTMLElement>('.ticket-groups')!
const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
const move = (el: Element, over: PointerEventInit = {}): void => act(() => void fireEvent.pointerMove(el, { pointerType: 'mouse', buttons: 0, ...over }))
const rest = (id: string): void => {
  move(row(id))
  pass(REST_MS)
}
const key = (name: string, over: KeyboardEventInit = {}): boolean => {
  let isLeft = true
  act(() => void (isLeft = fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...over })))
  return isLeft
}
/** A place on the page that is neither the list nor the card, and can have the keyboard. */
let page: HTMLButtonElement

function show(tickets: Ticket[] = [slack, jira, base]): void {
  useUi.getState().setTickets(tickets)
  render(<TicketList onNew={() => undefined} />)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(SENT + 40 * MINUTE)
  openLink = vi.fn(async () => undefined)
  setApi({ system: { openLink } } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
  page = document.body.appendChild(document.createElement('button'))
})
afterEach(() => {
  cleanup()
  page.remove()
  setApi(null)
  tourStore.setState({ open: false })
  vi.useRealTimers()
  Reflect.deleteProperty(window, 'matchMedia')
})

describe('what the card says', () => {
  it('says once that the app saved only the beginning, however many messages were cut', () => {
    const long = `${'word '.repeat(399)}end\u2026`
    show([slackTicket([asks('Jane Doe', long), asks('Ann Poe', long, SENT + MINUTE)], {}, { id: 'slack' })])
    rest('slack')
    const notes = card()!.querySelectorAll<HTMLElement>('.slack-cut')
    expect(notes).toHaveLength(1)
    fireEvent.click(within(notes[0]!).getByRole('button', { name: 'Open in Slack' }))
    expect(openLink).toHaveBeenCalledWith(slackLink(SENT))
  })

  it('of Slack: who, where and when, and the whole of each message that waits, with its line breaks', () => {
    show()
    rest('slack')
    const texts = [...card()!.querySelectorAll('.slack-text')].map((el) => el.textContent)
    expect(texts).toEqual(['first thing', LONG.replace('```\nPOST /refunds 422\n```\n', 'POST /refunds 422')])
    expect([...card()!.querySelectorAll('.slack-head')].map((el) => el.textContent)).toEqual([
      expect.stringMatching(/^Jane Doe in #payments 40 minutes ago · \d+ Nov/),
      expect.stringMatching(/^Ann Poe in #payments 39 minutes ago · \d+ Nov/)
    ])
    expect(card()!.textContent).toContain('SLACK-1')
    expect(card()!.textContent).toContain('Not started')
    expect(within(card()!).getByRole('link').getAttribute('href')).toBe('https://example.com/log')
    expect(card()!.querySelector('code')?.textContent).toBe('POST /refunds 422')
  })

  it('without one that waits, the message that the ticket is about', () => {
    show([slackTicket([asks('Jane Doe', 'can you look?'), mine('on it', SENT + MINUTE)], {}, { id: 'slack' })])
    act(() => useUi.getState().setMentionsOpen(true))
    rest('slack')
    expect([...card()!.querySelectorAll('.slack-text')].map((el) => el.textContent)).toEqual(['can you look?'])
  })

  it('of Jira: the key, the whole title, the status and the description, and that others wrote it', () => {
    show()
    rest('jira')
    expect(card()!.querySelector('.card-title')?.textContent).toBe(jira.title)
    for (const words of ['SHOP-1', 'In Review', 'Not started', 'Why\nThey ask for it.', 'Jira description (written by others)']) expect(card()!.textContent).toContain(words)
  })

  it('of my own ticket the title, and nothing in the place of a description that is not there', () => {
    show()
    rest('own')
    expect(card()!.textContent).toBe('TD-1 · Not startedRenew the certificate')
  })

  it('of a ticket with a thread that waits, that message too', () => {
    show([withThreads(jira, [asks('Bob Loe', 'any news?')])])
    rest('jira')
    expect(card()!.textContent).toContain('Bob Loe in #on-call')
    expect([...card()!.querySelectorAll('.slack-text')].map((el) => el.textContent)).toEqual(['any news?', 'Why\nThey ask for it.'])
  })

  it('all of it is text, whatever it looks like', () => {
    show([slackTicket([asks('<b>Jane</b>', '<img src=x onerror=alert(1)>')], {}, { id: 'slack' })])
    rest('slack')
    expect(card()!.querySelector('img, b')).toBeNull()
    expect(card()!.textContent).toContain('<b>Jane</b> in #payments')
    expect(card()!.textContent).toContain('<img src=x onerror=alert(1)>')
  })

  it('goes on with what the ticket says while it is open, and goes with the ticket', () => {
    show()
    rest('slack')
    act(() => useUi.getState().upsertTicket({ ...slack, slack: { ...slack.slack!, messages: [asks('Jane Doe', 'only this')] }, updatedAt: SENT + 1 }))
    expect(card()!.querySelector('.slack-text')?.textContent).toBe('only this')
    act(() => useUi.setState({ tickets: { own: base } }))
    expect(card()).toBeNull()
  })

  it('in its place the row has no tooltip with the same words', () => {
    show()
    expect(row('slack').querySelector('.ticket-title')?.hasAttribute('title')).toBe(false)
  })
})

describe('when it comes and goes', () => {
  it('after half a second on one row, and not on the way over several', () => {
    show()
    move(row('slack'))
    pass(REST_MS - 1)
    expect(card()).toBeNull()
    move(row('jira'))
    pass(REST_MS - 1)
    expect(card()).toBeNull()
    pass(1)
    expect(card()!.textContent).toContain('SHOP-1')
  })

  it('not when the pointer has left the list by then, nor with a button held, nor for a finger', () => {
    show()
    move(row('slack'))
    act(() => void fireEvent.pointerLeave(list()))
    pass(REST_MS)
    move(row('slack'), { buttons: 1 })
    pass(REST_MS)
    move(row('slack'), { pointerType: 'touch' })
    pass(REST_MS)
    expect(card()).toBeNull()
  })

  it('stays while the pointer goes over into it, and goes a moment after that has left both', () => {
    show()
    rest('slack')
    move(page)
    pass(GRACE_MS - 1)
    move(card()!)
    pass(5000)
    expect(card()).toBeTruthy()
    move(page)
    pass(GRACE_MS - 1)
    move(row('slack'))
    pass(5000)
    expect(card()).toBeTruthy()
    move(page)
    pass(GRACE_MS)
    expect(card()).toBeNull()
  })

  it('goes when the pointer leaves the window, and gives way to another row', () => {
    show()
    rest('slack')
    act(() => void fireEvent.pointerLeave(document.documentElement))
    pass(GRACE_MS)
    expect(card()).toBeNull()
    rest('jira')
    rest('own')
    expect(document.querySelectorAll('.ticket-card')).toHaveLength(1)
    expect(card()!.textContent).toContain('TD-1')
  })

  it('stays while a button is held, and while words in it are selected, until a press elsewhere', () => {
    show()
    rest('slack')
    move(page, { buttons: 1 })
    pass(5000)
    expect(card()).toBeTruthy()
    act(() => document.getSelection()!.selectAllChildren(card()!.querySelector('.slack-text')!))
    move(page)
    pass(5000)
    expect(card()).toBeTruthy()
    act(() => void fireEvent.pointerDown(page))
    expect(card()).toBeNull()
  })

  it('goes on a click on the row, and does not come back until the pointer was elsewhere', () => {
    show()
    rest('slack')
    act(() => void fireEvent.pointerDown(row('slack')))
    fireEvent.click(row('slack'))
    expect(card()).toBeNull()
    expect(useUi.getState().selectedId).toBe('slack')
    move(row('slack'))
    pass(5000)
    expect(card()).toBeNull()
    move(row('jira'))
    rest('slack')
    expect(card()).toBeTruthy()
  })

  it('a press on a row before it came keeps it away as well', () => {
    show()
    move(row('slack'))
    pass(100)
    act(() => void fireEvent.pointerDown(row('slack')))
    pass(5000)
    expect(card()).toBeNull()
  })

  it('goes when the list scrolls, and a row that scrolls under a pointer that rests brings none', () => {
    show()
    rest('slack')
    act(() => void fireEvent.scroll(list()))
    expect(card()).toBeNull()
    pass(5000)
    expect(card()).toBeNull()
    // Moved again, also on the same row.
    rest('slack')
    expect(card()).toBeTruthy()
  })

  it.each(['a dialog', 'the tour'])('goes when %s opens, and does not come over it', (what) => {
    show()
    rest('slack')
    if (what === 'the tour') act(() => tourStore.setState({ open: true }))
    const over = what === 'the tour' ? null : render(<Dialog title="Start" onClose={() => undefined}>x</Dialog>)
    expect(card()).toBeNull()
    if (!over) return
    rest('jira')
    expect(card()).toBeNull()
  })

  it('is not there in a narrow window, where the row has its tooltip', () => {
    window.matchMedia = ((query: string) => ({ matches: query === PHONE_QUERY, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
    show()
    rest('slack')
    expect(card()).toBeNull()
    expect(row('slack').querySelector('.ticket-title')?.getAttribute('title')).toContain('Can you look?')
  })
})

describe('the keyboard and the card', () => {
  it('a card that the pointer brings leaves it where it is, also when it goes', () => {
    show()
    page.focus()
    rest('slack')
    expect(document.activeElement).toBe(page)
    move(page)
    pass(GRACE_MS)
    expect(document.activeElement).toBe(page)
  })

  it.each(['ArrowLeft', 'Escape'])('→ on a row opens it and goes into it, and %s goes back to the row', (back) => {
    show()
    row('slack').focus()
    expect(key('ArrowRight')).toBe(false)
    expect(document.activeElement).toBe(card())
    expect(card()!.getAttribute('role')).toBe('dialog')
    expect(card()!.getAttribute('aria-label')).toBe('SLACK-1')
    expect(card()!.hasAttribute('aria-modal')).toBe(false)
    // The pointer has no say in it.
    move(page)
    pass(5000)
    expect(card()).toBeTruthy()
    // From a link in it too.
    act(() => within(card()!).getByRole('link').focus())
    expect(card()).toBeTruthy()
    expect(key(back)).toBe(false)
    expect(card()).toBeNull()
    expect(document.activeElement).toBe(row('slack'))
    expect(useUi.getState().selectedId).toBeNull()
  })

  it('a row that the pointer rests on meanwhile does not take the place of the one that is read', () => {
    show()
    row('slack').focus()
    key('ArrowRight')
    rest('jira')
    expect(card()!.getAttribute('aria-label')).toBe('SLACK-1')
    expect(document.activeElement).toBe(card())
  })

  it('a dialog that opens over it gives the keyboard back to the row', () => {
    show()
    row('slack').focus()
    key('ArrowRight')
    const { unmount } = render(<Dialog title="Start" onClose={() => undefined}><button type="button">x</button></Dialog>)
    expect(card()).toBeNull()
    unmount()
    expect(document.activeElement).toBe(row('slack'))
  })

  it('→ goes into a card that the pointer has brought', () => {
    show()
    rest('slack')
    row('slack').focus()
    key('ArrowRight')
    expect(document.activeElement).toBe(card())
  })

  it('says to a screen reader that there is such a key; ↓ and ↑ go through the rows as before', () => {
    show()
    expect(row('slack').getAttribute('aria-keyshortcuts')).toBe('ArrowRight Alt+Enter')
    row('slack').focus()
    key('ArrowDown')
    expect(document.activeElement).toBe(row('jira'))
    expect(card()).toBeNull()
  })

  it('→ with another key, or beside the rows, is nothing for it', () => {
    show()
    row('slack').focus()
    expect(key('ArrowRight', { metaKey: true })).toBe(true)
    act(() => screen.getByRole('button', { name: 'New ticket' }).focus())
    expect(key('ArrowRight')).toBe(true)
    expect(card()).toBeNull()
  })

  it('goes when the keyboard goes on to something else', () => {
    show()
    row('slack').focus()
    key('ArrowRight')
    act(() => page.focus())
    expect(card()).toBeNull()
    expect(document.activeElement).toBe(page)
  })

  it('Esc takes one away that the pointer has brought: in the terminal and in a text field the key goes on to them', () => {
    show()
    for (const [name, isLeft] of [['nothing', false], ['row', false], ['terminal', true], ['field', true]] as const) {
      const place = document.body.appendChild(document.createElement('div'))
      place.className = name === 'terminal' ? 'xterm' : ''
      const input = place.appendChild(document.createElement('textarea'))
      act(() => (name === 'nothing' ? (document.activeElement as HTMLElement)?.blur() : name === 'row' ? row('jira').focus() : input.focus()))
      rest('slack')
      expect(card(), name).toBeTruthy()
      const heard = vi.fn()
      document.addEventListener('keydown', heard)
      expect(key('Escape'), name).toBe(isLeft)
      expect(heard, name).toHaveBeenCalledTimes(isLeft ? 1 : 0)
      document.removeEventListener('keydown', heard)
      expect(card(), name).toBeNull()
      move(page)
      act(() => void fireEvent.pointerLeave(list()))
      place.remove()
    }
  })

  it('a link opens through main, and says why when it does not', async () => {
    openLink.mockRejectedValueOnce(new Error('No browser'))
    show()
    rest('slack')
    await act(async () => void fireEvent.click(within(card()!).getByRole('link')))
    expect(openLink).toHaveBeenCalledWith('https://example.com/log')
    expect(within(card()!).getByRole('alert').textContent).toBe('No browser')
  })
})

describe('what it costs while it is not shown', () => {
  it('one listener of the pointer for all rows, and none on the page', () => {
    const add = vi.spyOn(EventTarget.prototype, 'addEventListener')
    show(Array.from({ length: 200 }, (_, n) => ({ ...base, id: `t${n}`, key: `TD-${n}` })))
    const of = (type: string): unknown[] => add.mock.contexts.filter((_, i) => add.mock.calls[i]![0] === type)
    expect(of('pointermove').filter((x) => x instanceof Element && x.closest('.tickets') !== null)).toEqual([list()])
    expect(of('pointermove')).not.toContain(document)
    expect(add.mock.contexts.filter((x) => x instanceof Element && x.closest('.ticket-row') !== null)).toEqual([])
    add.mockRestore()
  })
})

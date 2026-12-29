import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { Dashboard } from '../../src/renderer/src/dashboard/Dashboard'
import { GLOW_MS } from '../../src/renderer/src/notices/noticeStore'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { TitleBar } from '../../src/renderer/src/shell/TitleBar'
import { useUi } from '../../src/renderer/src/store'
import { asks, mine, MINUTE, SENT, slackTicket, tsAt, withThreads } from '../shared/slackTickets'
import { mouse, press } from './input'

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id.toUpperCase(), title: `Title ${id}`, createdAt: 1, updatedAt: 1, done: false, ...over })

const field = (): HTMLInputElement => screen.getByRole('combobox', { name: 'Search tickets' })
const type = (text: string): void => {
  act(() => field().focus())
  fireEvent.change(field(), { target: { value: text } })
}
/** The tickets in the list, by their keys. */
const keys = (): Array<string | null | undefined> => screen.queryAllByRole('option').flatMap((o) => (o.querySelector('.search-key') ? [o.querySelector('.search-key')?.textContent] : []))
const filters = (): string[] => within(screen.getByRole('group', { name: 'Filter' })).getAllByRole('button').map((b) => `${b.textContent}${b.getAttribute('aria-pressed') === 'true' ? ' on' : ''}`)
const why = (key: string): string | undefined => screen.getByText(key, { selector: '.search-key' }).closest('[role=option]')?.querySelector('.search-why')?.textContent ?? undefined

const jira = ticket('j', { source: 'jira', key: 'PAY-7', title: 'Checkout total is wrong' })
const slack = slackTicket([asks('Jane Doe', 'Morning all. The export is late again.'), mine('I will look', SENT + MINUTE)], {}, { id: 's', key: 'SLACK-1' })
const attached = withThreads({ ...jira, id: 'b', key: 'PAY-8', title: 'Nightly job' }, [asks('Jane Doe', 'hello'), asks('Bob Loe', 'We saw it. The export was late.', SENT + MINUTE), asks('Ann Poe', 'thanks', SENT + 2 * MINUTE)])

beforeEach(() => {
  useUi.setState({ ...useUi.getInitialState(), settings: defaultSettings }, true)
  setApi(createPreviewApi({ empty: true, inboxDelayMs: 0 }))
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the search in the title bar', () => {
  const show = (list: Ticket[] = [jira, slack, attached, ticket('m', { title: 'Late lunch', done: true })]): void => {
    useUi.getState().setTickets(list)
    render(<TitleBar phone={false} onNew={() => undefined} />)
  }

  // Each mark alone, and what somebody types or pastes with it.
  it.each([...'\\^$.*+?()[]{}|/', 'C:\\path', '\\d', '(a', '[z-a]', 'a\\'])('%s is only text: marked where a ticket holds it, and a ticket without it is not found', (typed) => {
    show([ticket('m', { title: `see ${typed} here` }), ticket('n', { title: 'see 1 there' }), withThreads(jira, [asks('Jane Doe', `hello ${typed} there`)])])
    type(typed)
    expect(keys().sort()).toEqual(['M', 'PAY-7'])
    const marks = [...document.querySelectorAll('[role=option] mark')].map((m) => m.textContent)
    expect(marks.length).toBeGreaterThanOrEqual(2)
    expect(new Set(marks)).toEqual(new Set([typed]))
  })

  it('Tab goes through the filters while the list is open, with the number of hits of each, and Shift+Tab back', () => {
    show()
    type('late')
    expect(filters()).toEqual(['All 3 on', 'Slack 2', 'Jira 1', 'Manual 1'])
    press('Tab')
    expect(document.activeElement).toBe(field())
    expect(field().value).toBe('slack: late')
    expect(filters()).toEqual(['All 3', 'Slack 2 on', 'Jira 1', 'Manual 1'])
    expect(keys().sort()).toEqual(['PAY-8', 'SLACK-1'])
    press('Tab')
    expect(keys()).toEqual(['PAY-8'])
    press('Tab')
    press('Tab')
    expect(field().value).toBe('late')
    press('Tab', { shiftKey: true })
    expect(keys()).toEqual(['M'])
  })

  it('a click on one does the same and keeps the keyboard in the field; so does the word typed at the beginning', () => {
    show()
    type('late')
    mouse(screen.getByRole('button', { name: 'Jira, 1 ticket' }))
    expect(document.activeElement).toBe(field())
    expect(keys()).toEqual(['PAY-8'])
    type('manual: late')
    expect(filters()).toEqual(['All 3', 'Slack 2', 'Jira 1', 'Manual 1 on'])
    expect(keys()).toEqual(['M'])
  })

  it('with nothing typed, or after Escape, Tab leaves the field as anywhere', () => {
    show()
    act(() => field().focus())
    press('Tab')
    expect(document.activeElement).not.toBe(field())
    type('late')
    press('Escape')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('says below a hit which sentence holds the words, marks them, and who wrote it, where and when; and nothing for a hit in the title', () => {
    show()
    type('export late')
    expect(why('PAY-8')).toMatch(/^The export was late\.Bob Loe in #on-call, /)
    const option = screen.getByText('PAY-8').closest('[role=option]')!
    expect([...option.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['export', 'late'])
    expect(option.querySelector('time')?.dateTime).toBe(new Date(Math.floor((SENT + MINUTE) / 1000) * 1000).toISOString())
    type('checkout')
    expect(keys()).toEqual(['PAY-7'])
    expect(why('PAY-7')).toBeUndefined()
    expect([...document.querySelectorAll('.search-title mark')].map((m) => m.textContent)).toEqual(['Checkout'])
  })

  it('what others wrote is only text', () => {
    show([withThreads(jira, [asks('<b>Jane</b>', 'late <img src=x onerror=alert(1)>')])])
    type('late')
    expect(why('PAY-7')).toContain('late <img src=x onerror=alert(1)>')
    expect(document.querySelector('.search img, .search b')).toBeNull()
  })

  it('a done ticket says so, and one that went into another leads there', () => {
    const gone = slackTicket([asks('Bob Loe', 'any news?')], {}, { id: 'g', key: 'SLACK-9', mergedInto: 'h' })
    show([ticket('m', { title: 'Late lunch', done: true }), ticket('h', { key: 'PAY-9', title: 'Home', source: 'jira', linked: [gone.slack!] }), gone])
    type('lunch')
    expect(screen.getAllByRole('option')[0]!.textContent).toContain('Done')
    type('slack-9')
    expect(keys()).toEqual(['PAY-9'])
    expect(why('PAY-9')).toBe('SLACK-9 is part of it now')
    press('Enter')
    expect(useUi.getState().selectedId).toBe('h')
  })

  it('says how many more there are than it shows', () => {
    show(Array.from({ length: 11 }, (_, i) => ticket(`t${i}`, { title: `Late ${i}` })))
    type('late')
    expect(keys()).toHaveLength(8)
    expect(screen.getByText('3 more. One more word finds fewer.')).toBeTruthy()
  })

  it('Enter does nothing when no ticket is found, nor while a word is still being composed', () => {
    show()
    type('nowhere')
    press('Enter')
    expect(field().value).toBe('nowhere')
    type('late')
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })
    expect(field().value).toBe('late')
  })
})

describe('a hit opens the ticket at the message that was found', () => {
  const show = (list: Ticket[]): void => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    useUi.getState().setTickets(list)
    render(
      <>
        <TitleBar phone={false} onNew={() => undefined} />
        <Dashboard />
      </>
    )
  }
  const glowing = (): Array<string | null> => [...document.querySelectorAll('.slack-message.is-glowing')].map((m) => m.getAttribute('data-entry'))
  const open = (typed: string): void => {
    type(typed)
    press('Enter')
  }
  const bobs = tsAt(SENT + MINUTE)

  it('which glows once, and not again when the ticket is opened later', () => {
    show([attached, jira])
    open('"export was"')
    expect(useUi.getState().selectedId).toBe('b')
    expect(glowing()).toEqual([bobs])
    act(() => vi.advanceTimersByTime(GLOW_MS + 50))
    expect(glowing()).toEqual([])
    act(() => useUi.getState().select('j'))
    act(() => useUi.getState().select('b'))
    expect(glowing()).toEqual([])
  })

  it('also on a ticket that is open already, on another tab', () => {
    show([attached])
    act(() => useUi.getState().select('b'))
    fireEvent.click(screen.getByRole('tab', { name: /Graph$/ }))
    expect(screen.queryByRole('region', { name: 'Slack conversation' })).toBeNull()
    open('"export was"')
    expect(glowing()).toEqual([bobs])
  })

  it('of a started ticket the folded threads open for it, and can be folded again at once', () => {
    show([{ ...attached, sessionId: 's1' }])
    open('"export was"')
    expect(glowing()).toEqual([bobs])
    fireEvent.click(screen.getByRole('button', { name: /^Slack thread/ }))
    expect(screen.queryByRole('region', { name: 'Slack conversation' })).toBeNull()
  })

  it('in Flip the page comes forward', () => {
    useUi.setState({ settings: { ...defaultSettings, appearance: { ...defaultSettings.appearance, layout: 'flip' } }, flipView: 'terminal' })
    show([{ ...attached, sessionId: 's1' }])
    open('"export was"')
    expect(useUi.getState().flipView).toBe('dashboard')
  })

  it('a hit in the title opens the ticket as ever', () => {
    show([attached])
    open('nightly')
    expect(useUi.getState().selectedId).toBe('b')
    expect(glowing()).toEqual([])
  })
})

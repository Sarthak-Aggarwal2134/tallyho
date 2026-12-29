import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { OutsideHit, OutsideResult, OutsideWays } from '@shared/outsideSearch'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { foundStore } from '../../src/renderer/src/search/foundStore'
import { outsideStore } from '../../src/renderer/src/search/outsideStore'
import { TitleBar } from '../../src/renderer/src/shell/TitleBar'
import { useUi } from '../../src/renderer/src/store'
import { epicStore } from '../../src/renderer/src/tickets/epicStore'
import { asks, SENT, slackTicket, tsAt } from '../shared/slackTickets'
import { keyDown, mouse, press } from './input'

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id.toUpperCase(), title: `Title ${id}`, createdAt: 1, updatedAt: 1, done: false, ...over })
const BOTH: OutsideWays = { slack: { ok: true, via: 'claude' }, jira: { ok: true, via: 'api', site: 'team.atlassian.net' } }
const inSlack: OutsideHit = { id: '1-0', source: 'slack', url: 'https://x.slack.com/archives/C0123ABCD/p1', text: '<@U1|sam> the refund &lt;b&gt; fails', who: 'Jane Doe', where: '#payments', at: SENT, slack: { channelId: 'C0123ABCD', ts: tsAt(SENT) } }
const inJira: OutsideHit = { id: '1-1', source: 'jira', url: 'https://team.atlassian.net/browse/PAY-7', text: 'Refunds fail', where: 'PAY-7', status: 'In Progress', at: SENT }

let ways: OutsideWays
let answer: (r: OutsideResult) => void
const run = vi.fn<TdApi['search']['run']>(() => new Promise((resolve) => (answer = resolve)))
const stop = vi.fn()
const makeTicket = vi.fn<TdApi['search']['makeTicket']>(async () => ({ ok: true, ticketId: 's' }))
const openLink = vi.fn(async () => undefined)

const field = (): HTMLInputElement => screen.getByRole('combobox', { name: 'Search tickets' })
const type = async (text: string): Promise<void> => {
  act(() => field().focus())
  await act(async () => void fireEvent.change(field(), { target: { value: text } }))
}
const outside = (name: string): HTMLElement => screen.getByRole('option', { name: new RegExp(`^${name}`) })
const active = (): string | null | undefined => document.getElementById(field().getAttribute('aria-activedescendant') ?? '')?.textContent
const panel = (): HTMLElement => screen.getByRole('dialog', { name: /^Search in all of/ })
const show = async (list: Ticket[] = [ticket('a', { title: 'refund' })]): Promise<void> => {
  useUi.getState().setTickets(list)
  // As the window does: in a development run each effect is undone and made again.
  render(
    <StrictMode>
      <TitleBar phone={false} onNew={() => undefined} />
      <button type="button">elsewhere</button>
    </StrictMode>
  )
}
/** A search in Slack that has found these. */
const find = async (hits: OutsideHit[] = [inSlack], unread = 0): Promise<void> => {
  await type('refund')
  mouse(outside('Search all of Slack'))
  // In a development run the panel looks a moment later whether it still has the keyboard: nobody types before that.
  await new Promise((r) => setTimeout(r, 5))
  await act(async () => answer({ ok: true, hits, unread }))
}

beforeEach(() => {
  for (const f of [run, stop, makeTicket, openLink]) f.mockClear()
  ways = BOTH
  useUi.setState({ ...useUi.getInitialState(), settings: { ...defaultSettings, slackScope: 'all' } }, true)
  outsideStore.setState(outsideStore.getInitialState(), true)
  foundStore.setState({ found: null })
  setApi({ search: { ways: async () => ways, run, stop, makeTicket }, system: { openLink } } as unknown as TdApi)
})
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('"Search all of Slack" and "Search all of Jira"', () => {
  it('stand at the end of the hits, and say before the click how long it takes and what it costs', async () => {
    await show()
    await type('refund')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Arefund',
      'Search all of SlackYour private channels and direct messages too, without messages of bots and apps. Takes about half a minute, and some of your usage limit',
      'Search all of JiraOn team.atlassian.net. Takes a second or two, and none of your usage limit'
    ])
    ways = { slack: { ok: true, via: 'claude', publicOnly: true }, jira: { ok: true, via: 'claude', site: 'team.atlassian.net' } }
    act(() => useUi.setState({ watcher: { state: 'idle' } }))
    await vi.waitFor(() => expect(outside('Search all of Slack').textContent).toContain('Public channels only, without messages of bots and apps. Takes about half a minute'))
    expect(outside('Search all of Jira').textContent).toContain('On team.atlassian.net. Takes about half a minute, and some of your usage limit')
  })

  it('they hear that a question for the tasks under an epic runs, and that it is over', async () => {
    await show()
    await type('refund')
    const RUNNING = { ok: false, reason: 'Another search is running.' } as const
    ways = { slack: RUNNING, jira: RUNNING }
    act(() => epicStore.setState({ 'SHOP-100': { look: null, askedAt: 1 } }))
    await vi.waitFor(() => expect(outside('Search all of Slack').textContent).toContain('Another search is running.'))
    ways = BOTH
    act(() => epicStore.setState({ 'SHOP-100': { look: null } }))
    await vi.waitFor(() => expect(outside('Search all of Slack').textContent).toContain('Takes about half a minute'))
  })

  it('typing alone starts none, whatever is typed, and nor does Enter without a hit', async () => {
    await show()
    for (const typed of ['r', 'refund', 'slack: refund', 'nowhere at all']) await type(typed)
    expect(active()).toBeUndefined()
    press('Enter')
    press('Enter')
    expect(run).not.toHaveBeenCalled()
  })

  it('the arrows lead there, and Enter on it starts one search with what stands in the field', async () => {
    await show()
    await type('slack: "refund page"')
    press('ArrowDown')
    expect(active()).toContain('Search all of Slack')
    press('Enter')
    expect(run.mock.calls).toEqual([['slack', 'slack: "refund page"']])
  })

  it('an Enter that is held down starts none: it was meant for something else', async () => {
    await show()
    await type('nowhere')
    press('ArrowDown')
    keyDown('Enter', { repeat: true })
    expect(run).not.toHaveBeenCalled()
  })

  it('nor does an Enter in the field while the pointer only rests on the line', async () => {
    await show()
    await type('refund')
    fireEvent.mouseMove(outside('Search all of Slack'))
    fireEvent.mouseEnter(outside('Search all of Slack'))
    expect(active()).toContain('refund')
    press('Enter')
    expect(run).not.toHaveBeenCalled()
    expect(useUi.getState().selectedId).toBe('a')
  })

  it('a hit that goes away never hands the Enter that was meant for it to a search', async () => {
    await show([ticket('a', { title: 'refund' }), ticket('b', { title: 'refund too' })])
    await type('refund')
    press('ArrowDown')
    expect(active()).toMatch(/refund/)
    act(() => useUi.getState().upsertTicket(ticket('b', { title: 'something else' })))
    press('Enter')
    expect(run).not.toHaveBeenCalled()
    expect(useUi.getState().selectedId).toBe('a')
  })

  it('where it cannot be done the line says why, and does nothing', async () => {
    ways = { slack: { ok: false, reason: 'You do not want Slack read. Settings → Watcher has your answer.' }, jira: BOTH.jira }
    await show()
    await type('refund')
    const line = outside('Search all of Slack')
    expect(line.getAttribute('aria-disabled')).toBe('true')
    expect(line.textContent).toContain('You do not want Slack read')
    mouse(line)
    press('ArrowDown')
    press('Enter')
    expect(run).not.toHaveBeenCalled()
  })

  it('there are none without a word', async () => {
    await show()
    await type('slack:')
    expect(screen.queryByRole('option', { name: /Search all/ })).toBeNull()
  })
})

describe('while it runs', () => {
  it('the panel says so and has "Stop"; it can be left and found again from the field, and no second one begins', async () => {
    await show()
    await type('refund')
    mouse(outside('Search all of Slack'))
    expect(document.activeElement).toBe(panel())
    await new Promise((r) => setTimeout(r, 5))
    expect(document.activeElement).toBe(panel())
    expect(panel().textContent).toContain('refund')
    // Neither the Enter that started it nor the next one stops it.
    press('Enter')
    expect(stop).not.toHaveBeenCalled()
    press('Escape')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(stop).not.toHaveBeenCalled()
    mouse(screen.getByRole('button', { name: 'Searching all of Slack. Show it' }))
    mouse(within(panel()).getByRole('button', { name: 'Stop' }))
    expect(stop).toHaveBeenCalledTimes(1)
    await act(async () => answer({ ok: false, reason: 'Stopped', isStopped: true }))
    // Stopped by hand: there is nothing to say.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button', { name: /all of Slack/i })).toBeNull()
    // The keyboard is back in the field, with the words still there.
    await vi.waitFor(() => expect(document.activeElement).toBe(field()))
    expect(field().value).toBe('refund')
  })

  it('a click elsewhere puts it away, and the end is said there and to a screen reader', async () => {
    await show()
    await type('refund')
    mouse(outside('Search all of Slack'))
    mouse(screen.getByRole('button', { name: 'elsewhere' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => answer({ ok: true, hits: [inSlack], unread: 0 }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'All of Slack: 1 hit. Show it' }).textContent).toBe('1 in Slack')
    expect(screen.getAllByRole('status').map((s) => s.textContent)).toContain('All of Slack: 1 hit')
  })
})

describe('what it found', () => {
  it('who, where, when and the text, as text: with the marks of Slack made readable and the words marked', async () => {
    await show()
    await find([{ ...inSlack, text: `${inSlack.text} <img src=x onerror=alert(1)> <https://evil.example.com|here>` }], 2)
    const item = within(panel()).getByRole('listitem')
    expect(item.textContent).toContain('Jane Doe')
    expect(item.textContent).toContain('#payments')
    expect(item.querySelector('time')?.dateTime).toBe(new Date(SENT).toISOString())
    // Main opens no address of a message that is not saved, so it is no link but shown.
    expect(item.querySelector('.outside-text')?.textContent).toBe('@sam the refund <b> fails <img src=x onerror=alert(1)> here (https://evil.example.com/)')
    expect(item.querySelector('img, a, b')).toBeNull()
    expect([...item.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['refund'])
    expect(panel().textContent).toContain('2 more could not be read')
    fireEvent.click(within(item).getByRole('button', { name: 'Open in Slack' }))
    expect(openLink).toHaveBeenCalledWith(inSlack.url)
  })

  it.each([...'\\^$.*+?()[]{}|/', 'C:\\path', '\\d', '(a', 'a\\'])('the word %s is only text there too, in a hit that holds it and in one that does not', async (typed) => {
    await show()
    await type(typed)
    mouse(outside('Search all of Slack'))
    await act(async () => answer({ ok: true, hits: [{ ...inSlack, text: `see ${typed} here` }, { ...inSlack, id: '1-9', text: 'see 1 there' }], unread: 0 }))
    const [holds, not] = within(panel()).getAllByRole('listitem')
    expect([...holds!.querySelectorAll('mark')].map((m) => m.textContent)).toEqual([typed])
    expect(not!.querySelector('mark')).toBeNull()
  })

  it('nothing found, and a failure with its reason, which can be tried again', async () => {
    await show()
    await find([])
    expect(panel().textContent).toContain('Nothing found')
    await type('refund')
    mouse(outside('Search all of Slack'))
    await act(async () => answer({ ok: false, reason: 'The Slack connector is signed out in Claude Code.' }))
    expect(within(panel()).getByRole('alert').textContent).toBe('The Slack connector is signed out in Claude Code.')
    mouse(within(panel()).getByRole('button', { name: 'Try again' }))
    expect(run).toHaveBeenCalledTimes(3)
  })

  it('the panel names the Jira site from the click on, whatever comes of it, and by the answer when that says another', async () => {
    await show()
    await type('refund')
    mouse(outside('Search all of Jira'))
    expect(panel().textContent).toContain('team.atlassian.net')
    await act(async () => answer({ ok: false, reason: 'Jira rejected the token' }))
    expect(panel().textContent).toContain('team.atlassian.net')
    mouse(within(panel()).getByRole('button', { name: 'Try again' }))
    await act(async () => answer({ ok: true, hits: [], unread: 0, site: 'other.atlassian.net' }))
    expect(panel().textContent).toContain('Nothing found')
    expect(panel().textContent).toContain('other.atlassian.net')
    expect(panel().textContent).not.toContain('team.atlassian.net')
    // Slack has none.
    await find([])
    expect(panel().textContent).not.toContain('atlassian.net')
  })

  it('a long message is cut, and shown whole on demand', async () => {
    await show()
    await find([{ ...inSlack, text: `${'and so on '.repeat(100)}the end` }])
    expect(panel().textContent).not.toContain('the end')
    mouse(within(panel()).getByRole('button', { name: 'Show all of it' }))
    expect(panel().textContent).toContain('the end')
  })

  it('"Make a ticket" makes one of that hit, and the button then opens it', async () => {
    await show()
    await find()
    const button = within(panel()).getByRole('button', { name: 'Make a ticket' })
    act(() => button.focus())
    const made = slackTicket([asks('Jane Doe', 'the refund fails')], {}, { id: 's', key: 'SLACK-9' })
    makeTicket.mockImplementationOnce(async () => (useUi.getState().upsertTicket(made), { ok: true, ticketId: 's' }))
    await act(async () => press('Enter'))
    expect(makeTicket.mock.calls).toEqual([['1-0']])
    // The keyboard stays where it was.
    expect(document.activeElement?.textContent).toBe('Open SLACK-9')
    press('Enter')
    expect(useUi.getState().selectedId).toBe('s')
    expect(foundStore.getState().found).toMatchObject({ ticketId: 's', thread: 'own', entry: tsAt(SENT) })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('one that is a ticket already says so at once; and what makes none has a line in the place of the button', async () => {
    await show([ticket('j', { source: 'jira', key: 'PAY-7', url: 'https://team.atlassian.net/browse/PAY-7' })])
    await find([inJira, { ...inJira, id: '1-2', where: 'PAY-8', url: 'https://team.atlassian.net/browse/PAY-8', status: 'Closed', noTicket: 'done' }, { ...inSlack, id: '1-3', mine: true, noTicket: 'mine' }])
    const [known, done, own] = within(panel()).getAllByRole('listitem')
    expect(within(known!).getByRole('button', { name: 'Open PAY-7' })).toBeTruthy()
    expect(within(known!).getByRole('button', { name: 'Open in Jira' })).toBeTruthy()
    for (const item of [done!, own!]) expect(within(item).queryByRole('button', { name: /ticket|Open PAY/ })).toBeNull()
    expect(done!.textContent).toContain('No ticket is made of an issue that is done.')
    expect(own!.textContent).toContain('No ticket is made of your own message.')
    expect(known!.textContent).not.toContain('No ticket')
    expect(done!.textContent).toContain('Closed')
    expect(own!.textContent).toContain('You')
  })

  it('before the app knows who the user is no message makes a ticket, and one line says why, not one for each', async () => {
    await show([slackTicket([asks('Jane Doe', 'the refund fails')], {}, { id: 's', key: 'SLACK-9' })])
    const other = { ...inSlack.slack!, ts: tsAt(SENT - 9_000_000) }
    await find([{ ...inSlack, noTicket: 'who' }, { ...inSlack, id: '1-4', slack: other, noTicket: 'who' }, { ...inSlack, id: '1-5', slack: { ...other, ts: tsAt(SENT - 18_000_000) }, noTicket: 'who' }])
    expect(within(panel()).queryByRole('button', { name: 'Make a ticket' })).toBeNull()
    expect(within(panel()).getAllByText(/does not know yet which messages are yours/)).toHaveLength(1)
    // One that is a ticket already opens as ever.
    expect(within(panel()).getByRole('button', { name: 'Open SLACK-9' })).toBeTruthy()
  })

  it('when no ticket came of it the reason stands there', async () => {
    await show()
    await find()
    makeTicket.mockImplementationOnce(async () => ({ ok: false, reason: 'The app does not have this any more. Search again.' }))
    await act(async () => mouse(within(panel()).getByRole('button', { name: 'Make a ticket' })))
    expect(within(panel()).getByRole('alert').textContent).toBe('The app does not have this any more. Search again.')
  })

  it('"Clear" takes it away for good; and so does an answer that allows less of Slack', async () => {
    await show()
    await find()
    mouse(within(panel()).getByRole('button', { name: 'Clear' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button', { name: /in Slack/ })).toBeNull()
    await find()
    act(() => useUi.setState({ settings: { ...defaultSettings, slackScope: 'public' } }))
    expect(outsideStore.getState().last).toBeNull()
  })
})

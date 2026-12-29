import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { isOpenableLink } from '@shared/openableLink'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { Dashboard } from '../../src/renderer/src/dashboard/Dashboard'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { useUi, type Tab } from '../../src/renderer/src/store'
import { asks, mine, MINUTE, SENT, slackLink, slackTicket, tsAt, withThreads } from '../shared/slackTickets'
import { fakeSide } from './sideFake'
import { fakeMemory } from './memoryFake'

const base: Ticket = { id: 't', source: 'manual', key: 'TD-1', title: 'Fix it', createdAt: 1, updatedAt: 1, done: false }
let openLink: ReturnType<typeof vi.fn>
let markDone: ReturnType<typeof vi.fn>
let reopen: ReturnType<typeof vi.fn>

function show(t: Ticket, running = false): void {
  useUi.getState().setTickets([t])
  useUi.setState({ running: running ? [t.id] : [], tab: 'why', selectedId: t.id })
  render(<Dashboard />)
}

beforeEach(() => {
  openLink = vi.fn(async () => undefined)
  markDone = vi.fn(async (id: string) => ({ ...useUi.getState().tickets[id]!, done: true }))
  reopen = vi.fn(async (id: string) => ({ ...useUi.getState().tickets[id]!, done: false }))
  setApi({
    memory: fakeMemory(),
    tickets: { markDone, reopen },
    side: fakeSide(),
    summary: { read: async () => null, requestRefresh: async () => undefined },
    graph: { change: () => new Promise(() => undefined) },
    terminal: { prefillPending: async () => false },
    system: { openLink, onNotice: () => () => undefined }
  } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('the dashboard header shows the ticket text and its link (M10)', () => {
  it('shows a Slack message as plain text, and opens its thread', async () => {
    show({ ...base, source: 'slack', key: 'SLACK-1', url: 'https://acme.slack.com/archives/C1/p1', description: 'Can you check <b>refunds</b>?' })
    expect(screen.getByText('Can you check <b>refunds</b>?').querySelector('b')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open in Slack' }))
    expect(openLink).toHaveBeenCalledWith('https://acme.slack.com/archives/C1/p1')
  })

  it('opens a Jira ticket, and shows a refusal from main', async () => {
    openLink.mockRejectedValueOnce(new Error('Only Jira (atlassian.net) and Slack (slack.com) links open from here'))
    show({ ...base, source: 'jira', key: 'SHOP-1', url: 'https://team.atlassian.net/browse/SHOP-1', description: 'Steps.', sessionId: 's' })
    expect(screen.getByText('Jira description (written by others)')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open in Jira' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Only Jira (atlassian.net) and Slack (slack.com) links')
  })

  it('a manual ticket without a link or text shows neither', () => {
    show(base)
    expect(screen.queryByRole('button', { name: /Open in/ })).toBeNull()
    expect(document.querySelector('details')).toBeNull()
  })
})

describe('a Slack ticket is read in the main area until it is started', () => {
  const TEXT = '<@U1|sam> the refunds fail.\n\nCan you look?'
  const slack = slackTicket([asks('Jane Doe', TEXT), mine('on it', SENT + MINUTE)], {}, { id: 't' })
  const conversation = (): HTMLElement | null => screen.queryByRole('region', { name: 'Slack conversation' })
  const panel = (): HTMLElement => screen.getByRole('tabpanel')
  const tab = (name: RegExp): HTMLElement => screen.getByRole('tab', { name })
  const open = (t: Ticket, stored: Tab): void => {
    useUi.getState().setTickets([t, { ...base, id: 'other' }])
    useUi.setState({ tab: stored, selectedId: t.id })
    render(<Dashboard />)
  }

  beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} }))
  afterEach(() => vi.unstubAllGlobals())

  it.each<Tab>(['agents', 'graph', 'why'])('the conversation stands in place of the empty Agents panel, though %s was the last tab', (stored) => {
    open(slack, stored)
    expect(panel().contains(conversation())).toBe(true)
    expect(screen.queryByText('No helpers yet.')).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Agents view' })).toBeNull()
    // The tab that shows it says so.
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['01 Conversation', '02 Plan', '03 Exploration', '04 Graph', '05 Changes', '06 Testing', '07 Why / Impact'])
    expect(tab(/Conversation/).getAttribute('aria-selected')).toBe('true')
    expect(tab(/Conversation/).id).toBe('tab-agents')
    expect(tab(/Conversation/).dataset['tour']).toBe('tab-agents')
    expect(panel().getAttribute('aria-labelledby')).toBe('tab-agents')
    for (const name of ['Start', 'Mark done']) expect(screen.getByRole('button', { name })).toBeTruthy()
    expect(useUi.getState().tab).toBe(stored)
  })

  it.each<[string, Partial<Ticket>, boolean]>([
    ['a Jira ticket with a thread that waits', { source: 'jira' }, true],
    ['one that the user made', {}, true],
    ['one with a session: its threads are in the header', { source: 'jira', sessionId: 's' }, false]
  ])('the tab with the threads is called that for %s', (_what, over, isNamed) => {
    open({ ...withThreads({ ...base, id: 't', ...over }, [asks('Ann Poe', 'can you look?')]) }, 'graph')
    expect(screen.getAllByRole('tab')[0]?.textContent).toBe(isNamed ? '01 Conversation' : '01 Agents')
    expect(conversation() !== null).toBe(isNamed)
  })

  it('and Agents again once its last thread is gone', () => {
    const t = withThreads({ ...base, id: 't', source: 'jira' }, [asks('Ann Poe', 'can you look?')])
    open(t, 'agents')
    expect(screen.getAllByRole('tab')[0]?.textContent).toBe('01 Conversation')
    act(() => useUi.getState().upsertTicket({ ...t, linked: undefined }))
    expect(screen.getAllByRole('tab')[0]?.textContent).toBe('01 Agents')
  })

  it('shows what was asked once, with its line breaks, and my answer below it', () => {
    open(slack, 'agents')
    const said = [...conversation()!.querySelectorAll('.slack-text')].map((el) => el.textContent)
    expect(said).toEqual(['@sam the refunds fail.\n\nCan you look?', 'on it'])
    expect(document.body.textContent?.split('the refunds fail').length).toBe(2)
  })

  it('the other tabs open as always, and the first one brings the conversation back', () => {
    open(slack, 'why')
    fireEvent.click(tab(/Why/))
    expect(tab(/Why/).getAttribute('aria-selected')).toBe('true')
    expect(conversation()).toBeNull()
    fireEvent.click(tab(/Conversation/))
    expect(conversation()).toBeTruthy()
  })

  it('a click on the tab that is open does nothing, also when another one was the last', () => {
    open(slack, 'why')
    useUi.setState({ terminalCollapsed: true, foldedByTab: true })
    fireEvent.click(tab(/Conversation/))
    expect(conversation()).toBeTruthy()
    expect(useUi.getState()).toMatchObject({ tab: 'why', terminalCollapsed: true })
  })

  it('"Why / Impact" folds the terminal when it is chosen from the first tab, also when it was the last', () => {
    open(slack, 'why')
    // As after a start, which opens it.
    useUi.setState({ terminalCollapsed: false, foldedByTab: false })
    fireEvent.click(tab(/Why/))
    expect(useUi.getState()).toMatchObject({ tab: 'why', terminalCollapsed: true, foldedByTab: true })
    fireEvent.click(tab(/Conversation/))
    expect(useUi.getState()).toMatchObject({ tab: 'agents', terminalCollapsed: false })
  })

  it.each<[string, RegExp, boolean]>([
    ['Testing opens a terminal that Why had folded', /Testing/, false],
    ['Graph leaves it folded, as it opens on the change', /Graph/, true],
    ['Why leaves it folded', /Why/, true]
  ])('from the first tab, %s', (_name, name, folded) => {
    open(slack, 'why')
    useUi.setState({ terminalCollapsed: true, foldedByTab: true })
    fireEvent.click(tab(name))
    expect(useUi.getState().terminalCollapsed).toBe(folded)
  })

  it('after the start the first tab stays open, and says "Agents", until another one is chosen', () => {
    open(slack, 'why')
    act(() => useUi.getState().upsertTicket({ ...slack, sessionId: 's' }))
    expect(tab(/Agents/).getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByRole('tab', { name: /Conversation/ })).toBeNull()
    expect(screen.getByText('No helpers yet.')).toBeTruthy()
    fireEvent.click(tab(/Why/))
    expect(tab(/Why/).getAttribute('aria-selected')).toBe('true')
    // Opened again, it is a started ticket like any other.
    act(() => useUi.getState().select('other'))
    act(() => useUi.getState().select('t'))
    expect(tab(/Why/).getAttribute('aria-selected')).toBe('true')
  })

  it('one that is loaded only after it was selected opens on its conversation too', () => {
    useUi.setState({ tab: 'why', selectedId: 't' })
    render(<Dashboard />)
    act(() => useUi.getState().setTickets([slack]))
    expect(conversation()).toBeTruthy()
  })

  it('opened again it begins with its conversation, and the ticket between has the tab that was chosen', () => {
    open(slack, 'agents')
    fireEvent.click(tab(/Why/))
    act(() => useUi.getState().select('other'))
    expect(tab(/Why/).getAttribute('aria-selected')).toBe('true')
    act(() => useUi.getState().select('t'))
    expect(conversation()).toBeTruthy()
  })

  it('once started, the helpers have their place, and the conversation is folded in the header', () => {
    open({ ...slack, sessionId: 's' }, 'agents')
    expect(conversation()).toBeNull()
    expect(screen.getByText('No helpers yet.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Slack thread (2)' }))
    expect(panel().contains(conversation())).toBe(false)
  })

  describe('with a long conversation', () => {
    const long = slackTicket(Array.from({ length: 30 }, (_, i) => asks('Jane Doe', `${i} ${'word '.repeat(400)}`.slice(0, 2000), SENT + i * MINUTE)), {}, { id: 't' })
    const style = (selector: string): CSSStyleDeclaration => getComputedStyle(document.querySelector(selector)!)

    beforeEach(() => {
      const css = document.createElement('style')
      css.textContent = ['dashboard', 'slack'].map((name) => readFileSync(resolve(process.cwd(), `src/renderer/src/styles/${name}.css`), 'utf8')).join('\n')
      document.head.append(css)
    })
    afterEach(() => void (document.head.innerHTML = ''))

    it('it scrolls in the main area, and the header and the tabs around it stay', () => {
      open(long, 'agents')
      expect(conversation()!.querySelectorAll('li')).toHaveLength(30)
      expect(style('.slack-area').overflowY).toBe('auto')
      expect(style('.slack-area').minHeight).toBe('0px')
      expect(style('.slack-area').flexGrow).toBe('1')
      // What is hidden from the eye in it would otherwise make the page longer.
      expect(style('.slack-area').position).toBe('relative')
      expect(style('.dashboard').height).toBe('100%')
    })

    it('Tab brings nothing under the heading that stays above a thread, however high that is', () => {
      const real = Element.prototype.getBoundingClientRect
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        return this.classList.contains('slack-source') ? new DOMRect(0, 0, 300, 47.4) : real.call(this)
      })
      const jira: Ticket = { ...base, source: 'jira', linked: [long.slack!] }
      open(jira, 'agents')
      expect(document.querySelector<HTMLElement>('.slack-area')!.style.getPropertyValue('--slack-covered')).toBe('48px')
      const rule = /\.slack-area:has\(\.slack-source\)\s*{([^}]*)}/.exec(document.head.textContent ?? '')?.[1]
      expect(rule).toMatch(/scroll-padding-top:\s*var\(--slack-covered/)
    })

    it('each thread has the same margins wherever it stands, or Chrome lets go of the reader when one above it leaves', () => {
      const threads = ['C0AAAAAA1', 'C0BBBBBB2', 'C0CCCCCC3'].map((channelId) => ({ ...long.slack!, channelId, channel: `#${channelId}` }))
      open({ ...base, source: 'jira', linked: threads }, 'agents')
      const margins = [...document.querySelectorAll('.slack-section')].map((x) => [getComputedStyle(x).marginTop, getComputedStyle(x).marginBottom])
      expect(margins).toHaveLength(3)
      expect(new Set(margins.map(String)).size).toBe(1)
      expect(margins[0]![1]).toBe('20px')
    })

    it('in the header of a started ticket it leaves room for the tab below', () => {
      open({ ...long, sessionId: 's' }, 'agents')
      fireEvent.click(screen.getByRole('button', { name: 'Slack thread (30)' }))
      // It shares what is free with the panel of the tab, half and half, and takes no more than its messages need.
      expect(style('.t-head').display).toBe('contents')
      for (const half of ['.slack-area', '.tab-panel']) expect([style(half).flexGrow, style(half).flexBasis], half).toEqual(['1', '0%'])
      expect(style('.slack-area').maxHeight).toBe('max-content')
      // In a low window both keep enough to read, and the main area scrolls.
      expect([style('.slack-area').minHeight, style('.tab-panel').minHeight]).toEqual(['72px', '120px'])
      expect(style('.slack-area').overflowY).toBe('auto')
      for (const fixed of ['.t-eyebrow', '.t-titlerow', '.dash-source']) expect(style(fixed).flexShrink, fixed).toBe('0')
    })
  })

  describe('the switch "Original"', () => {
    const RAW = '&gt; <@U0ABC1234|sam> see <https://example.com/log|the log>\n```\na &amp;&amp; b\n```\nand <#C0ABC1234|ops>, https://example.com/x *now*'
    const t = slackTicket([asks('Jane Doe', RAW), mine('on it', SENT + MINUTE), asks('Jane Doe', 'and?', SENT + 2 * MINUTE)], {}, { id: 't' })
    const original = (): HTMLElement | null => screen.queryByRole('switch', { name: 'Original' })
    const isOn = (): string | null | undefined => original()?.getAttribute('aria-checked')
    const said = (): Array<string | null> => [...conversation()!.querySelectorAll('.slack-text, .slack-original')].map((el) => el.textContent)

    it('is off at first, and shows each message as the app saved it, with nothing in it to press', () => {
      open(t, 'agents')
      expect(isOn()).toBe('false')
      expect(original()!.title).toBe('Each message as the app saved it, with its ids and marks')
      expect(conversation()!.querySelectorAll('a')).toHaveLength(2)
      fireEvent.click(original()!)
      expect(isOn()).toBe('true')
      expect(said()).toEqual([RAW, 'on it', 'and?'])
      expect(conversation()!.querySelector('a, code, bdi.slack-mention, .slack-text')).toBeNull()
      // Who and when, which one asks, and the bookmark are not of the message: they stay.
      expect(conversation()!.textContent).toContain('Asked you')
      expect(within(conversation()!).getAllByRole('button', { name: 'Add to To do' })).toHaveLength(3)
      fireEvent.click(original()!)
      // To be read it has no signs: `*now*` is a word in bold.
      expect(said()[0]).toBe('> @sam see the log\na && b\nand #ops, https://example.com/x now'.replace('\na && b\n', '\na && b'))
      expect(conversation()!.querySelector('strong')?.textContent).toBe('now')
    })

    it('holds for this ticket: in another tab and after the start, and not for the next ticket', () => {
      open(t, 'agents')
      fireEvent.click(original()!)
      fireEvent.click(tab(/Graph/))
      expect(original()).toBeNull()
      fireEvent.click(tab(/Conversation/))
      expect(isOn()).toBe('true')
      act(() => useUi.getState().upsertTicket({ ...t, sessionId: 's', updatedAt: SENT + 9 }))
      // In the header it is there with the conversation, not while that is folded.
      expect(original()).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Slack thread (3)' }))
      expect(isOn()).toBe('true')
      expect(said()[0]).toBe(RAW)
      act(() => useUi.getState().upsertTicket({ ...t, id: 'next', key: 'SLACK-2' }))
      act(() => useUi.getState().select('next'))
      expect(isOn()).toBe('false')
    })

    it('what is not in the message is not shown: hidden characters could turn the words around', () => {
      open(slackTicket([asks('Jane Doe', 'pay \u202Eevil\u202C now')], {}, { id: 't' }), 'agents')
      fireEvent.click(original()!)
      expect(said()).toEqual(['pay evil now'])
    })

    it('of every thread of a ticket, and of one that nobody has read yet', () => {
      open(withThreads({ ...base, id: 't', source: 'jira' }, [asks('Ann Poe', '<@U1> a')], [asks('Bob Loe', '<@U1> b')]), 'agents')
      fireEvent.click(original()!)
      expect(said()).toEqual(['<@U1> a', '<@U1> b'])
      cleanup()
      open(slackTicket([], { messages: undefined }, { id: 'unread', description: '<@U1> c' }), 'agents')
      fireEvent.click(original()!)
      expect(said()).toEqual(['<@U1> c'])
    })

    it('says under a cut message that the app saved only the beginning, and opens that message, in both views', () => {
      const long = `${'word '.repeat(399)}end\u2026`
      const reply = { ...asks('Jane Doe', long, SENT + MINUTE), threadTs: tsAt(SENT) }
      open(slackTicket([asks('Jane Doe', 'short\u2026'), reply], {}, { id: 't' }), 'agents')
      const url = `${slackLink(SENT + MINUTE)}?thread_ts=${tsAt(SENT)}&cid=C0123ABCD`
      for (const view of ['usual', 'original']) {
        const notes = conversation()!.querySelectorAll<HTMLElement>('.slack-cut')
        expect([view, notes.length]).toEqual([view, 1])
        expect(notes[0]!.textContent).toContain('The app saved only the beginning. Open it in Slack for the rest.')
        expect(notes[0]!.closest('.slack-message')!.textContent).toContain('word word')
        fireEvent.click(within(notes[0]!).getByRole('button', { name: 'Open in Slack' }))
        expect(openLink).toHaveBeenLastCalledWith(url)
        fireEvent.click(original()!)
      }
      expect(isOpenableLink(url)).toBe(true)
    })

    it.each<[string, string, number]>([
      ['a long text that nobody has read yet, and that is whole', 'word '.repeat(500), 0],
      ['one that was cut where a message is', 'x'.repeat(2000), 1],
      ['one that was cut where a description is', `${'word '.repeat(600)}end\u2026`, 1]
    ])('a description stands for %s', (_what, description, notes) => {
      open(slackTicket([], { messages: undefined }, { id: 'unread', description }), 'agents')
      expect(conversation()!.querySelectorAll('.slack-cut')).toHaveLength(notes)
    })

    it('is not there for a description, which has no such marks', () => {
      open({ ...base, source: 'jira', description: 'Steps.' }, 'agents')
      expect(original()).toBeNull()
    })
  })

  it('one that says nothing of itself has its empty panel, and the tab that was the last', () => {
    open({ ...base, source: 'jira', description: ' \n ' }, 'agents')
    expect(conversation()).toBeNull()
    expect(screen.getByText('No helpers yet.')).toBeTruthy()
    act(() => useUi.getState().setTab('graph'))
    expect(tab(/Graph/).getAttribute('aria-selected')).toBe('true')
  })

  describe('one from Jira or of my own has its description there', () => {
    const TEXT = '## Context\nIt fails for `gift cards`, see https://team.atlassian.net/browse/SHOP-9.\n\nMore at https://example.com/a and [the log](https://example.com/log).'
    const description = (): HTMLElement | null => screen.queryByRole('region', { name: 'Description' })

    it.each<[string, Partial<Ticket>, Tab, string | null]>([
      ['jira', { source: 'jira' }, 'graph', 'Jira description (written by others)'],
      ['manual', {}, 'why', null]
    ])('%s: with its line breaks, once, whatever tab was the last', (_name, over, stored, says) => {
      open({ ...base, description: TEXT, ...over }, stored)
      expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['01 Description', '02 Plan', '03 Exploration', '04 Graph', '05 Changes', '06 Testing', '07 Why / Impact'])
      expect(tab(/Description/).getAttribute('aria-selected')).toBe('true')
      expect(panel().contains(description())).toBe(true)
      expect(description()!.tabIndex).toBe(0)
      expect(description()!.querySelector('.slack-text')?.textContent).toBe('Context\nIt fails for gift cards, see https://team.atlassian.net/browse/SHOP-9.\n\nMore at https://example.com/a and [the log](https://example.com/log).')
      expect(description()!.querySelector('code')?.textContent).toBe('gift cards')
      expect(screen.queryByText('Jira description (written by others)') !== null).toBe(says !== null)
      // Not a second time in the header.
      expect(document.querySelector('.t-cap, details')).toBeNull()
      expect(screen.queryByText('No helpers yet.')).toBeNull()
      expect(screen.queryByRole('radiogroup', { name: 'Agents view' })).toBeNull()
      expect(useUi.getState().tab).toBe(stored)
    })

    it('only what main opens is a link there: an address of Jira or Slack', async () => {
      open({ ...base, source: 'jira', description: TEXT }, 'agents')
      const links = within(description()!).getAllByRole('link')
      expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://team.atlassian.net/browse/SHOP-9'])
      openLink.mockRejectedValueOnce(new Error('No browser'))
      fireEvent.click(links[0]!)
      expect(openLink).toHaveBeenCalledWith('https://team.atlassian.net/browse/SHOP-9')
      expect((await within(description()!).findByRole('alert')).textContent).toBe('No browser')
    })

    it('what looks like HTML stays text', () => {
      open({ ...base, source: 'jira', description: '<img src=x onerror=alert(1)> and <b>bold</b>' }, 'agents')
      expect(description()!.querySelector('img, b')).toBeNull()
      expect(description()!.textContent).toContain('<img src=x onerror=alert(1)> and <b>bold</b>')
    })

    it('once it is started the helpers have the place, and the header has the description, folded', () => {
      const t: Ticket = { ...base, source: 'jira', description: TEXT }
      open(t, 'agents')
      act(() => useUi.getState().upsertTicket({ ...t, sessionId: 's' }))
      expect(description()).toBeNull()
      expect(screen.getByText('No helpers yet.')).toBeTruthy()
      expect(screen.getByText('Jira description (written by others)')).toBeTruthy()
      expect(document.querySelector('.t-cap')).toBeTruthy()
    })

    it('with a thread the conversation has the place, and the header keeps the description', () => {
      open(withThreads({ ...base, source: 'jira', description: TEXT }, [asks('Ann Poe', 'can you look?')]), 'agents')
      expect(description()).toBeNull()
      expect(conversation()).toBeTruthy()
      expect(screen.getByText('Jira description (written by others)')).toBeTruthy()
    })
  })
})

describe('a done ticket', () => {
  const button = (name: string): HTMLElement => screen.getByRole('button', { name })
  const press = async (name: string, init: MouseEventInit = {}): Promise<void> => act(async () => void fireEvent.click(button(name), init))
  const said = (): string[] => noticeStore.getState().said.map((line) => line.text)
  const isMain = (name: string): boolean => button(name).classList.contains('btn-primary')
  beforeEach(() => noticeStore.setState(noticeStore.getInitialState(), true))

  it.each<[string, Partial<Ticket>, string]>([
    ['that was never started', {}, 'Start'],
    ['with a session', { sessionId: 's' }, 'Resume']
  ])('%s says so, and its main button is Reopen', (_what, over, start) => {
    show({ ...base, ...over })
    expect([isMain(start), screen.queryByRole('img', { name: 'Status: Done' })]).toEqual([true, null])
    cleanup()
    useUi.setState(useUi.getInitialState(), true)
    show({ ...base, ...over, done: true })
    const chip = screen.getByRole('img', { name: 'Status: Done' })
    expect([chip.textContent, chip.className.trim()]).toEqual(['Done', 't-chip chip-done'])
    expect([isMain('Reopen'), isMain(start), screen.queryByRole('button', { name: 'Mark done' })]).toEqual([true, false, null])
    // In the order as before, so the button that takes it back stands where I pressed.
    expect([...document.querySelectorAll('.dash-actions button')].map((b) => b.textContent)).toEqual([start, 'To do', 'Reopen'])
  })

  it('marked done it is said as after the tick in the list, and the focus is on Reopen; opened again likewise', async () => {
    show(base)
    act(() => button('Mark done').focus())
    await press('Mark done')
    expect(document.activeElement).toBe(button('Reopen'))
    expect(said()).toEqual(['Marked done'])
    await press('Reopen')
    expect(reopen).toHaveBeenCalledExactlyOnceWith('t')
    expect(useUi.getState().tickets['t']?.done).toBe(false)
    expect(document.activeElement).toBe(button('Mark done'))
    expect(said()).toEqual(['Marked done', 'Reopened'])
  })

  it('the same through the question about its running session', async () => {
    show({ ...base, sessionId: 's' }, true)
    act(() => button('Mark done').focus())
    await press('Mark done')
    act(() => button('Stop and mark done').focus())
    await press('Stop and mark done')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button('Reopen'))
    expect(said()).toEqual(['Marked done'])
  })

  it('ticked off somewhere else, the focus stays there', async () => {
    show(base)
    act(() => screen.getByRole('tab', { name: /Graph/ }).focus())
    act(() => useUi.getState().upsertTicket({ ...base, done: true }))
    expect(button('Reopen')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Graph/ }))
  })

  it('the second click of a double click does not take the first one back, nor does a key held down', async () => {
    show(base)
    await press('Mark done', { detail: 1 })
    await press('Reopen', { detail: 2 })
    expect(reopen).not.toHaveBeenCalled()
    // A repeated Enter would click again; the browser does not when its key is prevented.
    expect(fireEvent.keyDown(button('Reopen'), { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(button('Reopen'), { key: 'Enter' })).toBe(true)
  })

  it.each([
    ['Mark done', false],
    ['Reopen', true]
  ])('a held Tab, forwards or backwards, goes on over "%s"', (name, done) => {
    show({ ...base, done })
    for (const shiftKey of [false, true]) expect(fireEvent.keyDown(button(name), { key: 'Tab', shiftKey, repeat: true })).toBe(true)
  })

  it('what could not be done is said beside the buttons', async () => {
    reopen.mockRejectedValue(new Error('No such ticket'))
    show({ ...base, done: true })
    await press('Reopen')
    expect(screen.getByRole('alert').textContent).toBe('No such ticket')
    expect([useUi.getState().tickets['t']?.done, said()]).toEqual([true, []])
  })
})

describe('Mark done asks before it stops a running session (M9)', () => {
  it('asks "Stop Claude Code and mark done?" while the session runs, and Cancel changes nothing', async () => {
    show({ ...base, sessionId: 's' }, true)
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }))
    const dialog = await screen.findByRole('dialog', { name: 'Stop Claude Code and mark done?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(markDone).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stop and mark done' }))
    await waitFor(() => expect(markDone).toHaveBeenCalledWith('t'))
  })

  it('marks a ticket with no running session done at once', async () => {
    show({ ...base, sessionId: 's' }, false)
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }))
    await waitFor(() => expect(markDone).toHaveBeenCalledWith('t'))
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => undefined)
  })
})

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackgroundTask, TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import { deriveStatus, type TicketStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { captionOf } from '../../src/renderer/src/dashboard/captionOf'
import { chipText, TicketHeader } from '../../src/renderer/src/dashboard/TicketHeader'
import { useUi } from '../../src/renderer/src/store'
import { TicketRow } from '../../src/renderer/src/tickets/TicketRow'
import { stopwatch } from '../../src/renderer/src/util/time'
import { asks, directTicket, mine, MINUTE, oldSlackTicket, SENT, slackTicket, textTicket } from '../shared/slackTickets'
import { fakeMemory } from './memoryFake'

/** How often the header itself has rendered: its actions render with it. */
const headerRenders = vi.hoisted(() => ({ count: 0 }))
vi.mock('../../src/renderer/src/tickets/TicketActions', async (original) => {
  const { TicketActions } = await original<typeof import('../../src/renderer/src/tickets/TicketActions')>()
  return {
    TicketActions: (props: Parameters<typeof TicketActions>[0]) => {
      headerRenders.count++
      return <TicketActions {...props} />
    }
  }
})

const base: Ticket = { id: 't', source: 'jira', key: 'PAY-412', title: 'Upgrade the payments SDK', createdAt: 1, updatedAt: 1, done: false }

beforeEach(() => {
  setApi({ memory: fakeMemory(), system: { openLink: async () => undefined, onNotice: () => () => undefined }, terminal: { prefillPending: async () => false } } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  setApi(null)
  document.head.innerHTML = ''
})

describe('captionOf', () => {
  it('takes first sentence and caps at 140', () => {
    expect(captionOf('Move every call site. Keep the contract.')).toBe('Move every call site.')
    expect(captionOf('No full stop here')).toBe('No full stop here')
    const long = captionOf(`${'word '.repeat(60)}end.`) as string
    expect(Array.from(long)).toHaveLength(140)
    expect(long.endsWith('…')).toBe(true)
    expect(captionOf(undefined)).toBeNull()
    expect(captionOf('  \n ')).toBeNull()
  })
  it('strips control and bidi characters', () => {
    expect(captionOf('Fix \u202Eevil\u202C the\u0007 bug\u2066.')).toBe('Fix evil the bug.')
    expect(captionOf('Fix\u061C the\u200B bug\u2060\uFEFF.')).toBe('Fix the bug.')
    expect(captionOf('Fix\rthe\vlogin\fbug.')).toBe('Fix the login bug.')
  })

  it('drops Jira heading markers, on the first line and on later ones', () => {
    expect(captionOf('## Context\nThe export job fails on a timeout.')).toBe('Context The export job fails on a timeout.')
    expect(captionOf('###### Why\n## What\nRetry it.')).toBe('Why What Retry it.')
    // Not markers: no space after the hashes, seven hashes, or a hash inside a line.
    expect(captionOf('#123 is the bug.')).toBe('#123 is the bug.')
    expect(captionOf('####### seven.')).toBe('####### seven.')
    expect(captionOf('See # of retries.')).toBe('See # of retries.')
  })
})

describe('the ticket header', () => {
  it('shows eyebrow parts and omits missing ones', () => {
    useUi.getState().setTickets([{ ...base, repoPath: '/work/payments-api', branch: 'td/PAY-412' }])
    const { container, rerender } = render(<TicketHeader ticket={{ ...base, repoPath: '/work/payments-api', branch: 'td/PAY-412' }} />)
    expect(container.querySelector('.t-key')?.textContent).toBe('PAY-412')
    expect(container.querySelector('.t-eyebrow-rest')?.textContent).toBe('Jira · payments-api · td/PAY-412')
    rerender(<TicketHeader ticket={{ ...base, source: 'manual', key: 'TD-1' }} />)
    expect(container.querySelector('.t-eyebrow-rest')?.textContent).toBe('Manual')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Upgrade the payments SDK')
  })

  it.each(['In Review', 'Done in Jira', 'Not in your open Jira list'])('says what Jira says about the ticket once, in its chip: "%s"', (sourceStatus) => {
    const rest = (): Element => document.querySelector('.t-eyebrow-rest')!
    const { container, rerender } = render(<TicketHeader ticket={{ ...base, sourceStatus, repoPath: '/work/payments-api' }} />)
    expect(container.querySelector('.jira-chip')?.textContent).toBe(`Jira${sourceStatus}`)
    expect([rest().textContent, rest().getAttribute('title')]).toEqual(['Jira · payments-api', 'Jira · payments-api'])
    expect(container.textContent?.split(sourceStatus)).toHaveLength(2)
    rerender(<TicketHeader ticket={{ ...base, source: 'manual', sourceStatus }} />)
    expect(rest().textContent).toBe('Manual')
    expect(container.textContent).not.toContain(sourceStatus)
  })

  it("a 200-char key and 400-char branch don't widen the header", () => {
    const css = document.createElement('style')
    css.textContent = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/dashboard.css'), 'utf8')
    document.head.append(css)
    const { container } = render(<TicketHeader ticket={{ ...base, key: 'K'.repeat(200), branch: 'b'.repeat(400) }} />)
    for (const sel of ['.t-key', '.t-eyebrow-rest']) {
      const style = getComputedStyle(container.querySelector(sel) as Element)
      expect(style.textOverflow).toBe('ellipsis')
      expect(style.whiteSpace).toBe('nowrap')
      expect(style.overflow).toBe('hidden')
    }
    expect(getComputedStyle(container.querySelector('.t-eyebrow') as Element).minWidth).toBe('0px')
    expect(container.querySelector('.t-key')?.getAttribute('title')).toBe('K'.repeat(200))
    // Up to half of the line the key is whole: what stands beside it gives way.
    expect(getComputedStyle(container.querySelector('.t-key') as Element).flexShrink).toBe('0')
    expect(getComputedStyle(container.querySelector('.t-key') as Element).maxWidth).toBe('50%')
  })

  it('shows the description without Jira heading markers', () => {
    render(<TicketHeader ticket={{ ...base, description: '## Context\nThe export job fails.\n### Fix\nRetry it.' }} />)
    expect(document.querySelector('.dash-description-text')?.textContent).toBe('Context\nThe export job fails.\nFix\nRetry it.')
    expect(document.querySelector('.t-cap')?.textContent).toBe('Context The export job fails.')
  })

  it('status chip text per status', () => {
    expect(chipText('working', 0)).toBe('Working')
    expect(chipText('working', 1)).toBe('Working · 1 helper')
    expect(chipText('helpers-running', 2)).toBe('Working · 2 helpers')
    expect(chipText('needs-you', 0)).toBe('Needs you')
    expect(chipText('your-turn', 0)).toBe('Your turn')
    expect(chipText('not-started', 0)).toBe('Not started')
    expect(chipText('ended', 0)).toBe('Ended')
  })

  it.each<[TicketStatus, string]>([
    ['not-started', 'Not started'],
    ['working', 'Working'],
    ['helpers-running', 'Working'],
    ['needs-you', 'Needs you'],
    ['your-turn', 'Your turn'],
    ['ended', 'Ended']
  ])('a row says %s in the words of the header, to be read and to be heard, and Done once it is done', (status, words) => {
    const t: Ticket = { id: 'x', source: 'manual', key: 'TD-1', title: 'Fix it', createdAt: 1, updatedAt: 1, done: false }
    useUi.setState({ tickets: { x: t }, status: { x: status }, running: ['x'], selectedId: null })
    const { rerender } = render(<TicketRow ticket={t} now={2} />)
    const says = (): Array<string | null | undefined> => [document.querySelector('.row-status')?.textContent, document.querySelector('.row-dot')?.getAttribute('aria-label')]
    expect(says()).toEqual([words, `Status: ${words}`])
    rerender(<TicketRow ticket={{ ...t, done: true }} now={2} />)
    expect(says()).toEqual(['Done', 'Status: Done'])
  })

  it('shows the chip for the ticket status, and Start beside it', () => {
    useUi.getState().setTickets([base])
    useUi.setState({ status: { t: 'needs-you' } })
    render(<TicketHeader ticket={base} />)
    expect(screen.getByRole('img', { name: 'Status: Needs you' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy()
  })
})

describe('the header of a Slack ticket', () => {
  const TEXT = '<@U1|sam> the refunds fail.\n\nCan you look?'
  const heading = (): HTMLElement => screen.getByRole('heading', { level: 1 })
  const show = (t: Ticket): HTMLElement => {
    useUi.getState().setTickets([t])
    return render(<TicketHeader ticket={t} />).container
  }
  const started = { sessionId: 's', repoPath: '/work/payments-api', branch: 'slack-1-refunds' }

  describe('not started', () => {
    it.each<[string, Ticket, string]>([
      ['a mention', slackTicket([asks('Jane Doe', TEXT)]), 'Jane Doe in #payments'],
      ['a direct message', directTicket([asks('Jane Doe', TEXT)]), 'Direct message from Jane Doe'],
      ['a ticket from before, without a name', oldSlackTicket(), 'Message in #payments'],
      ['a mention that I answered', slackTicket([asks('Jane Doe', TEXT), mine('on it', SENT + MINUTE)]), 'Jane Doe in #payments'],
      ['a direct message that I answered', directTicket([asks('Jane Doe', TEXT), mine('on it', SENT + MINUTE)]), 'Direct message from Jane Doe'],
      ['two texts without a time', textTicket([['Jane Doe', TEXT], ['Bob Loe', 'and the export job?']]), 'Bob Loe in #payments']
    ])('%s: its title is who and where', (_name, t, title) => {
      show(t)
      expect(heading().textContent).toBe(title)
      // Names can be long too: two lines, and all of it in the tooltip.
      expect(heading().getAttribute('title')).toBe(title)
      expect(heading().className).toBe('t-title two-lines')
    })

    it('leaves the message to the conversation below it, and has neither a caption nor a fold', () => {
      const el = show(slackTicket([asks('Jane Doe', TEXT)], {}, { url: 'https://x.slack.com/archives/C1/p1' }))
      expect(el.textContent).not.toMatch(/the refunds fail|written by others|Slack thread/)
      expect(el.querySelector('.t-cap')).toBeNull()
      expect(screen.getByRole('button', { name: 'Open in Slack' })).toBeTruthy()
    })

    it('a ticket from before shows "@you in" nowhere', () => {
      expect(show(oldSlackTicket()).outerHTML).not.toContain('@you in')
    })
  })

  describe('started', () => {
    it('its title is the preview, at most two lines, and who and where stand above it', () => {
      const el = show(slackTicket([asks('Jane Doe', TEXT)], {}, started))
      expect(heading().textContent).toBe('@sam the refunds fail. Can you look?')
      expect(heading().getAttribute('title')).toBe('@sam the refunds fail. Can you look?')
      expect(heading().classList.contains('two-lines')).toBe(true)
      expect(el.querySelector('.t-eyebrow-rest')?.textContent).toBe('Jane Doe in #payments · payments-api · slack-1-refunds')
      expect(el.querySelector('.t-cap')).toBeNull()
    })

    it('is still named after what was asked once I answered', () => {
      const el = show(slackTicket([asks('Jane Doe', TEXT), mine('looking, thanks', SENT + MINUTE)], {}, started))
      expect(heading().textContent).toBe('@sam the refunds fail. Can you look?')
      expect(el.querySelector('.t-eyebrow-rest')?.textContent).toMatch(/^Jane Doe in #payments · /)
      expect(el.textContent).not.toContain('looking, thanks')
    })

    it('folds the conversation as "Slack thread (6)", and opens it in the header', () => {
      const six = Array.from({ length: 6 }, (_, i) => asks('Jane Doe', `message ${i}`, SENT + i * MINUTE))
      const el = show(slackTicket(six, {}, started))
      const fold = screen.getByRole('button', { name: 'Slack thread (6)' })
      expect(fold.getAttribute('aria-expanded')).toBe('false')
      expect(screen.queryByRole('region', { name: 'Slack conversation' })).toBeNull()
      fireEvent.click(fold)
      expect(fold.getAttribute('aria-expanded')).toBe('true')
      const area = screen.getByRole('region', { name: 'Slack conversation' })
      expect(fold.getAttribute('aria-controls')).toBe(area.id)
      expect(area.closest('.t-head')).toBe(el.querySelector('.t-head'))
      expect(within(area).getAllByRole('listitem')).toHaveLength(6)
      fireEvent.click(fold)
      expect(screen.queryByRole('region', { name: 'Slack conversation' })).toBeNull()
    })

    it('a ticket from before shows "@you in" nowhere either', () => {
      const el = show(oldSlackTicket(started))
      expect(heading().textContent).toBe('can you check why the refunds fail? It began after the last release.')
      expect(el.querySelector('.t-eyebrow-rest')?.textContent).toBe('Message in #payments · payments-api · slack-1-refunds')
      expect(el.outerHTML).not.toContain('@you in')
    })
  })

  it.each([['not started', {}], ['started', started]])('%s: what looks like HTML in a name is the text it is', (_name, over) => {
    const el = show(slackTicket([asks('<b>Jane</b>', '<img src=x onerror=alert(1)>')], {}, over))
    expect(el.textContent).toContain('<b>Jane</b> in #payments')
    expect(el.querySelector('img, b, a')).toBeNull()
  })

  it('a Jira ticket keeps its caption and its label', () => {
    const el = show({ ...base, description: 'The export job fails. Retry it.' })
    expect(el.querySelector('.t-cap')?.textContent).toBe('The export job fails.')
    expect(screen.getByText('Jira description (written by others)')).toBeTruthy()
    expect(heading().className).toBe('t-title')
  })
})

describe('what still runs, beside the status', () => {
  const s = { sessionId: 's' }
  const HOUR = 3_600_000
  const prompt = (at: number): TdEvent => ({ kind: 'prompt', at, ...s, text: 'go', fromHelper: false })
  const live: Ticket = { ...base, sessionId: 's' }
  /** A started ticket with these events; its status is worked out from them, as the store does. */
  function load(events: TdEvent[], running = true): void {
    useUi.getState().setTickets([live])
    useUi.setState({ events: { t: events }, status: { t: deriveStatus(events) }, running: running ? ['t'] : [] })
    render(<TicketHeader ticket={live} />)
  }
  const chip = (): string | null => screen.getByRole('img', { name: /^Status:/ }).getAttribute('aria-label')
  const note = (): string | undefined => document.querySelector('.t-background')?.textContent ?? undefined

  it('after quitting the app with a helper running, and Resume the next day, the header counts no helper from the old process', () => {
    load([
      { kind: 'session-launched', at: 0, ...s, mode: 'new' },
      prompt(1),
      { kind: 'tool-start', at: 2, ...s, toolUseId: 'u-a', tool: 'Agent', input: { description: 'Job a', subagent_type: 'Explore', prompt: 'p' } },
      { kind: 'tool-end', at: 3, ...s, toolUseId: 'u-a', tool: 'Agent', launchedAgentId: 'a' },
      { kind: 'tool-start', at: 9, ...s, toolUseId: 'r9', tool: 'Read', input: { file_path: '/src/f.ts' }, agentId: 'a', agentType: 'Explore' },
      { kind: 'session-launched', at: 20 * HOUR, ...s, mode: 'resume' },
      prompt(20 * HOUR + 1)
    ])
    expect(chip()).toBe('Status: Working')
  })

  const shell = (id: string): BackgroundTask => ({ id, type: 'shell', status: 'running', description: 'npm run dev' })
  const stopped = (...tasks: BackgroundTask[]): TdEvent[] => [prompt(1), { kind: 'turn-stop', at: 2, ...s, backgroundTasks: tasks }]

  it.each<[string, BackgroundTask[], string | undefined]>([
    ['no command', [], undefined],
    ['one command', [shell('b1')], '1 command running in the background'],
    ['two commands', [shell('b1'), { ...shell('b2'), type: 'monitor' }], '2 commands running in the background']
  ])('your turn with %s left running', (_name, tasks, text) => {
    load(stopped(...tasks))
    expect(chip()).toBe('Status: Your turn')
    expect(note()).toBe(text)
  })

  it('says it beside the helpers the last Stop left running too', () => {
    load(stopped(shell('b1'), { id: 'a', type: 'subagent', status: 'running' }))
    expect(chip()).toBe('Status: Working')
    expect(note()).toBe('1 command running in the background')
  })

  it('says nothing during a turn, which may stop the command, nor after one that ended without a Stop, nor once the process is gone', () => {
    load([...stopped(shell('b1')), prompt(3)])
    expect(note()).toBeUndefined()
    cleanup()
    load([...stopped(shell('b1')), prompt(3), { kind: 'interrupt', at: 4, ...s }])
    expect(chip()).toBe('Status: Your turn')
    expect(note()).toBeUndefined()
    cleanup()
    load(stopped(shell('b1')), false)
    expect(chip()).toBe('Status: Ended')
    expect(note()).toBeUndefined()
  })
})

describe('how long the turn has run', () => {
  const s = { sessionId: 's' }
  const START = 1_700_000_000_000
  const SECOND = 1000
  const live: Ticket = { ...base, sessionId: 's' }
  const prompt: TdEvent = { kind: 'prompt', at: START, ...s, text: 'go', fromHelper: false }
  const tool: TdEvent = { kind: 'tool-start', at: START + 1, ...s, toolUseId: 'b', tool: 'Bash', input: { command: 'ls' } }
  const ask: TdEvent = { kind: 'permission-request', at: START + 2, ...s, tool: 'Bash', input: { command: 'ls' } }
  const launch = (id: string): TdEvent[] => [
    { kind: 'tool-start', at: START + 1, ...s, toolUseId: `u-${id}`, tool: 'Agent', input: { subagent_type: 'Explore' } },
    { kind: 'tool-end', at: START + 2, ...s, toolUseId: `u-${id}`, tool: 'Agent', launchedAgentId: id }
  ]
  let visibility: DocumentVisibilityState = 'visible'

  function show(events: TdEvent[], ms: number, running = true): void {
    vi.setSystemTime(START + ms)
    useUi.getState().setTickets([live])
    useUi.setState({ events: { t: events }, status: { t: deriveStatus(events) }, running: running ? ['t'] : [] })
    render(<TicketHeader ticket={live} />)
  }
  const chip = (): HTMLElement => screen.getByRole('img', { name: /^Status:/ })
  const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
  const look = (state: DocumentVisibilityState): void =>
    act(() => {
      visibility = state
      document.dispatchEvent(new Event('visibilitychange'))
    })

  beforeEach(() => {
    vi.useFakeTimers()
    visibility = 'visible'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  })
  afterEach(() => {
    vi.useRealTimers()
    Reflect.deleteProperty(document, 'visibilityState')
  })

  it.each([
    [0, '0:00'],
    [9 * SECOND + 999, '0:09'],
    [252 * SECOND, '4:12'],
    [3599 * SECOND, '59:59'],
    [3600 * SECOND, '1:00:00'],
    [3727 * SECOND, '1:02:07'],
    [100 * 3600 * SECOND, '100:00:00'],
    [-5 * SECOND, '0:00']
  ])('%i ms reads %s', (ms, text) => {
    expect(stopwatch(ms)).toBe(text)
  })

  it('stands in the chip after what works', () => {
    show([prompt, tool], 252 * SECOND)
    expect(chip().textContent).toBe('Working · 4:12')
    cleanup()
    show([prompt, ...launch('a'), ...launch('b'), ...launch('c')], 3727 * SECOND)
    expect(chip().textContent).toBe('Working · 3 helpers · 1:02:07')
  })

  it('counts from the first event of work that starts without a prompt, not from an earlier turn', () => {
    const esc: TdEvent = { kind: 'interrupt', at: START + 3, ...s }
    const helper: TdEvent = { kind: 'tool-start', at: START + 200 * SECOND, ...s, toolUseId: 'r', tool: 'Read', input: {}, agentId: 'a', agentType: 'Explore' }
    show([prompt, ...launch('a'), esc, helper], 252 * SECOND)
    expect(chip().textContent).toBe('Working · 1 helper · 0:52')
  })

  it('goes on while only helpers run after the turn', () => {
    show([prompt, ...launch('a'), { kind: 'turn-stop', at: START + 60 * SECOND, ...s, backgroundTasks: [{ id: 'a', type: 'subagent', status: 'running' }] }], 252 * SECOND)
    expect(chip().textContent).toBe('Working · 1 helper · 4:12')
  })

  it('ticks once a second, and nothing but the time renders for it', () => {
    show([prompt, tool], 252 * SECOND)
    const before = headerRenders.count
    const changed: Node[] = []
    const watch = new MutationObserver((records) => changed.push(...records.map((r) => r.target)))
    watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
    for (const time of ['4:13', '4:14', '4:15', '4:16', '4:17']) {
      pass(SECOND)
      expect(chip().textContent).toBe(`Working · ${time}`)
    }
    changed.push(...watch.takeRecords().map((r) => r.target))
    watch.disconnect()
    expect(changed).toHaveLength(5)
    const time = document.querySelector('.t-chip-time')
    expect(changed.every((n) => time?.contains(n))).toBe(true)
    expect(headerRenders.count).toBe(before)
  })

  it('is not read out: neither the spoken status has it, nor does a live region', () => {
    show([prompt, tool], 252 * SECOND)
    pass(3 * SECOND)
    expect(chip().getAttribute('aria-label')).toBe('Status: Working')
    expect(document.querySelector('.t-chip-time')?.closest('[aria-live], [role="status"], [role="timer"], [role="alert"]')).toBeNull()
  })

  it('stands still while the window is hidden, and is right at once when it comes back', () => {
    show([prompt, tool], 252 * SECOND)
    pass(SECOND)
    look('hidden')
    expect(vi.getTimerCount()).toBe(0)
    pass(600 * SECOND + 300)
    expect(chip().textContent).toBe('Working · 4:13')
    look('visible')
    expect(chip().textContent).toBe('Working · 14:13')
    pass(SECOND)
    expect(chip().textContent).toBe('Working · 14:14')
  })

  it.each<[string, TdEvent[], boolean, string]>([
    ['a question is open', [prompt, tool, ask], true, 'Needs you'],
    ['the turn is over', [prompt, tool, { kind: 'turn-stop', at: START + 3, ...s, backgroundTasks: [] }], true, 'Your turn'],
    ['the process is gone', [prompt, tool], false, 'Ended']
  ])('has no time, and no timer runs, when %s', (_name, events, running, text) => {
    show(events, 252 * SECOND, running)
    expect(chip().textContent).toBe(text)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('has digits of one width, so that nothing beside it moves', () => {
    const css = document.createElement('style')
    css.textContent = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/dashboard.css'), 'utf8')
    document.head.append(css)
    show([prompt, tool], 252 * SECOND)
    expect(getComputedStyle(document.querySelector('.t-chip-time') as Element).fontVariantNumeric).toBe('tabular-nums')
  })
})

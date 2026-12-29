// Joining as somebody uses it in the list: the sign on a row and the others under it, "Join with …" by keyboard and pointer, "Undo" and "Separate".
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { Notice } from '@shared/alerts'
import { fileOf } from '@shared/joined'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import type { Busy, Worked } from '@shared/whoLeads'
import { setApi } from '../../src/renderer/src/api'
import { listenForNotices, noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { createDemoJoined } from '../../src/renderer/src/preview/demoJoined'
import { useUi } from '../../src/renderer/src/store'
import { joinTickets, resetJoined } from '../../src/renderer/src/tickets/joinTickets'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { asks, mine, MINUTE, SENT, slackLink, slackTicket, tsAt } from '../shared/slackTickets'
import { keyDown } from './input'

const S = '11111111-1111-4111-8111-111111111111'
const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Refunds ${n}`, createdAt: n, updatedAt: n, done: false, ...over })
/** Answered, so that only what a test wants waits. */
const slack = (n: number, over: Partial<Ticket> = {}): Ticket =>
  slackTicket([asks('Ann Poe', `Ask ${n}`), mine('done', SENT + MINUTE)], { channelId: `C0CHAN0${n}`, permalink: slackLink(SENT, `C0CHAN0${n}`) }, { id: `slack-${n}`, key: `SLACK-${n}`, createdAt: 10 + n, updatedAt: n, ...over })

const joined = { join: vi.fn(), separate: vi.fn(), undo: vi.fn(), look: vi.fn(), keepBoth: vi.fn() }
const files = (): Ticket[] => Object.values({ ...useUi.getState().merged, ...Object.fromEntries(Object.entries(useUi.getState().tickets).map(([id, t]) => [id, fileOf(t)])) })
function open(tickets: Ticket[], running: string[] = []): void {
  const ui = useUi.getState()
  const main = createDemoJoined({ all: files, isRunning: (id) => running.includes(id), save: (t) => (useUi.getState().upsertTicket(t), t) })
  joined.join.mockImplementation(main.join)
  joined.separate.mockImplementation(main.separate)
  joined.undo.mockImplementation(main.undo)
  joined.keepBoth.mockImplementation(main.keepBoth)
  setApi({ joined } as unknown as TdApi)
  ui.setTickets(tickets)
  ui.setRunning(running)
  ui.setMentionsOpen(true)
  render(<TicketList onNew={() => undefined} />)
}
const li = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-row-id="${id}"]`)!
const row = (id: string): HTMLElement => li(id).querySelector<HTMLElement>('.ticket-main')!
const rowIds = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-row-id]')].map((r) => r.dataset['rowId']!)
const settle = (): Promise<void> => act(async () => undefined)
const field = (): HTMLInputElement => screen.getByRole('combobox')
const options = (): string[] => screen.queryAllByRole('option').map((o) => o.querySelector('.move-key')?.textContent ?? '')
const type = (text: string): void => void fireEvent.change(field(), { target: { value: text } })
const says = (): string => screen.getByTestId('who-leads').textContent!
const joinButton = (): HTMLButtonElement => screen.getByRole('button', { name: 'Join' })
function openJoin(id: string): void {
  row(id).focus()
  fireEvent.contextMenu(row(id))
  fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /^Join with …/ }))
}

beforeEach(() => {
  localStorage.clear()
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
  act(resetJoined)
  for (const fn of Object.values(joined)) fn.mockReset()
  Element.prototype.scrollIntoView = vi.fn() as typeof Element.prototype.scrollIntoView
})
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('the row of a lead', () => {
  it('has a small sign with how many are joined, and a press on it shows them, each with "Separate"', () => {
    open([jira(1), slack(2, { joinedTo: 'SHOP-1' }), slack(3, { joinedTo: 'SHOP-1' }), jira(5)])
    expect(rowIds()).toEqual(['SHOP-5', 'SHOP-1'])
    const sign = within(li('SHOP-1')).getByRole('button', { name: '2 joined tickets: SLACK-2 and SLACK-3' })
    expect([sign.textContent, sign.getAttribute('aria-expanded')]).toEqual(['+2', 'false'])
    expect(within(li('SHOP-5')).queryByRole('button', { name: /joined/ })).toBeNull()
    fireEvent.click(sign)
    const list = within(li('SHOP-1')).getByRole('list', { name: 'Joined to SHOP-1' })
    expect(within(list).getAllByRole('listitem').map((x) => x.querySelector('.other-key')!.textContent)).toEqual(['SLACK-2', 'SLACK-3'])
    expect(within(list).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Separate SLACK-2', 'Separate SLACK-3'])
    expect(useUi.getState().selectedId).toBeNull()
    fireEvent.click(sign)
    expect(within(li('SHOP-1')).queryByRole('list')).toBeNull()
  })

  it('says it when one of them waits, and which one', () => {
    open([jira(1), slack(2, { joinedTo: 'SHOP-1', slack: slackTicket([asks('Ann Poe', 'And now?')], { channelId: 'C0CHAN02' }).slack! })])
    expect(within(row('SHOP-1')).getByRole('img', { name: 'Waiting on your reply in Slack' })).toBeTruthy()
    fireEvent.click(within(li('SHOP-1')).getByRole('button', { name: /joined ticket/ }))
    expect(within(li('SHOP-1')).getByRole('listitem').textContent).toContain('Waiting on your reply')
  })

  it('is one stop for the keyboard, and its sign is reached with Tab from there', () => {
    open([jira(9), jira(1), slack(2, { joinedTo: 'SHOP-1' })])
    const sign = (): HTMLElement => within(li('SHOP-1')).getByRole('button', { name: /joined ticket/ })
    expect([rowIds()[0], sign().tabIndex]).toEqual(['SHOP-9', -1])
    row('SHOP-9').focus()
    keyDown('ArrowDown')
    expect([document.activeElement, sign().tabIndex]).toEqual([row('SHOP-1'), 0])
  })

  it('under a filter that the lead itself does not pass it says why it is there', () => {
    open([jira(1), slack(2, { joinedTo: 'SHOP-1' }), slack(3), jira(5)])
    act(() => useUi.getState().setSourceFilter('slack'))
    expect(rowIds()).toEqual(['SHOP-1', 'slack-3'])
    expect(li('SHOP-1').querySelector('.row-why')!.textContent).toBe('With SLACK-2 from Slack')
    act(() => useUi.getState().setSourceFilter('jira'))
    expect(rowIds()).toEqual(['SHOP-5', 'SHOP-1'])
    expect(document.querySelector('.row-why')).toBeNull()
  })
})

describe('the row says', () => {
  it('under the filter for a repo that the lead is not of, for whom it stands there', () => {
    open([jira(1, { repoPath: '/r/shop' }), slack(2, { joinedTo: 'SHOP-1', repoPath: '/r/tax' }), jira(5, { repoPath: '/r/tax' })])
    act(() => useUi.setState({ settings: { ...defaultSettings, repos: [{ path: '/r/shop' }, { path: '/r/tax' }] as never }, repoFilter: '/r/tax' }))
    expect([rowIds(), li('SHOP-1').querySelector('.row-why')?.textContent, li('SHOP-5').querySelector('.row-why')]).toEqual([['SHOP-5', 'SHOP-1'], 'With SLACK-2 in tax', null])
  })

  it('that a note may have gone out, of whichever of them it is', () => {
    const note = { at: 5, how: 'send' as const, text: 'x', isOpen: true as const }
    open([jira(1), slack(2, { joinedTo: 'SHOP-1', source: 'manual', note }), jira(5, { note }), jira(6, { note: { ...note, isRead: true } })])
    expect(['SHOP-1', 'SHOP-5', 'SHOP-6'].map((id) => li(id).querySelector('.row-why')?.textContent)).toEqual(['SLACK-2: Your note may be in Slack already', 'Your note may be in Slack already', undefined])
  })
})

describe('"Join with …"', () => {
  it('finds a ticket by its words, says before the press who will lead and why, and joins', async () => {
    open([jira(1), slack(2), slack(3)])
    openJoin('slack-2')
    expect([document.activeElement, options()]).toEqual([field(), ['SLACK-3', 'SHOP-1']])
    type('refunds')
    expect(options()).toEqual(['SHOP-1'])
    expect(says()).toBe('SHOP-1 leads, as it is the one from Jira. SLACK-2 goes into its row and onto its page.')
    expect(joined.join).not.toHaveBeenCalled()
    keyDown('Enter')
    await settle()
    expect(joined.join.mock.calls).toEqual([['slack-2', 'SHOP-1', 'SHOP-1', []]])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(rowIds()).toEqual(['SHOP-1', 'slack-3'])
    // The row that has the ticket now has the keyboard.
    expect(document.activeElement).toBe(row('SHOP-1'))
  })

  it('nothing is chosen when it opens, and Enter does nothing until a word, an arrow or a press has chosen one', () => {
    open([jira(1), slack(2), slack(3)])
    openJoin('SHOP-1')
    const chosen = (): Array<string | null> => screen.getAllByRole('option').map((o) => o.getAttribute('aria-selected'))
    expect([chosen(), field().getAttribute('aria-activedescendant'), says(), joinButton().disabled]).toEqual([['false', 'false'], null, '', true])
    keyDown('Enter')
    expect(joined.join).not.toHaveBeenCalled()
    keyDown('ArrowUp')
    expect(chosen()).toEqual(['false', 'true'])
    type('ask 2')
    expect([options(), chosen(), joinButton().disabled]).toEqual([['SLACK-2'], ['true'], false])
    type('')
    expect([chosen(), joinButton().disabled]).toEqual([['false', 'false'], true])
    keyDown('ArrowDown')
    expect([chosen(), joinButton().disabled]).toEqual([['true', 'false'], false])
  })

  it('says in which folder of the list the row will stand, only when that is another one for one of them', () => {
    const own = [{ id: 'own-1', name: 'Checkout', madeAt: 1, conversations: [] }]
    const parent = { key: 'SHOP-100', title: 'Refunds in the shop' }
    open([jira(1, { inFolder: 'own-1' }), slack(2), slack(3, { inFolder: 'own-1' }), jira(4), jira(5, { parent }), jira(6, { parent })])
    act(() => useUi.setState({ ownFolders: own }))
    const words = (id: string, other: string): string | undefined => {
      openJoin(id)
      type(other)
      const said = says().match(/The row stands[^.]*\./)?.[0]
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      return said
    }
    expect(words('SHOP-1', 'SLACK-2')).toBe('The row stands in the folder Checkout from then on.')
    expect(words('SHOP-1', 'SLACK-3')).toBeUndefined()
    expect(words('SLACK-3'.toLowerCase(), 'SHOP-4')).toBe('The row stands in no folder from then on.')
    expect(words('slack-2', 'SHOP-5')).toBe('The row stands in the folder Refunds in the shop from then on.')
    expect(words('SHOP-5', 'SHOP-6')).toBeUndefined()
  })

  it('says it when more than one of them has a folder on the disk, as one of the two goes out of sight', () => {
    open([jira(1), slack(2, { worktreePath: '/w/2' }), slack(3, { worktreePath: '/w/3' })])
    openJoin('slack-3')
    type('SLACK-2')
    expect(says()).toBe('SLACK-2 leads, as it is the oldest that has a folder. SLACK-3 goes into its row and onto its page. The folder of SLACK-3 stays on the disk, and is out of sight until you press "Separate".')
  })

  it('by the pointer a press on a ticket only chooses it, and "Join" joins', async () => {
    open([slack(2), slack(3), slack(4)])
    openJoin('slack-4')
    fireEvent.click(screen.getAllByRole('option')[1]!)
    expect(joined.join).not.toHaveBeenCalled()
    expect(says()).toBe('SLACK-2 leads, as it is the oldest. SLACK-4 goes into its row and onto its page.')
    fireEvent.click(joinButton())
    await settle()
    expect(rowIds()).toEqual(['slack-3', 'slack-2'])
  })

  it('names all that go along, and offers a joined one by its lead', () => {
    open([jira(1), slack(2, { joinedTo: 'SHOP-1' }), slack(3), slack(4, { joinedTo: 'slack-3' })])
    openJoin('slack-3')
    type('slack-2')
    expect(options()).toEqual(['SHOP-1'])
    expect(screen.getByRole('option').textContent).toContain('SLACK-2 is joined to it')
    expect(says()).toBe('SHOP-1 leads, as it is the one from Jira. SLACK-3 and SLACK-4 go into its row and onto its page.')
  })

  describe('with a session in both', () => {
    const own = (ticketId: string, over: Partial<Worked> = {}): Worked => ({ ticketId, folder: 'own', files: 0, commits: 0, unpushed: 0, ...over })
    const both = async (worked: Worked[], running: string[] = []): Promise<void> => {
      open([jira(1, { sessionId: S }), slack(2, { sessionId: S })], running)
      joined.look.mockResolvedValue(worked)
      openJoin('SHOP-1')
      keyDown('ArrowDown')
      await act(async () => undefined)
    }
    const question = (): HTMLElement => screen.getByRole('group', { name: 'Claude has worked in both. Who goes on?' })
    const radio = (key: string): HTMLInputElement => within(question()).getByRole('radio', { name: new RegExp(key) })

    it('asks who goes on, marks the one with work of its own, says what each has and what becomes of the other', async () => {
      await both([own('SHOP-1', { lastAt: 9 }), own('slack-2', { files: 3, commits: 2, unpushed: 2, lastAt: 5 })])
      expect([radio('SHOP-1').checked, radio('SLACK-2').checked]).toEqual([false, true])
      expect(question().textContent).toContain('2 commits not pushed, 3 changed files')
      expect(question().textContent).toContain('SHOP-1 hands over what it knows, and its session is paused. Its folder and its branch stay.')
      expect(says()).toContain('SLACK-2 leads, as it goes on.')
      fireEvent.click(radio('SHOP-1'))
      expect(question().textContent).toContain('2 commits and 3 changed files of SLACK-2 are only in its folder. They stay there. The app merges nothing.')
      await act(async () => void fireEvent.click(joinButton()))
      expect(joined.join).toHaveBeenCalledExactlyOnceWith('SHOP-1', 'slack-2', 'SHOP-1', [], { pauses: ['slack-2'], endsNow: [] })
    })

    it('waits for what main finds, and for the word of the user where a session is at work', async () => {
      let found: (w: Worked[]) => void = () => undefined
      open([jira(1, { sessionId: S }), slack(2, { sessionId: S })], ['slack-2'])
      joined.look.mockReturnValue(new Promise((resolve) => (found = resolve)))
      openJoin('SHOP-1')
      keyDown('ArrowDown')
      expect(joinButton().disabled).toBe(true)
      keyDown('Enter')
      await act(async () => found([own('SHOP-1', { files: 1 }), own('slack-2', { busy: ['works'] })]))
      expect(question().textContent).toContain('SLACK-2 is working. Wait for its turn, or end it now.')
      expect(joinButton().disabled).toBe(true)
      expect(joined.join).not.toHaveBeenCalled()
      fireEvent.click(within(question()).getByRole('checkbox', { name: 'End the session of SLACK-2 now' }))
      expect(joinButton().disabled).toBe(false)
      await act(async () => void fireEvent.click(joinButton()))
      expect(joined.join).toHaveBeenCalledExactlyOnceWith('SHOP-1', 'slack-2', 'SHOP-1', [], { pauses: ['slack-2'], endsNow: [{ id: 'slack-2', busy: ['works'] }] })
    })

    /** Something has changed, so main is asked again. */
    const lookAgain = async (worked: Worked[]): Promise<void> => {
      joined.look.mockResolvedValue(worked)
      await act(async () => useUi.getState().setRunning([...useUi.getState().running!].reverse()))
      await act(async () => undefined)
    }

    it('the mark stays with the first look: only a press of the user takes another one, and a line says what is new', async () => {
      await both([own('SHOP-1', { lastAt: 9 }), own('slack-2', { lastAt: 5, busy: ['works'] })], ['SHOP-1', 'slack-2'])
      expect([radio('SHOP-1').checked, joinButton().disabled]).toEqual([true, true])
      // The turn of SLACK-2, for which the user was told to wait, ends: it is the one used last now.
      await lookAgain([own('SHOP-1', { lastAt: 9 }), own('slack-2', { lastAt: 20 })])
      expect([radio('SHOP-1').checked, joinButton().disabled]).toEqual([true, false])
      expect(question().textContent).toContain('SLACK-2 was used last by now.')
      await lookAgain([own('SHOP-1', { lastAt: 9 }), own('slack-2', { lastAt: 20, files: 1 })])
      expect(question().textContent).toContain('SLACK-2 has work by now that is only in its folder.')
      // Once the user has said it, nothing is new about that.
      fireEvent.click(radio('SLACK-2'))
      fireEvent.click(radio('SHOP-1'))
      expect(question().textContent).not.toContain('by now')
      await act(async () => void fireEvent.click(joinButton()))
      expect(joined.join).toHaveBeenCalledExactlyOnceWith('SHOP-1', 'slack-2', 'SHOP-1', [], { pauses: ['slack-2'], endsNow: [] })
    })

    it('the word for a session at work is none for a question that comes later, and a command that runs needs one too', async () => {
      const its = (...busy: Busy[]): Worked[] => [own('SHOP-1', { files: 1 }), own('slack-2', busy.length > 0 ? { busy } : {})]
      const tick = (): HTMLInputElement | null => within(question()).queryByRole('checkbox')
      await both(its('works'), ['SHOP-1', 'slack-2'])
      fireEvent.click(tick()!)
      expect(joinButton().disabled).toBe(false)
      await lookAgain(its())
      expect([tick(), joinButton().disabled]).toEqual([null, false])
      for (const later of ['asks', 'works'] as const) {
        await lookAgain(its(later))
        expect([tick()?.checked, joinButton().disabled]).toEqual([false, true])
      }
      fireEvent.click(tick()!)
      await lookAgain(its('works', { runs: ['npm run dev'] }))
      expect([tick()?.checked, joinButton().disabled]).toEqual([false, true])
      expect(question().textContent).toContain('SLACK-2 is working. Wait for its turn, or end it now.SLACK-2 has a command running (npm run dev). It ends with the session.')
      fireEvent.click(tick()!)
      await act(async () => void fireEvent.click(joinButton()))
      expect(joined.join).toHaveBeenCalledExactlyOnceWith('SHOP-1', 'slack-2', 'SHOP-1', [], { pauses: ['slack-2'], endsNow: [{ id: 'slack-2', busy: ['works', { runs: ['npm run dev'] }] }] })
    })

    it('one of which main says nothing keeps all from being joined', async () => {
      await both([own('SHOP-1', { files: 1 })])
      expect(question().textContent).toContain('What SLACK-2 has could not be read, so nothing can be joined now.')
      fireEvent.click(radio('SHOP-1'))
      expect(joinButton().disabled).toBe(true)
      await lookAgain([own('SHOP-1', { files: 1 }), own('slack-2')])
      expect(joinButton().disabled).toBe(false)
    })

    it('"Keep both" pauses and joins nothing, also while one of them is at work, and is offered only for two with a session', async () => {
      await both([own('SHOP-1', { files: 1 }), own('slack-2', { busy: ['works'] })], ['slack-2'])
      expect(joinButton().disabled).toBe(true)
      await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Keep both' })))
      expect([joined.keepBoth.mock.calls, joined.join.mock.calls]).toEqual([[[['SHOP-1', 'slack-2']]], []])
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(rowIds()).toHaveLength(2)
      cleanup()
      open([jira(5, { sessionId: S }), slack(6)])
      openJoin('SHOP-5')
      keyDown('ArrowDown')
      expect(says()).toContain('SHOP-5 leads')
      expect(screen.queryByRole('button', { name: 'Keep both' })).toBeNull()
    })

    it('one that is starting can only be waited for, and what could not be read joins nothing', async () => {
      await both([own('SHOP-1', { files: 1 }), own('slack-2', { busy: ['starting'] })], ['slack-2'])
      expect(within(question()).queryByRole('checkbox')).toBeNull()
      expect(joinButton().disabled).toBe(true)
      cleanup()
      open([jira(1, { sessionId: S }), slack(2, { sessionId: S })])
      joined.look.mockRejectedValue(new Error('no answer'))
      openJoin('SHOP-1')
      keyDown('ArrowDown')
      await act(async () => undefined)
      expect(question().textContent).toContain('What they have could not be read')
      fireEvent.click(radio('SHOP-1'))
      expect(joinButton().disabled).toBe(true)
    })

    it('what has come between the look and the press is looked at again, so the way to go on stands there', async () => {
      await both([own('SHOP-1', { files: 1 }), own('slack-2')], ['slack-2'])
      joined.join.mockResolvedValueOnce({ refused: 'There may be text in the prompt of SLACK-2 that was not sent. Nothing was joined.' })
      joined.look.mockResolvedValue([own('SHOP-1', { files: 1 }), own('slack-2', { busy: ['text'] })])
      expect(within(question()).queryByRole('checkbox')).toBeNull()
      await act(async () => void fireEvent.click(joinButton()))
      expect(within(question()).getByRole('checkbox', { name: 'End the session of SLACK-2 now' })).toBeTruthy()
    })

    it('"Undo" says that the session was ended, and how it goes on', async () => {
      await both([own('SHOP-1', { files: 1 }), own('slack-2')], ['SHOP-1', 'slack-2'])
      await act(async () => void fireEvent.click(joinButton()))
      expect(document.body.textContent).toContain('The session of SLACK-2 is paused.')
      joined.undo.mockResolvedValue({ ok: true, ended: ['SLACK-2'] })
      await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Undo/ })))
      expect(document.body.textContent).toContain('Taken back. The session of SLACK-2 was ended: Resume goes on with it.')
    })
  })

  it('what main refuses is said, and the dialog stays', async () => {
    open([jira(1), slack(2)])
    joined.join.mockResolvedValue({ refused: 'SLACK-2 leads, as it has the session. That is new, so nothing was joined. Look again, then press Join.' })
    openJoin('SHOP-1')
    keyDown('ArrowDown')
    fireEvent.click(joinButton())
    await settle()
    expect(screen.getByRole('alert').textContent).toContain('nothing was joined')
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('there is nothing to find: it says so, and Enter does nothing', () => {
    open([jira(1), slack(2)])
    openJoin('SHOP-1')
    type('nothing like this')
    expect([options(), screen.getByText('No other ticket has these words.')]).toEqual([[], expect.anything()])
    keyDown('Enter')
    expect([joinButton().disabled, joined.join.mock.calls]).toEqual([true, []])
  })

  it('a key that is still down from the menu joins nothing', () => {
    open([jira(1), slack(2)])
    openJoin('SHOP-1')
    keyDown('ArrowDown')
    fireEvent.keyDown(field(), { key: 'Enter', repeat: true })
    expect(joined.join).not.toHaveBeenCalled()
  })

  it('done tickets come last', () => {
    open([jira(1, { done: true }), slack(2), jira(3)])
    openJoin('slack-2')
    expect(options()).toEqual(['SHOP-3', 'SHOP-1'])
    expect(screen.getAllByRole('option')[1]!.textContent).toContain('Done')
  })
})

describe('the way back', () => {
  const join = async (): Promise<void> => {
    openJoin('slack-2')
    type('SHOP-1')
    keyDown('Enter')
    await settle()
  }

  it('a line over the list has "Undo" right after a join, and both are as they were', async () => {
    open([jira(1), slack(2), jira(5)])
    const before = files()
    await join()
    const line = screen.getByText('SLACK-2 is joined to SHOP-1.')
    expect(line.getAttribute('role')).toBe('status')
    fireEvent.click(screen.getByRole('button', { name: 'Undo: SLACK-2 is by itself again' }))
    await settle()
    expect(files().sort((a, b) => a.id.localeCompare(b.id))).toEqual(before.sort((a, b) => a.id.localeCompare(b.id)))
    expect(screen.queryByText('SLACK-2 is joined to SHOP-1.')).toBeNull()
    expect(rowIds()).toContain('slack-2')
  })

  it('says what stands in Claude\'s prompt: what was written there, or of a ticket without a thread its description', async () => {
    open([jira(1, { sessionId: S }), slack(2), jira(5)], ['SHOP-1'])
    const said = async (id: string): Promise<string> => {
      await act(async () => void (await joinTickets(id, 'SHOP-1', jira(1), [useUi.getState().tickets[id]!])))
      return document.querySelector('.folder-news [role="status"]')!.textContent!
    }
    expect(await said('slack-2')).toBe('SLACK-2 is joined to SHOP-1. What was written there stands in Claude’s prompt: send it there.')
    expect(await said('SHOP-5')).toBe('SHOP-5 is joined to SHOP-1. Its description stands in Claude’s prompt: send it there.')
  })

  it('a join that failed half way says what is still joined, with "Undo" for that, which stays when it fails too', async () => {
    open([jira(1), slack(2), slack(3, { joinedTo: 'SHOP-1' })])
    const words = 'A file could not be written, so not all of these were joined. SLACK-3 is still joined to SHOP-1. “Undo” takes that back.'
    joined.join.mockResolvedValue({ refused: words, still: { lead: 'SHOP-1', n: 4, ids: ['slack-3'] } })
    await act(async () => void (await joinTickets('SHOP-1', 'slack-2', jira(1), [slack(2)], ['slack-3'])))
    const undo = (): HTMLElement => screen.getByRole('button', { name: 'Undo: SLACK-3 is by itself again' })
    expect(screen.getByText(words).getAttribute('role')).toBe('status')
    const again = 'A file could not be written. SLACK-3 is still joined to SHOP-1. “Undo” takes that back.'
    joined.undo.mockResolvedValue({ refused: again, still: { lead: 'SHOP-1', n: 4, ids: ['slack-3'] } })
    fireEvent.click(undo())
    await settle()
    expect(joined.undo).toHaveBeenCalledWith(4)
    expect([screen.getByText(again).getAttribute('role'), undo()]).toEqual(['status', expect.anything()])
    joined.undo.mockResolvedValue({ ok: true })
    fireEvent.click(undo())
    await settle()
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull()
  })

  it('"Undo" says it when the text for Claude may still stand in its prompt, until that is put away', async () => {
    open([jira(1, { sessionId: S }), slack(2)], ['SHOP-1'])
    await join()
    fireEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    await settle()
    const words = 'Taken back. The text for Claude still stands in its prompt: delete it there if you do not want it.'
    expect([screen.getByText(words).getAttribute('role'), screen.queryByRole('button', { name: /^Undo/ })]).toEqual(['status', null])
    fireEvent.click(screen.getByRole('button', { name: 'Put this line away' }))
    expect(screen.queryByText(words)).toBeNull()
  })

  it('in a narrow window "Undo" is there too, and the row says to a screen reader who is joined', async () => {
    vi.stubGlobal('matchMedia', (media: string) => ({ matches: true, media, addEventListener: () => undefined, removeEventListener: () => undefined }))
    open([jira(1), slack(2), slack(3, { joinedTo: 'SHOP-1' })])
    await act(async () => void (await joinTickets('slack-2', 'SHOP-1', jira(1), [slack(2)])))
    expect(row('SHOP-1').textContent).toContain('2 joined tickets: SLACK-2 and SLACK-3')
    // No filter counts there, so there is no reason to give for one.
    act(() => useUi.getState().setSourceFilter('slack'))
    expect([rowIds(), document.querySelector('.row-why')]).toEqual([['SHOP-1'], null])
    fireEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    await settle()
    expect(rowIds().sort()).toEqual(['SHOP-1', 'slack-2'])
    vi.unstubAllGlobals()
  })

  it('"Separate" under the row brings one back, and the line about the join goes', async () => {
    open([jira(1), slack(2), slack(3, { joinedTo: 'SHOP-1' })])
    await join()
    fireEvent.click(within(li('SHOP-1')).getByRole('button', { name: /joined tickets/ }))
    fireEvent.click(within(li('SHOP-1')).getByRole('button', { name: 'Separate SLACK-2' }))
    await settle()
    expect(joined.separate.mock.calls).toEqual([['slack-2']])
    expect(rowIds().sort()).toEqual(['SHOP-1', 'slack-2'])
    expect(screen.queryByText('SLACK-2 is joined to SHOP-1.')).toBeNull()
    expect(document.activeElement).not.toBe(document.body)
  })

  it('the dot of unread news goes with the ticket that it is about, and the lead keeps its own while somebody waits there', () => {
    const waits = (n: number, over: Partial<Ticket> = {}): Ticket => ({ ...slack(n, over), slack: { ...slack(n).slack!, messages: [asks('Ann Poe', 'x')], readAt: SENT } })
    let give: (batch: Notice[], inFront: boolean) => void = () => undefined
    const off = listenForNotices({ system: { onNotices: (cb: typeof give) => ((give = cb), () => undefined) } } as never)
    const unreadAfter = (lead: Ticket): string[] => {
      act(() => useUi.getState().setTickets([lead, waits(2, { joinedTo: lead.id })]))
      act(() => give([{ ticketId: lead.id, kind: 'new', from: 'Ann Poe', thread: { channelId: 'C0CHAN02', threadTs: tsAt(SENT) } } as Notice], true))
      act(() => useUi.getState().upsertTicket(waits(2)))
      const ids = Object.keys(noticeStore.getState().unread).sort()
      act(() => (useUi.setState(useUi.getInitialState(), true), noticeStore.setState(noticeStore.getInitialState(), true)))
      return ids
    }
    expect([unreadAfter(jira(1)), unreadAfter(waits(3))]).toEqual([['slack-2'], ['slack-2', 'slack-3']])
    off()
  })

  it('one that cannot be separated says why, and stays', async () => {
    open([jira(1), slack(2, { joinedTo: 'SHOP-1' })])
    joined.separate.mockRejectedValue(new Error('disk full'))
    fireEvent.click(within(li('SHOP-1')).getByRole('button', { name: /joined ticket/ }))
    fireEvent.click(within(li('SHOP-1')).getByRole('button', { name: 'Separate SLACK-2' }))
    await settle()
    expect(within(li('SHOP-1')).getByRole('alert').textContent).toContain('disk full')
    expect(rowIds()).toEqual(['SHOP-1'])
  })
})

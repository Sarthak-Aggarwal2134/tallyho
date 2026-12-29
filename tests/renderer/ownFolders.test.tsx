// Folders of one's own as somebody uses them: "Move to folder" by keyboard and pointer, a whole conversation, the menu of a heading, a deletion
// and its way back, a row dropped on a heading, and where the keyboard is after each.
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OwnFolder } from '@shared/folders'
import type { TdApi } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { createDemoFolders } from '../../src/renderer/src/preview/demoOwnFolders'
import { SEND_KEYS } from '../../src/renderer/src/shell/shortcuts'
import { useUi } from '../../src/renderer/src/store'
import { DropBeside } from '../../src/renderer/src/tickets/DropBeside'
import { dropTicket, listenForFolders, putAwayNews } from '../../src/renderer/src/tickets/moveTicket'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { asks, directTicket, mine, MINUTE, SENT, slackLink, slackTicket } from '../shared/slackTickets'
import { keyDown, press } from './input'

const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Title ${n}`, parent: { key: 'SHOP-100', title: 'Faster checkout' }, sourceTime: { at: n * MINUTE, kind: 'assigned' }, createdAt: 1, updatedAt: 1, done: false, ...over })
/** The n-th thread of a channel, answered, so that nothing keeps it in sight. The higher, the newer. */
const thread = (n: number, over: Partial<Ticket> = {}, channelId = 'C0123ABCD', channel = '#payments'): Ticket => {
  const at = SENT + n * 10 * MINUTE
  return slackTicket([asks('Jane Doe', `ask ${n}`, at), mine('done', at + MINUTE)], { channel, channelId, permalink: slackLink(at, channelId) }, { id: `s${n}`, key: `SLACK-${n}`, sourceTime: { at, kind: 'sent' }, ...over })
}
const folder = (id: string, name: string, ...channels: string[]): OwnFolder => ({ id, name, madeAt: 1, conversations: channels.map((c) => ({ app: 'slack', id: c, name: '#payments' })) })

let main: TdApi['folders']
let off: (() => void) | undefined
/** As in Chrome since 2026, where it gives a promise: an effect that hands that on takes the whole window down. jsdom has none. */
const scrolled = vi.fn((): unknown => Promise.resolve())
function open(tickets: Ticket[], own: OwnFolder[] = [], view: 'folders' | 'status' = 'folders'): void {
  const ui = useUi.getState()
  main = createDemoFolders({
    first: own,
    ticket: (id) => useUi.getState().tickets[id]!,
    save: (t) => {
      useUi.getState().upsertTicket(t)
      return t
    },
    now: () => SENT
  })
  setApi({ folders: main } as unknown as TdApi)
  // Main tells of a change before it answers the call that made it.
  off = listenForFolders({ folders: main })
  ui.setTickets(tickets)
  ui.setOwnFolders(own)
  ui.setRunning([])
  // The threads here are answered.
  ui.setMentionsOpen(true)
  if (view === 'folders') ui.setListView('folders')
  render(<TicketList onNew={onNew} />)
}
const onNew = vi.fn()
const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-row-id="${id}"] .ticket-main`)!
const heading = (name: RegExp | string): HTMLElement => screen.getByRole('button', { name: typeof name === 'string' ? new RegExp(`^${name}`) : name })
const rowsIn = (name: string): string[] => [...screen.getByRole('region', { name }).querySelectorAll<HTMLElement>('[data-row-id]')].map((r) => r.dataset['rowId']!)
const item = (name: RegExp): HTMLElement => within(screen.getByRole('menu')).getByRole('menuitem', { name })
const field = (): HTMLInputElement => screen.getByRole('combobox')
const options = (): string[] => screen.queryAllByRole('option').map((o) => o.textContent)
const active = (): string | null | undefined => document.getElementById(field().getAttribute('aria-activedescendant') ?? '')?.textContent
const type = (text: string): void => void fireEvent.change(field(), { target: { value: text } })
/** The menu of a row, as the key for it opens it, and its entry. */
function openMove(id: string): void {
  row(id).focus()
  fireEvent.contextMenu(row(id))
  fireEvent.click(item(/^Move to folder/))
}
/** React gives the keyboard back in a step of its own right after the dialog has left the page: a look in between finds it nowhere. */
const gone = async (): Promise<void> => {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await act(async () => {})
}

beforeEach(() => {
  localStorage.clear()
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
  act(putAwayNews)
  scrolled.mockClear()
  onNew.mockClear()
  Element.prototype.scrollIntoView = scrolled as typeof Element.prototype.scrollIntoView
})
afterEach(() => {
  off?.()
  cleanup()
  vi.restoreAllMocks()
  delete (Element.prototype as Partial<Element>).scrollIntoView
})

describe('"Move to folder"', () => {
  it('lists my folders, then the epics; Enter takes the first, and the row has the keyboard where it stands then', async () => {
    open([thread(1), thread(2), jira(5)], [folder('own-1', 'Payments'), folder('own-2', 'Bugs')])
    openMove('s1')
    expect(document.activeElement).toBe(field())
    expect(options()).toEqual(['Bugs', 'Payments', 'Faster checkoutSHOP-100'])
    expect(active()).toBe('Bugs')
    keyDown('ArrowDown')
    expect(active()).toBe('Payments')
    keyDown('Enter')
    await gone()
    // The folder was closed: it is open now, or nobody would see the row.
    expect(rowsIn('Payments')).toEqual(['s1'])
    expect(document.activeElement).toBe(row('s1'))
    expect(scrolled.mock.contexts).toContain(row('s1').closest('[data-row-id]'))
    expect(useUi.getState().tickets['s1']).toMatchObject({ inFolder: 'own-1' })
    expect(noticeStore.getState().said.map((x) => x.text)).toContain('Moved to Payments')
  })

  it('makes a folder of what I typed, and takes me to the list in folders with the first one', async () => {
    open([thread(1), jira(5)], [], 'status')
    openMove('s1')
    type('Refunds')
    expect(options()).toEqual(['New folder “Refunds”'])
    keyDown('Enter')
    await gone()
    expect(useUi.getState().listView).toBe('folders')
    expect(rowsIn('Refunds')).toEqual(['s1'])
    expect(document.activeElement).toBe(row('s1'))
    // With the next one the list stays as it is.
    act(() => useUi.getState().setListView('status'))
    openMove('SHOP-5')
    type('Later')
    keyDown('Enter')
    await gone()
    expect(useUi.getState().listView).toBe('status')
    expect(document.activeElement).toBe(row('SHOP-5'))
  })

  it('an Enter that is still down from the menu takes nothing, and Escape leaves all as it was, with the keyboard on the row', async () => {
    open([thread(1)], [folder('own-1', 'Payments')])
    openMove('s1')
    keyDown('Enter', { repeat: true })
    expect(screen.getByRole('dialog', { name: 'Move to folder' })).toBeTruthy()
    keyDown('Escape')
    await gone()
    expect(document.activeElement).toBe(row('s1'))
    expect(useUi.getState().tickets['s1']).not.toHaveProperty('inFolder')
  })

  it('says in plain words what main refuses, and stays open', async () => {
    open([thread(1)], [folder('own-1', 'Payments')])
    openMove('s1')
    // Deleted meanwhile, in another way than by this window.
    vi.spyOn(main, 'put').mockResolvedValue({ refused: 'That folder is not there any more.' })
    keyDown('Enter')
    expect((await screen.findByRole('alert')).textContent).toBe('That folder is not there any more.')
    vi.spyOn(main, 'put').mockRejectedValue(new Error('folders.json is damaged, so nothing was changed in it.'))
    keyDown('Enter')
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/^folders\.json/))
    type('x'.repeat(61))
    expect(screen.queryByRole('alert')).toBeNull()
    keyDown('Enter')
    expect(screen.getByRole('option').getAttribute('aria-disabled')).toBe('true')
    expect(vi.mocked(main.put)).toHaveBeenCalledTimes(2)
  })

  it('the mark stays on its folder when a sync brings others before it, whether the arrows have put it there or not', async () => {
    open([thread(1), thread(2), jira(5)], [folder('own-1', 'Payments')])
    const another = (n: number, title: string): void => act(() => useUi.getState().upsertTicket(jira(n, { parent: { key: `SHOP-${n}00`, title } })))
    openMove('s1')
    keyDown('ArrowDown')
    expect(active()).toBe('Faster checkoutSHOP-100')
    another(7, 'Accounts')
    expect(options()).toEqual(['Payments', 'AccountsSHOP-700', 'Faster checkoutSHOP-100'])
    expect(active()).toBe('Faster checkoutSHOP-100')
    keyDown('Enter')
    await gone()
    expect(useUi.getState().tickets['s1']!.inFolder).toBe('SHOP-100')
    openMove('s2')
    type('ac')
    expect(active()).toBe('AccountsSHOP-700')
    another(8, 'Access')
    another(9, 'Academy')
    expect(options().slice(0, 3)).toEqual(['AcademySHOP-900', 'AccessSHOP-800', 'AccountsSHOP-700'])
    expect(active()).toBe('AccountsSHOP-700')
    // What I type is another question, and its first answer is marked.
    type('acc')
    expect(active()).toBe('AccessSHOP-800')
  })

  it('when the marked one goes the first is marked, and an Enter that was meant for the other puts the ticket nowhere', async () => {
    const put = vi.fn()
    const own = [folder('own-1', 'Bugs'), folder('own-2', 'Payments')]
    open([thread(1), jira(5)], own)
    const real = main.put
    main.put = put
    openMove('s1')
    keyDown('ArrowDown')
    expect(active()).toBe('Payments')
    act(() => useUi.getState().setOwnFolders([own[0]!]))
    expect(active()).toBe('Bugs')
    act(() => useUi.getState().setOwnFolders([]))
    act(() => useUi.getState().upsertTicket(jira(5, { done: true })))
    // With nothing left there is nothing to take.
    keyDown('Enter')
    act(() => useUi.getState().setOwnFolders([own[0]!]))
    keyDown('Enter')
    expect(put).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('What was marked is not there any more. Press Enter again for “Bugs”.')
    main.put = real
    keyDown('Enter')
    await gone()
    expect(useUi.getState().tickets['s1']!.inFolder).toBe('own-1')
  })

  it.each([['an arrow', () => (keyDown('ArrowDown'), keyDown('ArrowUp'))], ['what I type', () => type('bu')], ['the pointer', () => void fireEvent.mouseMove(screen.getAllByRole('option')[0]!)]])('after the marked one went, %s is a new look, and Enter goes at once', async (_name, look) => {
    const own = [folder('own-1', 'Bugs'), folder('own-2', 'Payments')]
    open([thread(1), jira(5)], own)
    openMove('s1')
    keyDown('ArrowDown')
    act(() => useUi.getState().setOwnFolders([own[0]!]))
    look()
    keyDown('Enter')
    await gone()
    expect(useUi.getState().tickets['s1']!.inFolder).toBe('own-1')
  })

  it('"Take out of" another folder than before is another entry too', () => {
    const put = vi.fn()
    open([thread(1, { inFolder: 'own-1' })], [folder('own-1', 'Bugs'), folder('own-2', 'Payments')])
    main.put = put
    fireEvent.click(heading('Bugs'))
    openMove('s1')
    keyDown('ArrowUp')
    expect(active()).toMatch(/^Take out of Bugs/)
    // As when another ticket went into it.
    act(() => useUi.getState().upsertTicket(thread(1, { inFolder: 'own-2' })))
    expect(active()).toBe('Bugs')
    keyDown('Enter')
    expect(put).not.toHaveBeenCalled()
  })

  it('the name of a channel and the title of an epic are text of others: cleaned, and shown as text', async () => {
    const odd = '#pay\u202E<b>x</b>\n' + 'y'.repeat(300)
    open([thread(1, {}, 'C0123ABCD', odd), jira(5, { parent: { key: 'SHOP-100', title: '<img src=x onerror=alert(1)>' } })], [folder('own-1', 'Payments')])
    openMove('s1')
    const dialog = screen.getByRole('dialog')
    expect(options()[1]).toContain('<img src=x')
    fireEvent.click(screen.getByRole('checkbox'))
    expect(dialog.querySelector('b, img')).toBeNull()
    expect(dialog.textContent).not.toMatch(/[\u202E\n]/)
    keyDown('Enter')
    await gone()
    expect(heading('Payments').title).toContain('#pay')
    expect(heading('Payments').title).not.toContain('\u202E')
    expect(document.querySelector('.ticket-groups :is(b, img)')).toBeNull()
  })

  it('a ticket that I moved can be taken out, and goes back to where it belongs by itself', async () => {
    open([jira(5, { inFolder: 'own-1' }), jira(6)], [folder('own-1', 'Payments')])
    fireEvent.click(heading('Payments'))
    fireEvent.contextMenu(row('SHOP-5'))
    expect(item(/^Move to folder/).textContent).toBe('Move to folderNow in Payments')
    fireEvent.click(item(/^Move to folder/))
    expect(options().at(-1)).toMatch(/^Take out of Payments/)
    keyDown('ArrowUp')
    keyDown('Enter')
    await gone()
    expect(rowsIn('Faster checkout')).toEqual(['SHOP-6', 'SHOP-5'])
    expect(document.activeElement).toBe(row('SHOP-5'))
    // My folder stays, though it is empty.
    expect(heading('Payments').textContent).toBe('Payments, Empty')
  })

  it('also one that goes to a group which is folded away', async () => {
    open([thread(1, { inFolder: 'own-1' }), thread(2, { inFolder: 'own-1', done: true })], [folder('own-1', 'Payments')])
    act(() => useUi.getState().setMentionsOpen(false))
    fireEvent.click(heading('Payments'))
    fireEvent.click(heading('Done 1'))
    for (const id of ['s1', 's2']) {
      openMove(id)
      keyDown('ArrowUp')
      keyDown('Enter')
      await gone()
      expect(document.activeElement).toBe(row(id))
    }
    expect(rowsIn('Other mentions')).toEqual(['s1'])
    expect(rowsIn('Done')).toEqual(['s2'])
  })
})

describe('a whole conversation', () => {
  it('goes at once, and what comes later comes there by itself', async () => {
    open([thread(1), thread(2), thread(3, { inFolder: 'own-2' }), thread(4, {}, 'C0OTHER01', '#other'), jira(5)], [folder('own-2', 'Bugs')])
    openMove('s1')
    const tick = screen.getByRole('checkbox', { name: 'All of #payments, also what comes later' })
    fireEvent.click(tick)
    expect(options()).toEqual(['Bugs'])
    expect(screen.getByText(/^1 more open ticket goes along\. 1 stays where you have put it by hand\./)).toBeTruthy()
    type('Payments')
    // On the tick itself too.
    tick.focus()
    keyDown('Enter')
    await gone()
    expect(rowsIn('Payments')).toEqual(['s2', 's1'])
    expect(document.activeElement).toBe(row('s1'))
    act(() => useUi.getState().upsertTicket(thread(9)))
    expect(rowsIn('Payments')).toEqual(['s9', 's2', 's1'])
    expect(heading('Payments').title).toBe('Payments\nAll of #payments comes here by itself.')
  })

  it('a direct message is one with a person, and a ticket from elsewhere has no such tick', () => {
    open([directTicket([asks('Ivo Brandt', 'hi')], { channel: 'Ivo Brandt' }, { id: 'd' }), jira(5)])
    openMove('d')
    expect(screen.getByRole('checkbox', { name: 'All with Ivo Brandt, also what comes later' })).toBeTruthy()
    keyDown('Escape')
    fireEvent.click(heading('Faster checkout'))
    openMove('SHOP-5')
    expect(screen.queryByRole('checkbox')).toBeNull()
    // Nor does it change the epic that it has there.
    expect(screen.getByText('This is only for the list here. Nothing changes in Jira.')).toBeTruthy()
  })

  it('is taken out again from any of its tickets', async () => {
    open([thread(1), thread(2)], [folder('own-1', 'Payments', 'C0123ABCD')])
    fireEvent.click(heading('Payments'))
    openMove('s2')
    keyDown('ArrowUp')
    expect(active()).toMatch(/^Take all of #payments out of Payments/)
    keyDown('Enter')
    await gone()
    expect(rowsIn('Other mentions')).toEqual(['s2', 's1'])
    expect(document.activeElement).toBe(row('s2'))
  })

  it('leaves this ticket where I have put it by hand when it is taken out, and says so before', async () => {
    open([thread(1, { inFolder: 'own-2' }), thread(2)], [folder('own-1', 'Payments', 'C0123ABCD'), folder('own-2', 'Bugs')])
    fireEvent.click(heading('Bugs'))
    openMove('s1')
    fireEvent.click(screen.getByRole('checkbox'))
    keyDown('ArrowUp')
    expect(active()).toBe('Take all of #payments out of PaymentsIts tickets go back to where they belong by themselves, but for those that you have put somewhere by hand')
    keyDown('Enter')
    await gone()
    expect(useUi.getState().ownFolders[0]!.conversations).toEqual([])
    expect(rowsIn('Bugs')).toEqual(['s1'])
    expect(rowsIn('Other mentions')).toEqual(['s2'])
    expect(noticeStore.getState().said.map((x) => x.text)).toContain('All of its conversation is taken out. This ticket stays in Bugs')
  })
})

describe('a folder of my own in the list', () => {
  it('looks like that of an epic, without a key, and says what is in it, also nothing', () => {
    open([jira(5), jira(6, { inFolder: 'own-1' })], [folder('own-1', '<b>Bugs</b>'), folder('own-2', 'Next')])
    expect(heading(/^<b>/).textContent).toBe('<b>Bugs</b>, 1 open')
    expect(heading(/^<b>/).querySelector('b')).toBeNull()
    expect(heading('Next').textContent).toBe('Next, Empty')
    expect(heading('Faster checkout').textContent).toBe('Faster checkout, 1 open, SHOP-100')
  })

  it('a list without any says how to make one', () => {
    open([thread(1)])
    expect(screen.getByText(/^No folders here/).textContent).toContain('“Move to folder”')
  })
})

describe("the menu of a folder's heading", () => {
  const items = (): string[] => within(screen.getByRole('menu')).getAllByRole('menuitem').map((i) => i.textContent)

  it('has its page and "New ticket" for each, and for mine the name and the end of it', () => {
    open([jira(5)], [folder('own-1', 'Payments')])
    fireEvent.contextMenu(heading('Payments'))
    expect(items()).toEqual([`Open its page${SEND_KEYS}`, 'New ticketIt begins in this folder', 'Rename', 'Delete folderNo ticket is deleted with it'])
    fireEvent.click(item(/^New ticket/))
    expect(onNew).toHaveBeenCalledExactlyOnceWith({ id: 'own-1', name: 'Payments' })
    fireEvent.contextMenu(heading('Faster checkout'))
    expect(items()).toEqual([`Open its page${SEND_KEYS}`, 'New ticketIt begins in this folder'])
    keyDown('Escape')
    expect(document.activeElement).toBe(heading('Faster checkout'))
  })

  it('opens by the key for it, on a heading and on a row, and by no other key of the list', () => {
    open([thread(1, { inFolder: 'own-1' })], [folder('own-1', 'Payments')])
    heading('Payments').focus()
    keyDown('F10')
    expect(screen.queryByRole('menu')).toBeNull()
    keyDown('F10', { shiftKey: true })
    expect(screen.getByRole('menu', { name: 'Payments' })).toBeTruthy()
    keyDown('Escape')
    press('ArrowRight')
    press('ArrowDown')
    expect(document.activeElement).toBe(row('s1'))
    keyDown('ContextMenu')
    expect(item(/^Move to folder/)).toBeTruthy()
  })

  it('renames it: the same name twice is refused, and the keyboard is on the heading again', async () => {
    open([], [folder('own-1', 'Payments'), folder('own-2', 'Bugs')])
    fireEvent.contextMenu(heading('Payments'))
    fireEvent.click(item(/^Rename/))
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: /^Name/ })
    expect([document.activeElement, name.value, name.selectionEnd]).toEqual([name, 'Payments', 8])
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Rename' })
    for (const [typed, why] of [['bugs', 'You have a folder "Bugs" already.'], ['x'.repeat(61), 'A name has at most 60 characters.']]) {
      fireEvent.change(name, { target: { value: typed } })
      expect(screen.getByRole('alert').textContent).toBe(why)
      expect(save.disabled).toBe(true)
    }
    fireEvent.change(name, { target: { value: ' Money  back ' } })
    fireEvent.submit(name.form!)
    await gone()
    expect(document.activeElement).toBe(heading('Money back'))
  })
})

describe('a folder that I delete', () => {
  const remove = async (name: string): Promise<void> => {
    fireEvent.contextMenu(heading(name))
    fireEvent.click(item(/^Delete folder/))
    await screen.findByText(new RegExp(`^Deleted the folder “${name}”\\.`))
    // As in gone(): the keyboard moves a step later.
    await act(async () => {})
  }

  it('asks nothing, its tickets go back to where they belong, and the way back has the keyboard and brings all of it back', async () => {
    open([thread(1), thread(2), jira(5, { inFolder: 'own-1' }), jira(6)], [folder('own-1', 'Payments', 'C0123ABCD'), folder('own-2', 'Bugs')])
    fireEvent.click(heading('Payments'))
    expect(rowsIn('Payments')).toEqual(['s2', 's1', 'SHOP-5'])
    await remove('Payments')
    expect(screen.queryByRole('region', { name: 'Payments' })).toBeNull()
    expect(rowsIn('Other mentions')).toEqual(['s2', 's1'])
    fireEvent.click(heading('Faster checkout'))
    expect(rowsIn('Faster checkout')).toEqual(['SHOP-6', 'SHOP-5'])
    expect(document.querySelectorAll('[data-row-id]')).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: 'Undo: bring Payments back' }))
    await waitFor(() => expect(rowsIn('Payments')).toEqual(['s2', 's1', 'SHOP-5']))
    await act(async () => {})
    expect(document.activeElement).toBe(heading('Payments'))
    expect(screen.queryByText(/^Deleted/)).toBeNull()
  })

  it('has the keyboard on Undo at once, and on the list again when the line is put away', async () => {
    open([thread(1)], [folder('own-1', 'Payments'), folder('own-2', 'Bugs')])
    await remove('Payments')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Undo/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Put this line away' }))
    expect(screen.queryByText(/^Deleted/)).toBeNull()
    expect(document.querySelector('.ticket-groups')?.contains(document.activeElement)).toBe(true)
  })

  it('the line stays until I put it away, also by status; a second folder takes its place', async () => {
    open([thread(1)], [folder('own-1', 'Payments'), folder('own-2', 'Bugs')])
    await remove('Payments')
    act(() => useUi.getState().setListView('status'))
    expect(screen.getByText(/^Deleted the folder “Payments”/)).toBeTruthy()
    act(() => useUi.getState().setListView('folders'))
    await remove('Bugs')
    expect(screen.queryByText(/^Deleted the folder “Payments”/)).toBeNull()
  })

  it('says why it is not back, and keeps the way', async () => {
    open([thread(1)], [folder('own-1', 'Payments')])
    await remove('Payments')
    openMove('s1')
    type('payments')
    keyDown('Enter')
    await gone()
    fireEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    expect((await screen.findByRole('alert')).textContent).toBe('“Payments” is not back: You have a folder "payments" already.')
    expect(screen.getByRole('button', { name: /^Undo/ })).toBeTruthy()
  })

  it('what fails later stands beside the way back and not in its place: another deletion, a drop, and the way back itself', async () => {
    open([thread(1), thread(2)], [folder('own-1', 'Payments', 'C0123ABCD'), folder('own-2', 'Bugs')])
    const undo = (): HTMLElement => screen.getByRole('button', { name: 'Undo: bring Payments back' })
    const said = (): string => screen.getByRole('alert').textContent
    await remove('Payments')
    vi.spyOn(main, 'remove').mockRejectedValue(new Error('It could not be written.'))
    fireEvent.contextMenu(heading('Bugs'))
    fireEvent.click(item(/^Delete folder/))
    await waitFor(() => expect(said()).toBe('“Bugs” was not deleted: It could not be written.'))
    expect(screen.getByText(/^Deleted the folder “Payments”/)).toBeTruthy()
    vi.spyOn(main, 'put').mockRejectedValue(new Error('SLACK-1 is part of SHOP-5 now.'))
    act(() => heading('Bugs').focus())
    await act(() => dropTicket('s1', 'own-2'))
    expect(said()).toBe('SLACK-1 was not moved: SLACK-1 is part of SHOP-5 now.')
    // The keyboard is where I am, as nothing was deleted now.
    expect(document.activeElement).toBe(heading('Bugs'))
    vi.spyOn(main, 'putBack').mockResolvedValueOnce({ refused: 'It could not be written.' })
    fireEvent.click(undo())
    await waitFor(() => expect(said()).toBe('“Payments” is not back: It could not be written.'))
    fireEvent.click(undo())
    await waitFor(() => expect(heading('Payments')).toBeTruthy())
    // All of it was about what is over now.
    expect([screen.queryByRole('alert'), screen.queryByText(/^Deleted/)]).toEqual([null, null])
    expect(useUi.getState().ownFolders.map((f) => f.conversations.length)).toEqual([0, 1])
  })

  it('each of the two lines is put away by itself, and the keyboard stays with the other', async () => {
    open([thread(1)], [folder('own-1', 'Payments'), folder('own-2', 'Bugs')])
    await remove('Payments')
    vi.spyOn(main, 'put').mockResolvedValue({ refused: 'That folder is not there any more.' })
    const cross = (line: RegExp): HTMLElement => within(screen.getByText(line).parentElement!).getByRole('button', { name: 'Put this line away' })
    const fail = (): Promise<void> => act(() => dropTicket('s1', 'own-2'))
    await fail()
    cross(/was not moved/).focus()
    fireEvent.click(cross(/was not moved/))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Undo/ }))
    await fail()
    fireEvent.click(cross(/^Deleted/))
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull()
    expect(document.activeElement).toBe(cross(/was not moved/))
    fireEvent.click(cross(/was not moved/))
    expect(document.querySelector('.ticket-groups')?.contains(document.activeElement)).toBe(true)
  })

  it('what I have open does not go out of sight with it', async () => {
    open([jira(5, { inFolder: 'own-1' }), jira(6)], [folder('own-1', 'Payments')])
    act(() => useUi.getState().select('SHOP-5'))
    expect(rowsIn('Payments')).toEqual(['SHOP-5'])
    await remove('Payments')
    expect(rowsIn('Faster checkout')).toContain('SHOP-5')
  })
})

describe('a row that I drag', () => {
  /** As Chromium has it: while it is dragged the page sees the kinds, and only a drop gives what it carries. */
  const transfer = () => {
    const data: Record<string, string> = {}
    return { effectAllowed: 'all', dropEffect: 'none', isDropped: false, setData: (kind: string, text: string) => void (data[kind] = text), getData(kind: string) { return this.isDropped ? (data[kind] ?? '') : '' }, get types() { return Object.keys(data) } }
  }
  const label = (name: string): HTMLElement => heading(name).closest<HTMLElement>('h3')!
  const lift = (id: string): ReturnType<typeof transfer> => {
    const dataTransfer = transfer()
    fireEvent.dragStart(row(id).closest('li')!, { dataTransfer })
    return dataTransfer
  }
  /** `to`: what the pointer is over next. jsdom has no such event, so it is put on by hand. */
  const leave = (from: HTMLElement, to: HTMLElement | null): void => {
    const e = createEvent.dragLeave(from)
    Object.defineProperty(e, 'relatedTarget', { value: to })
    fireEvent(from, e)
  }
  const drop = (on: HTMLElement, dataTransfer: ReturnType<typeof transfer>): void => {
    dataTransfer.isDropped = true
    fireEvent.drop(on, { dataTransfer })
  }

  it('goes into the folder of the heading that it is dropped on, mine or an epic, and the folder stays closed', async () => {
    open([thread(1), jira(5)], [folder('own-1', 'Payments')])
    for (const [name, id] of [['Payments', 'own-1'], ['Faster checkout', 'SHOP-100']] as const) {
      if (!row('s1')) fireEvent.click(heading('Payments'))
      const data = lift('s1')
      // Taken for a copy alone, the browser would not let it be dropped here.
      expect(data.effectAllowed).toBe('copyMove')
      expect(fireEvent.dragOver(label(name), { dataTransfer: data })).toBe(false)
      expect([data.dropEffect, label(name).classList.contains('is-drop')]).toEqual(['move', true])
      drop(label(name), data)
      expect(label(name).classList.contains('is-drop')).toBe(false)
      await waitFor(() => expect(useUi.getState().tickets['s1']!.inFolder).toBe(id))
    }
    expect(heading('Faster checkout').getAttribute('aria-expanded')).toBe('false')
    expect(heading('Faster checkout').textContent).toMatch(/2 open/)
  })

  it('does nothing over its own folder, a group, or once it has left the heading', async () => {
    const put = vi.fn()
    open([thread(1, { inFolder: 'own-1' }), jira(5)], [folder('own-1', 'Payments'), folder('own-2', 'Bugs')])
    main.put = put
    fireEvent.click(heading('Payments'))
    const data = lift('s1')
    // Not taken: the browser then shows that it cannot be dropped there.
    expect(fireEvent.dragOver(label('Payments'), { dataTransfer: data })).toBe(true)
    fireEvent.dragOver(label('Bugs'), { dataTransfer: data })
    leave(label('Bugs'), heading('Bugs'))
    expect(label('Bugs').classList.contains('is-drop')).toBe(true)
    leave(label('Bugs'), null)
    expect(label('Bugs').classList.contains('is-drop')).toBe(false)
    // With Escape Chrome tells only the row that it is over.
    fireEvent.dragOver(label('Bugs'), { dataTransfer: data })
    fireEvent.dragEnd(row('s1').closest('li')!)
    expect(label('Bugs').classList.contains('is-drop')).toBe(false)
    drop(label('Payments'), data)
    expect(put).not.toHaveBeenCalled()
  })

  it('is a ticket of this list and nothing else: no file, no text, no row of another window', () => {
    const put = vi.fn()
    open([thread(1)], [folder('own-1', 'Payments')])
    main.put = put
    for (const kind of ['Files', 'text/plain']) {
      const data = transfer()
      data.setData(kind, 's1')
      expect(fireEvent.dragOver(label('Payments'), { dataTransfer: data })).toBe(true)
      drop(label('Payments'), data)
    }
    const other = lift('s1')
    other.setData('application/x-ticket-row', 'nobody')
    drop(label('Payments'), other)
    expect(put).not.toHaveBeenCalled()
  })

  describe('leaves no heading lit, however it ends', () => {
    const isLit = (): boolean => document.querySelector('.is-drop') !== null
    /** The row of s1 is over the heading; `li` is what the browser tells the end of the drag to, though it may be gone by then. */
    const over = (): { li: HTMLElement; data: ReturnType<typeof transfer> } => {
      open([thread(1), jira(5)], [folder('own-1', 'Payments')])
      const li = row('s1').closest('li')!
      const data = lift('s1')
      fireEvent.dragOver(heading('Payments'), { dataTransfer: data })
      expect(label('Payments').classList.contains('is-drop')).toBe(true)
      return { li, data }
    }
    /** A check brings an ask meanwhile: the row stands in another group, as another element. */
    const rowGoes = (li: HTMLElement): void => {
      const at = SENT + 10 * MINUTE
      act(() => useUi.getState().upsertTicket(slackTicket([asks('Jane Doe', 'again', at)], { channel: '#payments', channelId: 'C0123ABCD', permalink: slackLink(at) }, { id: 's1', key: 'SLACK-1' })))
      expect(li.isConnected).toBe(false)
      expect(isLit()).toBe(true)
    }

    it('with a drop on the heading, or anywhere else', () => {
      const { data } = over()
      drop(document.body, data)
      expect(isLit()).toBe(false)
      // And it is lit again by the next drag.
      const again = lift('s1')
      fireEvent.dragOver(label('Payments'), { dataTransfer: again })
      expect(isLit()).toBe(true)
      drop(label('Payments'), again)
      expect(isLit()).toBe(false)
    })

    it('with Escape', () => {
      const { li } = over()
      fireEvent.dragEnd(li)
      expect(isLit()).toBe(false)
    })

    it('with Escape once the row is another element', () => {
      const { li } = over()
      rowGoes(li)
      fireEvent.dragEnd(li)
      expect(isLit()).toBe(false)
    })

    it('when nobody hears of the end: with the next move of the pointer', () => {
      rowGoes(over().li)
      fireEvent.pointerMove(document.body)
      expect(isLit()).toBe(false)
    })

    it('when the window loses the drag: it goes out of it, or another window comes to the front', () => {
      const { data } = over()
      leave(label('Payments'), null)
      expect(isLit()).toBe(false)
      fireEvent.dragOver(label('Payments'), { dataTransfer: data })
      expect(isLit()).toBe(true)
      fireEvent.blur(window)
      expect(isLit()).toBe(false)
    })

    it('and one heading at a time is lit', () => {
      const { data } = over()
      fireEvent.dragOver(label('Faster checkout'), { dataTransfer: data })
      expect([...document.querySelectorAll('.is-drop')]).toEqual([label('Faster checkout')])
      drop(document.body, data)
    })
  })

  it('the place beside the page goes with the drop, though the row that began it is gone, and with the next move of the pointer', async () => {
    open([thread(1), thread(2)], [folder('own-1', 'Payments')])
    act(() => useUi.setState({ room: 2 }))
    render(<DropBeside />)
    const place = (): Element | null => document.querySelector('.drop-beside')
    const data = lift('s1')
    await waitFor(() => expect(place()).toBeTruthy())
    fireEvent.dragOver(label('Payments'), { dataTransfer: data })
    // The browser tells the end of it to the row, which is no part of the page any more.
    drop(label('Payments'), data)
    await waitFor(() => expect(row('s1')).toBeNull())
    await waitFor(() => expect(place()).toBeNull())
    // Its row went for another reason, and then Escape: while something is dragged the pointer tells of no move.
    lift('s2')
    await waitFor(() => expect(place()).toBeTruthy())
    act(() => useUi.getState().upsertTicket(thread(2, { inFolder: 'own-1' })))
    fireEvent.pointerMove(document.body)
    await waitFor(() => expect(place()).toBeNull())
  })

  it('says over the list why it did not go', async () => {
    open([thread(1)], [folder('own-1', 'Payments')])
    vi.spyOn(main, 'put').mockResolvedValue({ refused: 'That folder is not there any more.' })
    const data = lift('s1')
    fireEvent.dragOver(label('Payments'), { dataTransfer: data })
    drop(label('Payments'), data)
    expect((await screen.findByRole('alert')).textContent).toBe('SLACK-1 was not moved: That folder is not there any more.')
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull()
  })
})

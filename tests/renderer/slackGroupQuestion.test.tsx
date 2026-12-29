import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GroupCandidate, GroupsView } from '@shared/groupCandidates'
import type { TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import { setApi } from '../../src/renderer/src/api'
import { GroupQuestion, whereWords } from '../../src/renderer/src/slackGroups/GroupQuestion'
import { lineWords, listenForGroups, resetGroups, useGroups } from '../../src/renderer/src/slackGroups/groupStore'
import { useUi } from '../../src/renderer/src/store'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { MINUTE, slackTicket, tsAt } from '../shared/slackTickets'

// Invented.
const id = (n: number): string => `S0AEXAMPLE${n}`
const group = (n: number, over: Partial<GroupCandidate> = {}): GroupCandidate => ({ id: id(n), tags: 2, places: ['deploys'], wroteIn: 0, isNear: true, messages: [{ author: 'Ravi Oduya', text: `@group message ${n}` }], ...over })
const view = (candidates: GroupCandidate[], over: Partial<GroupsView> = {}): GroupsView => ({ candidates, hasAnswered: false, isDue: false, toRead: 0, ...over })
const groups = (n: number): GroupCandidate[] => Array.from({ length: n }, (_, i) => group(i + 1))

const answer = vi.fn(async () => undefined)
let told: (v: GroupsView) => void = () => undefined
let off: () => void
async function show(first: GroupsView): Promise<void> {
  const api = { slackGroups: { answer, view: async () => first, onChanged: (cb: typeof told) => ((told = cb), () => undefined) } } as unknown as TdApi
  setApi(api)
  off = listenForGroups(api)
  render(<><TicketList onNew={() => undefined} /><GroupQuestion /></>)
  await act(async () => undefined)
}
const row = { ...slackTicket([{ ts: tsAt(Date.now() - 5 * MINUTE), author: 'Maya Lind', text: '<@U1> can you?', mentionsMe: true }]), id: '1' }
beforeEach(() => {
  answer.mockClear()
  resetGroups()
  useUi.setState({ ...useUi.getInitialState(), settings: defaultSettings, tickets: { '1': row } }, true)
})
afterEach(() => (off(), cleanup()))
const open = (): HTMLElement => (fireEvent.click(screen.getByRole('button', { name: 'Which are yours?' })), screen.getByRole('dialog', { name: 'Which of these Slack groups are you in?' }))

it('the line stands below what waits, says how many, and opens the question only for a press', async () => {
  await show(view(groups(3)))
  const line = screen.getByText('3 Slack groups were tagged where you write.')
  expect(screen.getByRole('heading', { name: /Waiting on your reply/ }).compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
  open()
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
  expect([screen.queryByRole('dialog'), answer.mock.calls.length, screen.queryByText(/were tagged/) === null]).toEqual([null, 0, false])
})

it.each<[string, GroupsView, boolean, string | null]>([
  ['nothing found', view([]), false, null],
  ['while Slack is still looked through, in a few checks: it would ask after each', view(groups(1), { isDue: true }), false, null],
  ['one', view(groups(1)), false, '1 Slack group was tagged where you write.'],
  ['one is named already', view(groups(2), { hasAnswered: true }), true, '2 more Slack groups were tagged where you write.'],
  ['only elsewhere, before any answer', view([group(1, { isNear: false })]), false, '1 Slack group was tagged in the last 30 days.'],
  ['only elsewhere, after one', view([group(1, { isNear: false })], { hasAnswered: true }), false, null]
])('the words of the line: %s', (_n, its, has, words) => expect(lineWords(its, has)).toBe(words))

it('where a group was tagged is said in one line', () => {
  expect(whereWords(group(1, { tags: 6, wroteIn: 2 }))).toBe('6 tags in #deploys · you wrote in 2 of the threads')
  expect(whereWords(group(1, { tags: 1, places: ['a', 'b', 'c', 'd'] }))).toBe('1 tag in #a, #b and 2 more channels')
})

it('what is ticked is sent with its name, and of the others only those that were shown', async () => {
  await show(view(groups(8)))
  const dialog = open()
  expect(within(dialog).getAllByRole('checkbox', { name: 'I am in it' })).toHaveLength(6)
  // Who names a group is in it.
  fireEvent.change(within(dialog).getAllByRole('textbox', { name: 'Name' })[0]!, { target: { value: ' shop-devs ' } })
  fireEvent.click(within(dialog).getAllByRole('checkbox')[1]!)
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
  expect(answer).toHaveBeenCalledWith({ mine: [{ id: id(1), name: 'shop-devs' }, { id: id(2) }], not: [id(3), id(4), id(5), id(6)] })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('"Show 2 more" shows them, and "None of these" answers for all that are shown', async () => {
  await show(view(groups(8)))
  const dialog = open()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Show 2 more' }))
  expect(within(dialog).queryByRole('button', { name: /Show/ })).toBeNull()
  await waitFor(() => expect(document.activeElement).toBe(within(dialog).getAllByRole('checkbox')[6]))
  fireEvent.click(within(dialog).getByRole('button', { name: 'None of these' }))
  expect(answer).toHaveBeenCalledWith({ mine: [], not: groups(8).map((g) => g.id) })
})

it('"Save" with nothing ticked says what to do, and an answer that is not saved leaves the question open', async () => {
  await show(view(groups(1)))
  const dialog = open()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
  expect([within(dialog).getByRole('alert').textContent, answer.mock.calls.length]).toEqual(['Tick the groups that you are in, or press “None of these”.', 0])
  answer.mockRejectedValueOnce(new Error('the disk is full'))
  fireEvent.click(within(dialog).getByRole('button', { name: 'None of these' }))
  await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toMatch(/^That could not be saved: .*the disk is full/))
})

it('a name that the tag itself says stands in the field, and the open question does not change under the hand', async () => {
  await show(view([group(1, { name: 'shop-devs' })]))
  const dialog = open()
  expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveProperty('value', 'shop-devs')
  act(() => told(view(groups(4))))
  expect(within(dialog).getAllByRole('checkbox')).toHaveLength(1)
  expect(useGroups.getState().view.candidates).toHaveLength(4)
})

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NO_GROUPS, type GroupsView } from '@shared/groupCandidates'
import type { TdApi } from '@shared/ipc'
import { defaultSettings, type Settings } from '@shared/settings'
import { applySettingsPatch, type SettingsPatch } from '@shared/settingsPatch'
import { setApi } from '../../src/renderer/src/api'
import { SlackGroupsField } from '../../src/renderer/src/settings/SlackGroupsField'
import { resetGroups, useGroups } from '../../src/renderer/src/slackGroups/groupStore'
import { useUi } from '../../src/renderer/src/store'

// Invented.
const [DEVS, SUPPORT] = ['S0AEXAMPLE1', 'S09EXAMPLE2']
let saved: Settings
const patch = vi.fn(async (p: SettingsPatch) => (saved = applySettingsPatch(saved, p)))
const [answer, lookAgain, addLink] = [vi.fn(async () => undefined), vi.fn(async () => undefined), vi.fn<(url: string) => Promise<unknown>>(async () => ({ ok: true, isThere: false }))]
function show(view: Partial<GroupsView> = {}, settings: Partial<Settings> = {}): void {
  saved = { ...defaultSettings, slackScope: 'all', ...settings }
  useUi.setState({ ...useUi.getInitialState(), settings: saved }, true)
  useGroups.setState({ view: { ...NO_GROUPS, lookedAt: Date.UTC(2026, 11, 29, 9), ...view } })
  render(<SlackGroupsField />)
}
const press = (name: string | RegExp): boolean => fireEvent.click(screen.getByRole('button', { name }))
const nameOf = (id: string): HTMLInputElement => screen.getByRole('textbox', { name: `Name of ${id}` })
beforeEach(() => {
  for (const f of [patch, answer, lookAgain, addLink]) f.mockClear()
  resetGroups()
  setApi({ settings: { patch }, slackGroups: { answer, lookAgain, addLink } } as unknown as TdApi)
})
afterEach(cleanup)

it('each group has its id and a name, which is saved when the field is left, and an empty one takes the name away', async () => {
  show({}, { teamHandles: [DEVS, SUPPORT], groupNames: { [DEVS]: 'shop-devs' } })
  expect([nameOf(DEVS).value, nameOf(SUPPORT).value, screen.getByText(SUPPORT).tagName]).toEqual(['shop-devs', '', 'CODE'])
  fireEvent.change(nameOf(SUPPORT), { target: { value: ' support ' } })
  fireEvent.blur(nameOf(SUPPORT))
  await waitFor(() => expect(saved.groupNames).toEqual({ [DEVS]: 'shop-devs', [SUPPORT]: 'support' }))
  fireEvent.change(nameOf(DEVS), { target: { value: '' } })
  fireEvent.keyDown(nameOf(DEVS), { key: 'Enter' })
  await waitFor(() => expect(saved.groupNames).toEqual({ [SUPPORT]: 'support' }))
  // Esc takes back what was typed, and leaving Settings does not lose it.
  fireEvent.change(nameOf(SUPPORT), { target: { value: 'other' } })
  fireEvent.keyDown(nameOf(SUPPORT), { key: 'Escape' })
  expect(nameOf(SUPPORT).value).toBe('support')
  fireEvent.change(nameOf(SUPPORT), { target: { value: 'helpdesk' } })
  cleanup()
  await waitFor(() => expect(saved.groupNames).toEqual({ [SUPPORT]: 'helpdesk' }))
})

it('one is taken out with its name, and an entry of an older version that is a name stays and says what it is', async () => {
  show({}, { teamHandles: ['@payments-team', DEVS], groupNames: { [DEVS]: 'shop-devs' } })
  expect(screen.getByText('is a name, so it is not searched for.')).toBeTruthy()
  press('Take out shop-devs')
  await waitFor(() => expect([saved.teamHandles, saved.groupNames]).toEqual([['@payments-team'], {}]))
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Your Slack groups' })))
})

it('says what the look has found and when, and "Look again" is only there when none is on its way', async () => {
  show()
  expect(screen.getByText('No other group was found. Slack was looked through on 29 Dec.')).toBeTruthy()
  press('Look again')
  expect(lookAgain).toHaveBeenCalledTimes(1)
  act(() => useGroups.setState({ view: { ...NO_GROUPS, isDue: true } }))
  expect([screen.getByText('The next check looks through the last 30 days for groups that are tagged.') !== null, screen.queryByRole('button', { name: 'Look again' })]).toEqual([true, null])
})

it('says when a link has brought nothing', () => {
  show({ isLinkForNothing: true })
  expect(screen.getByText('In the thread of your last link the app has found no Slack group.')).toBeTruthy()
})

it('groups that were tagged elsewhere are asked about from here', () => {
  show({ hasAnswered: true, candidates: [{ id: DEVS, tags: 1, places: ['x'], wroteIn: 0, isNear: false, messages: [] }] })
  expect(screen.getByText(/^1 more was tagged where you do not write\./)).toBeTruthy()
  press('Which are yours?')
  expect(useGroups.getState().open).toHaveLength(1)
})

it('one is added by its id, or by a link to a message, whose thread the next check reads', async () => {
  show()
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: /^Add one/ })
  const add = (value: string): void => (fireEvent.change(field, { target: { value } }), void press('Add'))
  add(` ${DEVS} `)
  expect(answer).toHaveBeenCalledWith({ mine: [{ id: DEVS }], not: [] })
  await screen.findByText(/^Added\. Give it a name/)
  add('https://example.slack.com/archives/C0EXAMPLE1/p1798545600000100')
  await screen.findByText(/^The next check reads that thread/)
  expect(field.value).toBe('')
  addLink.mockResolvedValueOnce({ refused: 'That is no link to a message in Slack.' })
  add('deploys')
  expect((await screen.findByRole('alert')).textContent).toBe('That is no link to a message in Slack.')
  expect(field.value).toBe('deploys')
})

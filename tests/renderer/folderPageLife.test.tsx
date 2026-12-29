// The page of a folder through random days: whatever happens to the tickets, the folders and the sessions while it is open, each ticket stands there
// once, none that belongs elsewhere, exactly those that need the user on top, and the name and the line above are right.
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { OwnFolder } from '@shared/folders'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { selectStatus, useUi } from '../../src/renderer/src/store'
import { epicStore } from '../../src/renderer/src/tickets/epicStore'
import { FolderPage } from '../../src/renderer/src/tickets/FolderPage'
import { standingOf, staysInSight } from '../../src/renderer/src/tickets/folders'

const initial = useUi.getState()
const ui = () => useUi.getState()
const ticket = (n: number): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Mine ${n}`, url: `https://shop.atlassian.net/browse/SHOP-${n}`, parent: { key: 'SHOP-100', title: 'Checkout' }, ...(n % 2 === 0 && { sessionId: `s${n}` }), createdAt: 1, updatedAt: 1, done: false })
const OWN: OwnFolder[] = [{ id: 'own-1', name: 'Bugs', madeAt: 1, conversations: [] }, { id: 'own-2', name: 'x'.repeat(60), madeAt: 2, conversations: [] }]
const FOLDERS = ['SHOP-100', 'SHOP-200', 'own-1', 'own-2']

beforeEach(() => {
  useUi.setState(initial, true)
  epicStore.setState({}, true)
  setApi(createPreviewApi({ empty: true }))
  act(() => {
    ui().setTickets(Array.from({ length: 12 }, (_, n) => ticket(n + 1)))
    ui().setOwnFolders(OWN)
    ui().setRunning([])
    ui().openFolderPage('SHOP-100')
  })
})
afterEach(cleanup)

let seed = 11
const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n
const idsIn = (selector: string): string[] => [...document.querySelectorAll<HTMLElement>(selector)].map((el) => el.dataset['pageRow']!)
const press = (label: RegExp): void => [...document.querySelectorAll<HTMLElement>('.folder-page button')].find((b) => label.test(b.textContent))?.click()

/** What can happen while the page is open, to a ticket or to all of it. */
function happen(step: number): void {
  const id = `SHOP-${1 + next(12)}`
  const t = ui().tickets[id]
  const event = (over: object): void => ui().appendEvent(id, { at: step * 10, sessionId: t?.sessionId ?? 's', ...over } as unknown as TdEvent)
  const change = (over: Partial<Ticket>): void => void (t && ui().upsertTicket({ ...t, ...over }))
  const steps: Array<() => void> = [
    () => change({ done: !t?.done }),
    () => change({ inFolder: ['own-1', 'own-2', 'SHOP-100', undefined, 'gone'][next(5)] }),
    () => change({ parent: next(2) ? { key: 'SHOP-100', title: 'Checkout' } : { key: 'SHOP-200' } }),
    () => ui().setOwnFolders(OWN.filter(() => next(3) > 0)),
    () => ui().setOwnFolders(ui().ownFolders.map((f) => ({ ...f, name: `Name ${step}` }))),
    () => ui().setRunning(Object.keys(ui().tickets).filter(() => next(2) === 0)),
    () => event({ kind: 'permission-request', tool: 'Bash', input: { command: 'ls' } }),
    () => event({ kind: next(2) ? 'prompt' : 'turn-stop', backgroundTasks: [] }),
    () => ui().openFolderPage(FOLDERS[next(4)]!),
    () => press(/^\d+ done$/),
    () => press(/^(Open beside each other|Cancel)$/),
    () => document.querySelectorAll<HTMLElement>('.folder-page button:not(:disabled), .folder-page input:not(:disabled)')[next(8)]?.focus(),
    // It goes into another ticket, and comes out again, as main tells the window of both.
    () => {
      const other = `SHOP-${1 + next(12)}`
      if (other !== id && other in ui().tickets) change({ sessionId: undefined, mergedInto: other })
    },
    () => {
      const { mergedInto, ...rest } = ui().merged[id] ?? {}
      if (mergedInto !== undefined) ui().upsertTicket(rest as Ticket)
    },
    // A sync brings all of them anew.
    () => ui().setTickets(Object.values({ ...ui().merged, ...ui().tickets }).map((x) => ({ ...x, updatedAt: step + 2, ...(x.id === id && { title: `Synced ${step}` }) })))
  ]
  steps[next(steps.length)]!()
}

it('700 steps', async () => {
  await act(async () => void render(<FolderPage onNew={() => undefined} />))
  let [needed, merges] = [0, 0]
  for (let step = 0; step < 700; step++) {
    act(() => happen(step))
    const { tickets, ownFolders, folderPage: key, merged } = ui()
    const inIt = Object.values(tickets).filter((t) => standingOf(tickets, ownFolders).places.get(t.id)?.folder === key)
    const rows = idsIn('[aria-label="Your tickets"] [data-page-row]')
    expect(new Set(rows).size, `step ${step}: twice`).toBe(rows.length)
    expect(rows.filter((id) => !inIt.some((t) => t.id === id)), `step ${step}: of another folder`).toEqual([])
    expect(inIt.filter((t) => !t.done && !rows.includes(t.id)), `step ${step}: missing`).toEqual([])
    const needing = inIt.filter((t) => staysInSight(t, selectStatus(ui(), t.id))).map((t) => t.id)
    const onTop = idsIn('.is-needs [data-page-row]')
    expect(onTop.toSorted(), `step ${step}: need the user`).toEqual(needing.toSorted())
    expect(rows.slice(0, onTop.length), `step ${step}: first`).toEqual(onTop)
    const name = ownFolders.find((f) => f.id === key)?.name
    if (name !== undefined) expect(document.querySelector('.fpage-name')?.textContent).toBe(name)
    const line = document.querySelector('.fpage-now')?.textContent ?? ''
    const sum = [...line.matchAll(/\d+/g)].reduce((n, [x]) => n + Number(x), 0)
    if (line !== '') expect(sum, `step ${step}: ${line}`).toBe(inIt.length)
    needed += needing.length
    merges = Math.max(merges, Object.keys(merged).length)
  }
  // The days were not empty ones.
  expect(needed).toBeGreaterThan(100)
  expect(merges).toBeGreaterThan(0)
})

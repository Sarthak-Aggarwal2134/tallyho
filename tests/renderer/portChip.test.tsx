// "Port 41020" in a ticket's header: a button while something listens there, and one line once when the number is another one.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { resetPortNotes } from '../../src/renderer/src/dashboard/PortChip'
import { TicketHeader } from '../../src/renderer/src/dashboard/TicketHeader'
import { TicketLines } from '../../src/renderer/src/dashboard/TicketLines'
import { useUi } from '../../src/renderer/src/store'
import { fakeMemory } from './memoryFake'

const base: Ticket = { id: 't', source: 'manual', key: 'TD-7', title: 'Fix it', sessionId: 's', port: 41020, createdAt: 1, updatedAt: 1, done: false }
const portOpen = vi.fn<(id: string) => Promise<boolean>>()
const openPort = vi.fn<(id: string) => Promise<void>>()
let isSeen = true

function Shown() {
  const ticket = useUi((s) => s.tickets['t'])
  return ticket ? (
    <>
      <TicketHeader ticket={ticket} />
      <TicketLines ticket={ticket} />
    </>
  ) : null
}
async function show(over: Partial<Ticket> = {}, running = true): Promise<void> {
  useUi.getState().setTickets([{ ...base, ...over }])
  useUi.setState({ running: running ? ['t'] : [], selectedId: 't' })
  render(<Shown />)
  await act(async () => vi.advanceTimersByTimeAsync(0))
}
const button = (): HTMLElement | null => screen.queryByRole('button', { name: /^Port/ })
const pass = (ms: number): Promise<unknown> => act(async () => vi.advanceTimersByTimeAsync(ms))
const see = (is: boolean): void => {
  isSeen = is
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
}

beforeEach(() => {
  vi.useFakeTimers()
  isSeen = true
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (isSeen ? 'visible' : 'hidden'))
  portOpen.mockReset().mockResolvedValue(false)
  openPort.mockReset().mockResolvedValue(undefined)
  setApi({ memory: fakeMemory(), tickets: { portOpen, openPort }, system: { onNotice: () => () => undefined }, terminal: { prefillPending: async () => false } } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
  resetPortNotes()
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the port in the header', () => {
  it('stands there once the ticket is started, as words while nothing listens', async () => {
    await show()
    expect(screen.getByText('Port 41020').tagName).toBe('SPAN')
    expect(button()).toBeNull()
  })
  it('is not there before, or without a number', async () => {
    await show({ sessionId: undefined })
    expect(screen.queryByText(/^Port/)).toBeNull()
    cleanup()
    await show({ port: undefined })
    expect(screen.queryByText(/^Port/)).toBeNull()
    expect(portOpen).not.toHaveBeenCalled()
  })
  it('is a button while something listens, and a press opens it by the id of the ticket', async () => {
    portOpen.mockResolvedValue(true)
    await show()
    expect(button()!.getAttribute('aria-label')).toBe('Port 41020: open localhost:41020 in the browser')
    fireEvent.click(button()!)
    expect(openPort.mock.calls).toEqual([['t']])
  })
  it('says why the browser did not open', async () => {
    portOpen.mockResolvedValue(true)
    openPort.mockRejectedValue(new Error('No browser'))
    await show()
    fireEvent.click(button()!)
    await pass(0)
    expect(screen.getByRole('alert').textContent).toBe('No browser')
  })
  it('is asked for at most every 10 seconds, and only while the window can be seen', async () => {
    await show()
    expect(portOpen).toHaveBeenCalledTimes(1)
    await pass(10_000)
    expect(portOpen).toHaveBeenCalledTimes(1)
    portOpen.mockResolvedValue(true)
    await pass(1000)
    expect(portOpen).toHaveBeenCalledTimes(2)
    expect(button()).not.toBeNull()
    see(false)
    await pass(120_000)
    expect(portOpen).toHaveBeenCalledTimes(2)
    see(true)
    await pass(0)
    expect(portOpen).toHaveBeenCalledTimes(3)
    cleanup()
    await pass(120_000)
    expect(portOpen).toHaveBeenCalledTimes(3)
  })
  it('takes no late answer about another number for this one', async () => {
    let answer: (is: boolean) => void = () => undefined
    portOpen.mockImplementationOnce(() => new Promise((r) => (answer = r)))
    await show()
    act(() => useUi.getState().upsertTicket({ ...base, port: 41030 }))
    await act(async () => answer(true))
    expect(button()).toBeNull()
  })
})

describe('another number than before', () => {
  const NOTE = 'Something else listens on port 41000, so this ticket has 41020 now. The app did not stop it.'
  it('is said once: until it is put away, and only for the session that got it', async () => {
    await show({ portWas: 41000 })
    expect(screen.getByText(NOTE).getAttribute('role')).toBe('status')
    fireEvent.click(screen.getByRole('button', { name: 'Put this line away' }))
    expect(screen.queryByText(NOTE)).toBeNull()
    cleanup()
    await show({ portWas: 41000 })
    expect(screen.queryByText(NOTE)).toBeNull()
  })
  it('names another ticket where that had the same one: nothing listened there', async () => {
    await show({ portWas: 41000, wasShared: true })
    expect(screen.queryByText(NOTE)).toBeNull()
    expect(screen.getByText('Another ticket had port 41000 too, so this ticket has 41020 now.')).toBeTruthy()
  })
  it('is not said of a session that has ended', async () => {
    await show({ portWas: 41000 }, false)
    expect(screen.queryByText(NOTE)).toBeNull()
  })
})

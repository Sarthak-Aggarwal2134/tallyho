import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import { CHOICE_REFUSED, type ModelChoiceResult, type TdApi } from '@shared/ipc'
import { commandFor, withChoice, type ModelChange } from '@shared/modelChoice'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { resetModelChoice } from '../../src/renderer/src/dashboard/ModelChoice'
import { TicketHeader } from '../../src/renderer/src/dashboard/TicketHeader'
import { useUi } from '../../src/renderer/src/store'
import { byUser } from '../../src/renderer/src/terminal/openTerminal'
import { fakeMemory } from './memoryFake'

const base: Ticket = { id: 't', source: 'manual', key: 'TD-7', title: 'Fix it', sessionId: 's', createdAt: 1, updatedAt: 1, done: false }
const launched: TdEvent = { kind: 'session-launched', at: 1, sessionId: 's', mode: 'new' }
const stop = (model: string, effort = 'high'): TdEvent => ({ kind: 'turn-stop', at: 2, sessionId: 's', backgroundTasks: [], model, effort })
const switched = (model: string): TdEvent => ({ kind: 'model-switched', at: 3, sessionId: 's', model })

let choose: ReturnType<typeof vi.fn<(id: string, change: ModelChange) => Promise<ModelChoiceResult>>>
const ticketNow = (): Ticket => useUi.getState().tickets['t']!
function Shown() {
  const ticket = useUi((s) => s.tickets['t'])
  return ticket ? <TicketHeader ticket={ticket} /> : null
}
/** The header of a ticket, as main answers: kept with it, and typed as a draft while it runs. */
function show(over: Partial<Ticket> = {}, { running = false, events = [launched, stop('claude-opus-5-6')] }: { running?: boolean; events?: TdEvent[] } = {}): void {
  useUi.getState().setTickets([{ ...base, ...over }])
  useUi.setState({ running: running ? ['t'] : [], selectedId: 't', terminalCollapsed: true })
  useUi.getState().setEvents('t', events)
  render(<Shown />)
}
const modelChip = (): HTMLElement => screen.getByRole('button', { name: /Change the model$/ })
const effortChip = (): HTMLElement => screen.getByRole('button', { name: /Change the effort$/ })
const menu = (): HTMLElement | null => screen.queryByRole('menu')
const entries = (): string[] => [...menu()!.querySelectorAll('[role^="menuitem"]')].map((e) => e.textContent)
const pick = (name: string): boolean => fireEvent.click(within(menu()!).getByRole(/^Another/.test(name) ? 'menuitem' : 'menuitemradio', { name }))
const said = (): string => document.querySelector('.model-note [role="status"]')?.textContent ?? ''
const isShown = (): boolean => document.querySelector('.model-note')?.classList.contains('sr-only') === false

beforeEach(() => {
  choose = vi.fn(async (id: string, change: ModelChange): Promise<ModelChoiceResult> => {
    const draft = useUi.getState().running?.includes(id) ? commandFor(change) : undefined
    return { ok: true, ticket: withChoice(useUi.getState().tickets[id]!, change), ...(draft !== undefined && { draft }) }
  })
  setApi({ memory: fakeMemory(), tickets: { choose }, system: { onNotice: () => () => undefined }, terminal: { prefillPending: async () => false } } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
  resetModelChoice()
  byUser.current = false
})
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('the model and effort in the header', () => {
  it('are what Claude Code reports, with its own name for the model at hand', () => {
    show({ model: 'sonnet' }, { running: true })
    expect([modelChip().textContent, effortChip().textContent]).toEqual(['Opus 5.6', 'high effort'])
    expect(modelChip().getAttribute('aria-label')).toBe('Opus 5.6. Change the model')
    expect(modelChip().title).toBe('Claude Code last reported claude-opus-5-6')
  })

  it('are not there before the first start: the Start window asks', () => {
    show({ sessionId: undefined }, { events: [] })
    expect(screen.queryByRole('button', { name: /Change the/ })).toBeNull()
  })

  it('say that nothing was reported yet, and never show the wish as if it were at work', () => {
    show({ model: 'sonnet', effort: 'low' }, { running: true, events: [launched] })
    expect([modelChip().textContent, effortChip().textContent]).toEqual(['Model', 'Effort'])
    expect(modelChip().getAttribute('aria-label')).toBe('Model: not reported yet. Change the model')
    expect(modelChip().title).toBe('Claude Code has not reported it yet. You asked for Sonnet.')
    expect(effortChip().title).toBe('Claude Code has not reported it yet. You asked for low effort.')
    expect(isShown()).toBe(false)
  })

  it('say in plain words when another one works than was asked for, until it is the one', () => {
    show({ model: 'sonnet' }, { running: true })
    expect(said()).toBe('You asked for Sonnet. Claude Code last reported Opus 5.6.')
    expect(isShown()).toBe(true)
    act(() => useUi.getState().setEvents('t', [launched, stop('claude-opus-5-6'), switched('claude-sonnet-5-6')]))
    expect(isShown()).toBe(false)
    expect(modelChip().textContent).toBe('Sonnet 5.6')
  })

  it("show what Claude Code said of a model that it could not use", () => {
    const refusal = "There's an issue with the selected model (nosuch). It may not exist or you may not have access to it."
    show({ model: 'nosuch' }, { running: true, events: [launched, { kind: 'turn-failed', at: 2, sessionId: 's', error: 'model_not_found', message: refusal }] })
    expect(said()).toBe(`Claude Code said: ${refusal}`)
  })
})

describe('choosing in the header', () => {
  it('without a session: it is kept, holds from the next Resume, and says so', async () => {
    show()
    fireEvent.click(modelChip())
    expect(entries()).toEqual(["Claude Code's own choice", 'Opus', 'Sonnet', 'Haiku', 'Fable', 'Another model…'])
    expect(within(menu()!).getByRole('menuitemradio', { name: "Claude Code's own choice" }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('It holds from the next Resume.')).toBeTruthy()
    pick('Sonnet')
    expect(menu()).toBeNull()
    expect(document.activeElement).toBe(modelChip())
    await waitFor(() => expect(said()).toBe('From the next Resume: Sonnet. Claude Code last reported Opus 5.6.'))
    expect(choose.mock.calls).toEqual([['t', { model: 'sonnet' }]])
    expect(ticketNow().model).toBe('sonnet')
    expect(useUi.getState().terminalCollapsed).toBe(true)

    fireEvent.click(modelChip())
    expect(within(menu()!).getByRole('menuitemradio', { name: 'Sonnet' }).getAttribute('aria-checked')).toBe('true')
    pick("Claude Code's own choice")
    await waitFor(() => expect(said()).toBe("From the next Resume: Claude Code's own choice."))
    expect(choose.mock.lastCall).toEqual(['t', { model: null }])
    expect(ticketNow().model).toBeUndefined()
  })

  it('while one runs: says first what the command does beyond this session, opens the terminal, and that Enter is still to be pressed', async () => {
    show({}, { running: true })
    fireEvent.click(modelChip())
    const note = document.getElementById(menu()!.getAttribute('aria-describedby')!)
    expect(note?.textContent).toBe("Its command is typed into the terminal, and you press Enter. Claude Code then also keeps the model as your default for new sessions. The watcher's checks use it too, unless Settings names a model for them.")
    pick('Sonnet')
    await waitFor(() => expect(useUi.getState().terminalCollapsed).toBe(false))
    expect(said()).toBe('Typed into the terminal: /model sonnet. It holds once you press Enter there.')
    act(() => useUi.getState().setEvents('t', [launched, stop('claude-opus-5-6'), switched('claude-sonnet-5-6')]))
    expect(isShown()).toBe(false)
  })

  it('while one runs: says nothing of the watcher when Settings names a model for its checks', () => {
    show({}, { running: true })
    act(() => useUi.setState({ settings: { ...defaultSettings, watcherModel: 'haiku' } }))
    fireEvent.click(modelChip())
    expect(document.getElementById(menu()!.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Its command is typed into the terminal, and you press Enter. Claude Code then also keeps the model as your default for new sessions.'
    )
  })

  it('a terminal that is open already gets the keyboard, and what is folded later keeps it from nobody', async () => {
    show({}, { running: true })
    useUi.setState({ terminalCollapsed: false })
    const other = document.body.appendChild(document.createElement('div'))
    other.innerHTML = '<div class="term-pane" style="display: none"><textarea class="xterm-helper-textarea"></textarea></div><div class="term-pane" data-ticket="t" style="display: block"><textarea class="xterm-helper-textarea" id="shown"></textarea></div>'
    fireEvent.click(modelChip())
    pick('Sonnet')
    await waitFor(() => expect(document.activeElement?.id).toBe('shown'))
    expect(byUser.current).toBe(false)
    other.remove()
  })

  it('an Enter that is still held down from the choice never sends the draft: only one that is pressed in the terminal', async () => {
    show({}, { running: true })
    useUi.setState({ terminalCollapsed: false })
    const pane = document.body.appendChild(document.createElement('div'))
    pane.className = 'term-pane'
    pane.dataset['ticket'] = 't'
    const input = pane.appendChild(document.createElement('textarea'))
    input.className = 'xterm-helper-textarea'
    const typed: string[] = []
    input.addEventListener('keydown', (e) => void typed.push(e.key))
    fireEvent.click(modelChip())
    pick('Sonnet')
    expect(fireEvent.keyDown(modelChip(), { key: 'Enter', repeat: true })).toBe(false)
    await waitFor(() => expect(document.activeElement).toBe(input))
    // Prevented too, or the browser would still make a new line of it.
    for (let i = 0; i < 3; i++) expect(fireEvent.keyDown(input, { key: 'Enter', repeat: true })).toBe(false)
    expect(typed).toEqual([])
    fireEvent.keyUp(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter' })
    // Whoever holds a key down there means it.
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'ArrowUp', repeat: true })
    expect(typed).toEqual(['Enter', 'ArrowUp', 'ArrowUp'])
    pane.remove()
  })

  it('an effort is saved for the model at work, but max is not, and that is said', async () => {
    show({ effort: 'high' }, { running: true })
    fireEvent.click(effortChip())
    expect(entries()).toEqual(["Claude Code's own choicefrom the next Resume", 'low', 'medium', 'high', 'xhigh', 'max'])
    expect(document.getElementById(menu()!.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Its command is typed into the terminal, and you press Enter. Claude Code then also keeps the effort as your default for this model, except max.'
    )
    pick('max')
    await waitFor(() => expect(said()).toBe('Typed into the terminal: /effort max. It holds once you press Enter there.'))
    // Dismissed, the difference is still said.
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(said()).toBe('You asked for max effort. Claude Code last reported high effort.')
  })

  it("back to Claude Code's own choice while one runs: that session goes on as it is", async () => {
    show({ model: 'opus' }, { running: true })
    fireEvent.click(modelChip())
    pick("Claude Code's own choice, from the next Resume")
    await waitFor(() => expect(said()).toBe("From the next Resume: Claude Code's own choice. This session goes on as it is."))
    expect(useUi.getState().terminalCollapsed).toBe(true)
  })

  it('a refusal says why, keeps what was there, and is gone with the next choice', async () => {
    show({}, { running: true })
    choose.mockResolvedValueOnce({ ok: false, reason: CHOICE_REFUSED.question })
    fireEvent.click(modelChip())
    pick('Haiku')
    await waitFor(() => expect(said()).toBe(CHOICE_REFUSED.question))
    expect(ticketNow().model).toBeUndefined()
    expect(useUi.getState().terminalCollapsed).toBe(true)
    choose.mockRejectedValueOnce(new Error('The disk is full'))
    fireEvent.click(modelChip())
    pick('Haiku')
    await waitFor(() => expect(said()).toBe('The disk is full'))
    fireEvent.click(modelChip())
    pick('Haiku')
    await waitFor(() => expect(said()).toMatch(/^Typed into the terminal: \/model haiku/))
  })

  it('takes a name that is typed in, and shows one the menu does not have as chosen', async () => {
    show()
    fireEvent.click(modelChip())
    pick('Another model…')
    const dialog = screen.getByRole('dialog', { name: 'Another model for TD-7' })
    const name = within(dialog).getByLabelText('Model name')
    expect(document.activeElement).toBe(name)
    fireEvent.change(name, { target: { value: '--bare' } })
    expect(within(dialog).getByRole('alert').textContent).toBe('That does not look like a model name.')
    expect((within(dialog).getByRole('button', { name: 'Use this model' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(name, { target: { value: ' claude-opus-4-8 ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this model' }))
    expect(choose).toHaveBeenCalledWith('t', { model: 'claude-opus-4-8' })
    await waitFor(() => expect(ticketNow().model).toBe('claude-opus-4-8'))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(modelChip())
    expect(within(menu()!).getByRole('menuitemradio', { name: 'Opus 4.8' }).getAttribute('aria-checked')).toBe('true')
  })

  it('works with the keyboard: arrows, Home, End, Escape and Tab', () => {
    show()
    fireEvent.click(effortChip(), { detail: 0 })
    expect(document.activeElement).toBe(menu())
    const press = (key: string): boolean => fireEvent.keyDown(document.activeElement!, { key })
    const at = (): string | null => document.activeElement!.textContent
    press('ArrowDown')
    expect(at()).toBe("Claude Code's own choice")
    press('ArrowDown')
    expect(at()).toBe('low')
    press('End')
    expect(at()).toBe('max')
    press('Home')
    expect(at()).toBe("Claude Code's own choice")
    press('Escape')
    expect(menu()).toBeNull()
    expect(document.activeElement).toBe(effortChip())
    fireEvent.click(effortChip())
    press('Tab')
    expect(document.activeElement).toBe(effortChip())
    expect(choose).not.toHaveBeenCalled()
  })

  it('the menu stays while a terminal beside it scrolls, and goes when the header itself does', () => {
    show()
    const terminal = document.body.appendChild(document.createElement('div'))
    fireEvent.click(modelChip())
    fireEvent.scroll(terminal)
    expect(menu()).toBeTruthy()
    fireEvent.scroll(modelChip().closest('.t-head')!)
    expect(menu()).toBeNull()
    terminal.remove()
  })

  it('what is said of one ticket is not said of the next, and an answer that comes late opens no terminal over it', async () => {
    let answer: (r: ModelChoiceResult) => void = () => undefined
    show({}, { running: true })
    act(() => useUi.getState().upsertTicket({ ...base, id: 'u', key: 'TD-8' }))
    choose.mockReturnValueOnce(new Promise((r) => (answer = r)))
    fireEvent.click(modelChip())
    pick('Sonnet')
    act(() => useUi.getState().select('u'))
    await act(async () => answer({ ok: true, ticket: { ...base, model: 'sonnet' }, draft: '/model sonnet' }))
    expect(useUi.getState()).toMatchObject({ selectedId: 'u', terminalCollapsed: true })
    expect(ticketNow().model).toBe('sonnet')
  })
})

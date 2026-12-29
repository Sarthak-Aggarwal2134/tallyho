// The one place under a ticket's header for all that it has to say: the most urgent line whole, the others behind "2 more", and one cross for all.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HeadLines, type HeadLine } from '../../src/renderer/src/dashboard/HeadLines'
import { SETTLES_MS } from '../../src/renderer/src/meetings/useStrip'

afterEach(cleanup)

const line = (id: string, kind: HeadLine['kind'], onPutAway?: () => void): HeadLine => ({ id, kind, words: `The ${id}`, ...(onPutAway && { onPutAway }) })
const shown = (): string[] => [...document.querySelectorAll('.head-line:not([hidden]) [role=status]')].map((el) => el.textContent ?? '')
const cross = (id: string): HTMLElement => document.querySelector<HTMLElement>(`.${id}-line .head-cross`)!
/** A line has stood in its place for a moment. */
const settle = (): Promise<unknown> => act(async () => new Promise((r) => setTimeout(r, SETTLES_MS + 20)))
const more = (): HTMLElement => screen.getByRole('button', { name: /more lines? about this ticket/ })

describe('the lines under the header', () => {
  it('are none without anything to say, and one alone has no "more"', () => {
    const { container, rerender } = render(<HeadLines lines={[undefined, undefined]} />)
    expect(container.innerHTML).toBe('')
    rerender(<HeadLines lines={[undefined, line('memory', 'memory')]} />)
    expect(shown()).toEqual(['The memory'])
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('show the most urgent one, whatever the order in which they come, and open the others in theirs', () => {
    render(<HeadLines lines={[line('note', 'note'), line('memory', 'memory'), line('same', 'same-lines'), line('plan', 'plan')]} />)
    expect(shown()).toEqual(['The plan'])
    expect([more().textContent?.trim(), more().getAttribute('aria-expanded')]).toEqual(['3 more', 'false'])
    fireEvent.click(more())
    expect(more().getAttribute('aria-expanded')).toBe('true')
    expect(shown()).toEqual(['The plan', 'The same', 'The memory', 'The note'])
    // The keyboard goes through them as they stand there.
    expect([...document.querySelectorAll('.head-line')].map((el) => el.textContent)).toEqual(['The plan', 'The same', 'The memory', 'The note'])
  })

  it('have one order for every kind: what waits for him, what will clash, what he has to do, and then what is only news', () => {
    const kinds = ['plan-going', 'note', 'same-file', 'memory', 'port', 'elsewhere', 'same-lines', 'plan', 'doubt'] as const
    render(<HeadLines lines={kinds.map((kind) => line(kind, kind))} />)
    fireEvent.click(more())
    expect(shown()).toEqual([...kinds].reverse().map((kind) => `The ${kind}`))
  })

  it('put a file on other lines behind the memory, and before it once it is on the same ones', () => {
    const memory = line('memory', 'memory')
    const { rerender } = render(<HeadLines lines={[line('same', 'same-file'), memory]} />)
    expect(shown()).toEqual(['The memory'])
    rerender(<HeadLines lines={[line('same', 'same-lines'), memory]} />)
    expect(shown()).toEqual(['The same'])
    rerender(<HeadLines lines={[line('same', 'same-lines'), line('plan', 'plan-going')]} />)
    expect(shown()).toEqual(['The same'])
  })

  it('put what failed, or is not sure, right behind a question that stops all else, and say so when it is out of sight', () => {
    const failed: HeadLine = { ...line('note', 'note'), isUnsure: true }
    const { rerender } = render(<HeadLines lines={[line('plan', 'plan'), line('memory', 'memory'), failed]} />)
    expect(shown()).toEqual(['The note'])
    rerender(<HeadLines lines={[line('plan', 'plan'), { ...line('doubt', 'doubt'), isUnsure: true }, failed]} />)
    expect(shown()).toEqual(['The doubt'])
    expect(more().textContent?.trim()).toBe('2 more, one needs a look')
    expect(more().getAttribute('aria-label')).toBe('2 more lines about this ticket, one needs a look')
    expect(more().querySelector('.dot-needs-you')).toBeTruthy()
    expect(screen.getAllByRole('status').at(-1)!.textContent).toBe('2 more lines about this ticket, one needs a look')
    // Something that could not be done with a line keeps its place, and the sign.
    rerender(<HeadLines lines={[line('plan', 'plan'), { ...line('same', 'same-lines'), problem: 'That could not be saved.' }, { ...line('memory', 'memory'), problem: 'x' }]} />)
    expect(shown()).toEqual(['The plan'])
    expect(more().textContent?.trim()).toBe('2 more, 2 need a look')
    rerender(<HeadLines lines={[line('plan', 'plan'), line('memory', 'memory')]} />)
    expect(more().textContent?.trim()).toBe('1 more')
    expect(more().querySelector('.dot-needs-you')).toBeNull()
  })

  it('that come behind another one are said to a screen reader by their number', () => {
    const { rerender } = render(<HeadLines lines={[line('plan', 'plan')]} />)
    const said = (): string[] => screen.getAllByRole('status').filter((el) => !el.closest('.head-line')).map((el) => el.textContent ?? '')
    expect(said()).toEqual([])
    rerender(<HeadLines lines={[line('plan', 'plan'), line('memory', 'memory')]} />)
    expect(said()).toEqual(['1 more line about this ticket'])
    rerender(<HeadLines lines={[line('plan', 'plan'), line('memory', 'memory'), line('note', 'note')]} />)
    expect(said()).toEqual(['2 more lines about this ticket'])
    // Open, each says itself.
    fireEvent.click(more())
    expect(said()).toEqual([])
  })
})

describe('the cross', () => {
  it('is one for all, and leads the keyboard to the next line, and from the last one back to the page', async () => {
    let lines = [line('same', 'same-lines', () => leave('same')), line('memory', 'memory', () => leave('memory'))]
    const page = () => (
      <>
        <HeadLines lines={lines} />
        <button className="tab" aria-selected="true">
          Testing
        </button>
      </>
    )
    const leave = (id: string): void => void setTimeout(() => act(() => ((lines = lines.filter((l) => l.id !== id)), view.rerender(page()))), 5)
    const view = render(page())
    fireEvent.click(more())
    const crosses = screen.getAllByRole('button', { name: 'Put this line away' })
    expect(crosses).toHaveLength(2)
    act(() => crosses[0]!.focus())
    fireEvent.click(crosses[0]!)
    await waitFor(() => expect(shown()).toEqual(['The memory']))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Put this line away' })))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Put this line away' }))
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Testing'))
  })

  it('takes no second press of a double click, and a line that stays keeps the keyboard', () => {
    const away = vi.fn()
    render(<HeadLines lines={[line('same', 'same-lines', away)]} />)
    act(() => cross('same').focus())
    fireEvent.click(cross('same'), { detail: 1 })
    fireEvent.click(cross('same'), { detail: 2 })
    expect(away).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(cross('same'))
  })

  it('stands beside what went wrong, in the line itself', () => {
    render(<HeadLines lines={[{ id: 'same', kind: 'same-lines', words: 'x', problem: 'That could not be saved.' }]} />)
    expect(within(document.querySelector('.same-line')!).getByRole('alert').textContent).toBe('That could not be saved.')
  })

  it('is not remembered once it did not work: when that line goes much later, the keyboard stays where it is', () => {
    const { rerender } = render(<HeadLines lines={[line('note', 'note', () => undefined)]} />)
    act(() => cross('note').focus())
    fireEvent.click(cross('note'), { detail: 1 })
    rerender(<HeadLines lines={[{ ...line('note', 'note', () => undefined), problem: 'The disk is away' }]} />)
    act(() => cross('note').blur())
    rerender(
      <>
        <HeadLines lines={[]} />
        <button className="tab" aria-selected="true" />
      </>
    )
    expect(document.activeElement).toBe(document.body)
  })
})

describe('when another line comes while he is at one', () => {
  const page = (...lines: HeadLine[]) => <HeadLines lines={lines} />
  const away = vi.fn<(id: string) => void>()
  const own = (id: string, kind: HeadLine['kind']): HeadLine => ({ ...line(id, kind, () => away(id)), ways: <button onClick={() => away(`way of ${id}`)}>Way of {id}</button> })

  it('no press counts for a moment on what has come to that place, by hand or by key, and "more" is no such place', async () => {
    away.mockReset()
    const view = render(page(own('port', 'port')))
    fireEvent.click(screen.getByRole('button', { name: 'Way of port' }))
    expect(away.mock.calls).toEqual([['way of port']])
    view.rerender(page(own('port', 'port'), own('same', 'same-lines')))
    expect(shown()).toEqual(['The same'])
    fireEvent.click(cross('same'), { detail: 1 })
    fireEvent.click(cross('same'), { detail: 0 })
    fireEvent.click(screen.getByRole('button', { name: 'Way of same' }))
    expect(away).toHaveBeenCalledOnce()
    fireEvent.click(more())
    expect(shown()).toEqual(['The same', 'The port'])
    await settle()
    fireEvent.click(cross('same'), { detail: 1 })
    expect(away).toHaveBeenLastCalledWith('same')
  })
  it('but on one that comes where none stood, and where one came behind it: nothing has moved there', () => {
    away.mockReset()
    const view = render(page())
    view.rerender(page(own('port', 'port')))
    view.rerender(page(own('port', 'port'), own('memory', 'memory')))
    fireEvent.click(cross('port'), { detail: 1 })
    expect(away.mock.calls).toEqual([['port']])
  })
  it('nor on a line that says something else now, though it is the same line in the same place', async () => {
    away.mockReset()
    const says = (about: string): HeadLine => ({ ...own('same', 'same-lines'), about, words: about })
    const view = render(page(says('a.ts, on other lines')))
    view.rerender(page(says('a.ts, on the same lines')))
    fireEvent.click(cross('same'), { detail: 1 })
    expect(away).not.toHaveBeenCalled()
    await settle()
    view.rerender(page(says('a.ts, on the same lines')))
    fireEvent.click(cross('same'), { detail: 1 })
    expect(away.mock.calls).toEqual([['same']])
  })
  it('the keyboard stays on its button, and its line in sight', () => {
    const view = render(page(own('note', 'note')))
    const button = screen.getByRole('button', { name: 'Way of note' })
    act(() => button.focus())
    view.rerender(page(own('note', 'note'), own('same', 'same-lines')))
    expect(shown()).toEqual(['The same', 'The note'])
    expect(screen.getByRole('button', { name: 'Way of note' })).toBe(button)
    expect(document.activeElement).toBe(button)
    // The order of two that are there can change too.
    view.rerender(page({ ...own('note', 'note'), isUnsure: true }, own('same', 'same-lines')))
    expect(shown()).toEqual(['The note', 'The same'])
    expect(document.activeElement).toBe(button)
  })
  it('a held Enter does not open and close the others', () => {
    render(page(own('plan', 'plan'), own('memory', 'memory')))
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })
    fireEvent(more(), held)
    expect(held.defaultPrevented).toBe(true)
  })
})

// The lines between list, page and terminal: dragged, by the keyboard, back to the first size, and remembered.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { clampListWidth, useUi } from '../../src/renderer/src/store'

vi.mock('../../src/renderer/src/diagram/DiagramCanvas', () => ({ DiagramCanvas: () => <div className="canvas-stub" /> }))
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options = {}
    attachCustomWheelEventHandler(): void {}
    buffer = { active: { type: 'normal' } }
    hasSelection(): boolean {
      return false
    }
    loadAddon(): void {}
    open(): void {}
    write(): void {}
    onData(): void {}
    onKey(): void {}
    focus(): void {}
    blur(): void {}
    dispose(): void {}
  }
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit(): void {} } }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

let width = 1280
const setWindow = (next: number): void => {
  width = next
  act(() => void window.dispatchEvent(new Event('resize')))
}
const divider = (name: string): HTMLElement => screen.getByRole('separator', { name })
const sidebar = (): HTMLElement => document.querySelector<HTMLElement>('.sidebar')!
const drag = (el: HTMLElement, from: { x?: number; y?: number }, to: { x?: number; y?: number }): void => {
  fireEvent.pointerDown(el, { pointerId: 1, buttons: 1, clientX: from.x ?? 0, clientY: from.y ?? 0 })
  act(() => void fireEvent.pointerMove(el, { pointerId: 1, buttons: 1, clientX: to.x ?? 0, clientY: to.y ?? 0 }))
  fireEvent.pointerUp(el, { pointerId: 1, buttons: 0 })
}
const key = (el: HTMLElement, name: string, over: KeyboardEventInit = {}): boolean => {
  let isLeft = true
  act(() => void (isLeft = fireEvent.keyDown(el, { key: name, ...over })))
  return isLeft
}

async function openApp(): Promise<void> {
  setApi(createPreviewApi({ inboxDelayMs: 0 }))
  await act(async () => void render(<App />))
  // Its terminal is open.
  await act(async () => useUi.getState().select('SHOP-198'))
}

beforeEach(() => {
  localStorage.clear()
  width = 1280
  vi.spyOn(window, 'innerWidth', 'get').mockImplementation(() => width)
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
  useUi.setState(useUi.getInitialState(), true)
  // The first sizes go by the window, and the store was made in another one.
  for (const of of ['drawerHeight', 'sideWidth', 'listWidth'] as const) useUi.getState().resetSize(of)
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'matchMedia')
})

describe('the edge between the list and the page', () => {
  it('goes from 220 to 520 px, and leaves at least 480 px for the page', () => {
    // Beside the page stand the rail (46 px) and the margin at the window's edge (8 px).
    expect([clampListWidth(100, 1280), clampListWidth(900, 1280), clampListWidth(300.4, 1280)]).toEqual([220, 520, 300])
    expect(clampListWidth(520, 1000)).toBe(1000 - 46 - 8 - 480)
    expect(clampListWidth(520, 700)).toBe(220)
  })

  it('is dragged from where it was taken, and says its size', async () => {
    await openApp()
    const line = divider('Resize list')
    expect(sidebar().style.width).toBe('232px')
    expect(['aria-orientation', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext', 'tabindex'].map((name) => line.getAttribute(name))).toEqual(['vertical', '220', '520', '232', '232 px', '0'])
    drag(line, { x: 281 }, { x: 381 })
    expect(sidebar().style.width).toBe('332px')
    expect(localStorage.getItem('td.listWidth')).toBe('332')
    drag(line, { x: 381 }, { x: 2000 })
    expect([sidebar().style.width, line.getAttribute('aria-valuenow')]).toEqual(['520px', '520'])
    // A pointer that only passes over it changes nothing.
    act(() => void fireEvent.pointerMove(line, { pointerId: 1, buttons: 0, clientX: 100 }))
    expect(sidebar().style.width).toBe('520px')
  })

  it('no row is dragged in its place when one comes to lie under the press, and afterwards rows can be dragged again', async () => {
    await openApp()
    const row = document.querySelector('.ticket-row')!
    const isLeft = (): boolean => fireEvent.dragStart(row, { dataTransfer: { setData: () => undefined } })
    const line = divider('Resize list')
    fireEvent.pointerDown(line, { pointerId: 1, buttons: 1, clientX: 281 })
    expect(isLeft()).toBe(false)
    fireEvent.pointerUp(line, { pointerId: 1, buttons: 0 })
    expect(isLeft()).toBe(true)
  })

  it('a window that gets narrower shows it narrower, and keeps what was chosen', async () => {
    await openApp()
    drag(divider('Resize list'), { x: 278 }, { x: 2000 })
    setWindow(900)
    expect(sidebar().style.width).toBe('366px')
    expect(divider('Resize list').getAttribute('aria-valuemax')).toBe('366')
    expect(localStorage.getItem('td.listWidth')).toBe('520')
    setWindow(1280)
    expect(sidebar().style.width).toBe('520px')
    vi.resetModules()
    expect((await import('../../src/renderer/src/store')).useUi.getState().listWidth).toBe(520)
  })

  it('while the terminal column is open, leaves 640 px for it and the page, and keeps what was chosen', async () => {
    await openApp()
    drag(divider('Resize list'), { x: 278 }, { x: 2000 })
    setWindow(1100)
    await act(async () => void fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Layout' })).getByRole('radio', { name: 'Side by side' })))
    const line = divider('Resize list')
    expect([sidebar().style.width, line.getAttribute('aria-valuemax')]).toEqual(['406px', '406'])
    expect(localStorage.getItem('td.listWidth')).toBe('520')
    // Folded, the column is a bar below the page.
    act(() => useUi.getState().toggleTerminalCollapsed())
    expect(sidebar().style.width).toBe('520px')
    act(() => useUi.getState().toggleTerminalCollapsed())
    setWindow(900)
    expect(sidebar().style.width).toBe('220px')
    setWindow(1280)
    expect(sidebar().style.width).toBe('520px')
    // What is set while it is open stays within the same bound.
    setWindow(1100)
    drag(line, { x: 400 }, { x: 2000 })
    expect([sidebar().style.width, localStorage.getItem('td.listWidth')]).toEqual(['406px', '406'])
  })

  it('does not draw the list again while it is dragged', async () => {
    await openApp()
    const list = document.querySelector('.ticket-groups')
    const seen: MutationRecord[] = []
    const watch = new MutationObserver((records) => void seen.push(...records))
    watch.observe(list!, { childList: true, subtree: true, attributes: true })
    drag(divider('Resize list'), { x: 278 }, { x: 400 })
    seen.push(...watch.takeRecords())
    watch.disconnect()
    expect(sidebar().style.width).toBe('354px')
    expect(seen).toEqual([])
  })

  it('is not there in a narrow window, where the list has the whole width', async () => {
    useUi.setState({ listWidth: 400 })
    window.matchMedia = ((query: string) => ({ matches: query.includes('max-width: 899px'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
    await openApp()
    expect(screen.queryByRole('separator')).toBeNull()
    expect(sidebar().style.width).toBe('')
  })
})

describe('every divider', () => {
  const sizes = (): { list: number; height: number; side: number } => {
    const { listWidth: list, drawerHeight: height, sideWidth: side } = useUi.getState()
    return { list, height, side }
  }
  it('does not move for a pressed button that went down elsewhere, such as text selected across its edge', async () => {
    await openApp()
    const line = divider('Resize terminal')
    const first = sizes().height
    act(() => void fireEvent.pointerMove(line, { pointerId: 1, buttons: 1, clientX: 300, clientY: 300 }))
    expect([sizes().height, localStorage.getItem('td.drawerHeight')]).toEqual([first, null])
  })

  it.each(['pointerUp', 'pointerCancel', 'lostPointerCapture'] as const)('is let go of by %s: a move after it changes nothing', async (end) => {
    await openApp()
    const line = divider('Resize list')
    fireEvent.pointerDown(line, { pointerId: 1, buttons: 1, clientX: 278 })
    act(() => void fireEvent.pointerMove(line, { pointerId: 1, buttons: 1, clientX: 378 }))
    fireEvent[end](line, { pointerId: 1 })
    act(() => void fireEvent.pointerMove(line, { pointerId: 1, buttons: 1, clientX: 450 }))
    expect([sizes().list, localStorage.getItem('td.listWidth')]).toEqual([332, '332'])
  })

  it.each<[string, 'list' | 'height' | 'side', string, string, string]>([
    ['Resize list', 'list', 'td.listWidth', 'ArrowRight', 'ArrowLeft'],
    ['Resize terminal', 'height', 'td.drawerHeight', 'ArrowUp', 'ArrowDown'],
    ['Resize terminal column', 'side', 'td.sideWidth', 'ArrowRight', 'ArrowLeft']
  ])('%s: the arrows move it by 16 px, Home and a double click give the first size', async (name, what, saved, more, less) => {
    await openApp()
    if (what === 'side') await act(async () => void fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Layout' })).getByRole('radio', { name: 'Side by side' })))
    const line = divider(name)
    const first = sizes()[what]
    expect(line.getAttribute('aria-valuetext')).toBe(`${first} px`)
    expect(key(line, more)).toBe(false)
    expect(sizes()[what]).toBe(first + 16)
    key(line, more)
    expect(key(line, less)).toBe(false)
    expect(sizes()[what]).toBe(first + 16)
    expect(localStorage.getItem(saved)).toBe(String(first + 16))
    expect(key(line, 'Home')).toBe(false)
    // As if it had never been set: a window of another size begins with its own.
    expect([sizes()[what], localStorage.getItem(saved)]).toEqual([first, null])
    key(line, more)
    act(() => void fireEvent.doubleClick(line))
    expect([sizes()[what], localStorage.getItem(saved)]).toEqual([first, null])
    // The arrows across it, and those with another key, are for something else.
    for (const [other, over] of [[what === 'height' ? 'ArrowLeft' : 'ArrowUp', {}], [more, { metaKey: true }], ['Tab', {}]] as const) expect(key(line, other, over)).toBe(true)
    expect(sizes()[what]).toBe(first)
  })
})

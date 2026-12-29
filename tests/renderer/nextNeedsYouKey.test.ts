import { beforeEach, describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import { handleNextNeedsYouKey } from '../../src/renderer/src/shell/nextNeedsYouKey'
import { useUi } from '../../src/renderer/src/store'

const perm: TdEvent = { kind: 'permission-request', at: 1, sessionId: 's' }

beforeEach(() => {
  document.body.innerHTML = ''
  useUi.setState(useUi.getInitialState(), true)
  useUi.getState().setTickets([{ id: 'a', source: 'manual', key: 'A-1', title: 'a', createdAt: 1, updatedAt: 1, done: false }])
  useUi.getState().appendEvent('a', perm)
})

function press(target: Element | Window = window, key = 'N', code = 'KeyN'): boolean {
  const e = new KeyboardEvent('keydown', { key, code, metaKey: true, shiftKey: true, bubbles: true, cancelable: true })
  Object.defineProperty(e, 'target', { value: target })
  return handleNextNeedsYouKey(e, true)
}

describe('⌘⇧N', () => {
  it('jumps to the next ticket that needs you', () => {
    expect(press()).toBe(true)
    expect(useUi.getState().selectedId).toBe('a')
  })

  it('works on a non-Latin keyboard: it goes by the key, not the letter it types (Task 7 m7)', () => {
    // A Russian layout: the N key types "Т" with Shift.
    expect(press(window, 'Т')).toBe(true)
    expect(useUi.getState().selectedId).toBe('a')
  })

  it('follows the printed letter on Dvorak, not the QWERTY place', () => {
    // Dvorak: the N position types "B"; the key labelled N sits on QWERTY's L.
    expect(press(window, 'B', 'KeyN')).toBe(false)
    expect(useUi.getState().selectedId).toBeNull()
    expect(press(window, 'N', 'KeyL')).toBe(true)
    expect(useUi.getState().selectedId).toBe('a')
  })

  it('does nothing in a text input, textarea or contenteditable', () => {
    for (const tag of ['input', 'textarea']) {
      const el = document.body.appendChild(document.createElement(tag))
      expect(press(el)).toBe(false)
    }
    const div = document.body.appendChild(document.createElement('div'))
    div.setAttribute('contenteditable', 'true')
    Object.defineProperty(div, 'isContentEditable', { value: true })
    expect(press(div)).toBe(false)
    expect(useUi.getState().selectedId).toBeNull()
  })

  it('still works from the terminal, whose helper is a textarea', () => {
    const term = document.body.appendChild(document.createElement('div'))
    term.className = 'xterm'
    expect(press(term.appendChild(document.createElement('textarea')))).toBe(true)
  })

  it('does nothing outside the dashboard view, so Settings edits are never dropped', () => {
    useUi.getState().setView('settings')
    expect(press()).toBe(false)
    expect(useUi.getState().view).toBe('settings')
  })
})

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Dialog } from '../../src/renderer/src/tickets/Dialog'

afterEach(cleanup)

function Harness({ open, onClose = () => undefined }: { open: boolean; onClose?: () => void }) {
  return (
    <>
      <button>opener</button>
      {open && (
        <Dialog title="T" onClose={onClose}>
          <input aria-label="first" />
          <input aria-label="second" />
          <button>last</button>
        </Dialog>
      )}
    </>
  )
}

describe('Dialog focus', () => {
  it('focuses the first field on open and restores focus to the opener on close', () => {
    const { rerender } = render(<Harness open={false} />)
    const opener = screen.getByText('opener')
    opener.focus()
    rerender(<Harness open />)
    expect(document.activeElement).toBe(screen.getByLabelText('first'))
    rerender(<Harness open={false} />)
    expect(document.activeElement).toBe(opener)
  })

  it('keeps Tab and Shift+Tab inside the dialog', () => {
    render(<Harness open />)
    const last = screen.getByText('last')
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByLabelText('first'))
    fireEvent.keyDown(screen.getByLabelText('first'), { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })

  it('closes on Escape', () => {
    const onClose = vi.fn()
    render(<Harness open onClose={onClose} />)
    fireEvent.keyDown(screen.getByLabelText('first'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

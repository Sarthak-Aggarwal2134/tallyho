import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Findings } from '@shared/exploration'
import type { TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import { setApi } from '../../src/renderer/src/api'
import { useUi } from '../../src/renderer/src/store'
import { ExplorationTab, FindingsMark } from '../../src/renderer/src/testing/ExplorationTab'
import { createLog, FOLDER } from '../shared/testing/log'

let log: ReturnType<typeof createLog>
const openFile = vi.fn(async () => undefined)
const state = useUi.getState()
beforeEach(() => {
  log = createLog()
  openFile.mockClear()
  setApi({ system: { openFile } } as unknown as TdApi)
  useUi.setState({ ...state, tickets: { T: { id: 'T', source: 'manual', key: 'TD-1', title: 'x', sessionId: 's', worktreePath: FOLDER, createdAt: 1, updatedAt: 1, done: false } }, events: {}, selectedId: 'T' }, true)
})
afterEach(() => {
  cleanup()
  setApi(null)
})
const show = (findings: Findings | null): void => {
  useUi.setState({ events: { T: log.events } })
  render(<ExplorationTab ticketId="T" findings={findings} />)
}
const says = () => within(screen.getByRole('region', { name: 'Claude says' }))
const saw = () => within(screen.getByRole('region', { name: 'Seen by the app' }))

describe('the Exploration tab', () => {
  it('keeps what Claude says and what the app saw apart, and says when a file was not seen open', () => {
    log.call('Read', { file_path: `${FOLDER}/src/export.ts` })
    const updatedAt = log.now()
    log.call('Edit', { file_path: `${FOLDER}/src/export.ts` })
    show({
      question: 'Why does it stop?',
      list: [
        { state: 'confirmed', text: 'It gives up after 30 s.', file: 'src/export.ts', line: 41 },
        { state: 'confirmed', text: 'The queue is full.', file: 'src/queue.ts' }
      ],
      updatedAt
    })
    const [first, second] = says().getAllByRole('listitem') as [HTMLElement, HTMLElement]
    expect(first.textContent).toBe('ConfirmedIt gives up after 30 s.src/export.ts:41')
    expect(second.textContent).toContain('not seen open')
    expect(says().getByText(/1 edit since/)).toBeTruthy()
    expect(saw().getByText('1 file opened, 0 commands, 0 helpers')).toBeTruthy()
    expect(saw().queryByText('Confirmed')).toBeNull()
    fireEvent.click(says().getByRole('button', { name: 'src/export.ts:41' }))
    expect(openFile).toHaveBeenCalledExactlyOnceWith(`${FOLDER}/src/export.ts`, 41)
  })

  it('shows every text as text', () => {
    log.call('Bash', { command: 'rg "<img src=x>" src' })
    show({ list: [{ state: 'likely', text: '<b>bold</b> https://example.com' }], updatedAt: 1 })
    expect(document.querySelector('.exploration b, .exploration img, .exploration a')).toBeNull()
    expect(screen.getByText('<b>bold</b> https://example.com')).toBeTruthy()
  })

  it('without findings the facts are there all the same, and it says when they are turned off', () => {
    log.run('git log --oneline')
    show(null)
    expect(says().getByText(/has not written down/)).toBeTruthy()
    expect(saw().getByText('git log --oneline')).toBeTruthy()
    cleanup()
    useUi.setState({ settings: { ...defaultSettings, claudeNotes: false } })
    render(<ExplorationTab ticketId="T" findings={null} />)
    expect(says().getByText(/not asked for its findings/)).toBeTruthy()
  })

  it('shows the first of a long list, and the rest on a click', () => {
    for (let i = 0; i < 20; i++) log.run(`rg word${i} src`)
    show(null)
    const list = () => saw().getByRole('list', { name: 'Searches and looks' })
    expect(within(list()).getAllByRole('listitem')).toHaveLength(12)
    fireEvent.click(saw().getByRole('button', { name: 'Show all 20' }))
    expect(within(list()).getAllByRole('listitem')).toHaveLength(20)
  })

  it('has its number on the tab, with a word for a screen reader', () => {
    render(<FindingsMark count={7} />)
    expect(document.body.textContent).toBe('7 findings')
  })
})

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { Refusal, TdApi, TestingNotes } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import { judgeTesting, type Testing } from '@shared/testing/judge'
import type { CodeLook } from '@shared/testing/look'
import type { PlanStep } from '@shared/testing/plan'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { useUi } from '../../src/renderer/src/store'
import { LOOK_EVERY_MS, useTesting, useTestingStore } from '../../src/renderer/src/testing/testingStore'
import { ColumnTests } from '../../src/renderer/src/testing/ColumnTests'
import { TestingPage } from '../../src/renderer/src/testing/TestingPage'
import { TestingTab, TestMark } from '../../src/renderer/src/testing/TestingTab'
import { countLine, shortLine, signOf } from '../../src/renderer/src/testing/testingWords'
import { createLog, FAILS, FOLDER, type RunOptions } from '../shared/testing/log'

const TESTS = 'npx vitest run'
const TYPES = 'npm run typecheck'
const ticket: Ticket = { id: 'T', source: 'manual', key: 'TD-1', title: 'Retry', sessionId: 's', worktreePath: FOLDER, createdAt: 1, updatedAt: 1, done: false }
let log: ReturnType<typeof createLog>
let look: Mock<(id: string) => Promise<CodeLook>>
let tree: string

const state = useUi.getState()
beforeEach(() => {
  vi.useFakeTimers()
  log = createLog()
  tree = 'A'
  look = vi.fn(async () => ({ at: log.now(), tree }))
  setApi({ testing: { look } } as unknown as TdApi)
  useUi.setState({ ...state, tickets: { T: ticket }, events: {}, running: ['T'], selectedId: 'T' }, true)
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.useRealTimers()
})

function Page() {
  const testing = useTesting('T')
  return (
    <>
      <span data-testid="mark">{testing.steps.length > 0 && <TestMark testing={testing} />}</span>
      <TestingTab ticketId="T" testing={testing} />
    </>
  )
}
const settle = (ms = 0): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const show = (): void => act(() => useUi.setState({ events: { T: [...log.events] } }))
const ran = (command: string, o: RunOptions = {}): void => {
  log.run(command, o)
  show()
}
const setVisible = (to: 'visible' | 'hidden'): void => {
  Object.defineProperty(document, 'visibilityState', { value: to, configurable: true })
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
}
const entries = (): HTMLElement[] => within(screen.getByRole('list', { name: 'What was tested' })).getAllByRole('button').filter((b) => b.matches('.test-entry'))
const node = (name: RegExp): HTMLElement => screen.getByRole('button', { name })

describe('a green sign', () => {
  it('comes only after a look at the code, and goes with the next look that finds another one', async () => {
    render(<Page />)
    ran(TYPES)
    expect(node(/typecheck/).getAttribute('aria-label')).toBe('npm run typecheck, looking at the code')
    await settle()
    expect(node(/^npm run typecheck, passed, 12 passed$/)).toBeTruthy()
    tree = 'B'
    await settle(LOOK_EVERY_MS)
    expect(node(/^npm run typecheck, out of date, The code changed since\.$/)).toBeTruthy()
    expect(screen.getByText('The code changed since.')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Out of date')
  })

  it('rests with a hidden window, where nobody sees it, and is judged anew when it comes back', async () => {
    render(<Page />)
    ran(TYPES)
    await settle()
    expect(node(/typecheck, passed/)).toBeTruthy()
    setVisible('hidden')
    // No green is left standing, and what happens now is not worked out.
    expect(node(/typecheck, looking at the code/)).toBeTruthy()
    ran(TYPES, { error: 'Exit code 1' })
    ran(TESTS)
    expect(node(/typecheck, looking at the code/)).toBeTruthy()
    expect(entries()).toHaveLength(1)
    setVisible('visible')
    expect(entries()).toHaveLength(2)
    expect(node(/typecheck, failed/)).toBeTruthy()
    await settle()
    expect(node(/npx vitest run, passed/)).toBeTruthy()
  })

  it('is worked out only for somebody who shows it', () => {
    log.run(TYPES, { error: 'Exit code 1' })
    show()
    const seen: number[] = []
    function Uses({ isShown }: { isShown: boolean }) {
      const t = useTesting('T', isShown)
      seen.push(t.steps.length)
      return null
    }
    const { rerender } = render(<Uses isShown={false} />)
    expect(seen.at(-1)).toBe(0)
    rerender(<Uses isShown />)
    expect(seen.at(-1)).toBe(1)
    rerender(<Uses isShown={false} />)
    expect(seen.at(-1)).toBe(0)
  })

  it('is grey again after an edit, until a look that began after it', async () => {
    render(<Page />)
    ran(TYPES)
    await settle()
    expect(look).toHaveBeenCalledTimes(1)
    log.call('Edit', { file_path: `${FOLDER}/a.ts` })
    show()
    expect(node(/looking at the code/)).toBeTruthy()
    await settle()
    expect(look).toHaveBeenCalledTimes(2)
  })

  it('is forgotten while the window is hidden, and nothing is looked at then', async () => {
    render(<Page />)
    ran(TYPES)
    await settle()
    setVisible('hidden')
    expect(node(/looking at the code/)).toBeTruthy()
    look.mockClear()
    await settle(LOOK_EVERY_MS * 3)
    expect(look).not.toHaveBeenCalled()
    setVisible('visible')
    await settle()
    expect(look).toHaveBeenCalledTimes(1)
    expect(node(/passed/)).toBeTruthy()
  })

  it('is forgotten when nobody shows it any more, and one look serves all who do', async () => {
    const first = render(<Page />)
    const second = render(<Page />)
    ran(TYPES)
    await settle()
    expect(look).toHaveBeenCalledTimes(1)
    first.unmount()
    expect(useTestingStore.getState().looks['T']).toBeTruthy()
    second.unmount()
    expect(useTestingStore.getState().looks).toEqual({})
    look.mockClear()
    await settle(LOOK_EVERY_MS * 2)
    expect(look).not.toHaveBeenCalled()
  })

  it('does not come when the look fails', async () => {
    look.mockRejectedValue(new Error('gone'))
    render(<Page />)
    ran(TYPES)
    await settle()
    expect(node(/cannot tell/)).toBeTruthy()
  })

  it('asks for no look while nothing depends on it', async () => {
    render(<Page />)
    ran(TYPES, { error: 'Exit code 2' })
    ran(`${TESTS} | tail`)
    await settle(LOOK_EVERY_MS)
    expect(look).not.toHaveBeenCalled()
  })
})

describe('the tab', () => {
  it('says that nothing was seen, and never calls a ticket without a plan tested', async () => {
    render(<Page />)
    expect(screen.getByText('Not tested')).toBeTruthy()
    expect(screen.getByText('The app has not seen a check in this ticket')).toBeTruthy()
    ran(TYPES, { output: '' })
    await settle()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Not tested')
    ran(TESTS)
    await settle()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Partly tested')
    expect(screen.getByText('No test plan yet')).toBeTruthy()
    expect(screen.getByTestId('mark').textContent).toContain('partly tested')
  })

  it('has the chain only with a plan: there it is one stop for Tab, arrows go from node to node, and Enter shows the runs', async () => {
    const plan = { steps: [{ name: 'Types', command: TYPES }, { name: 'Tests', command: TESTS }], updatedAt: 1 }
    setApi({ testing: { look, read: async () => ({ plan, ticks: [], findings: null }) } } as unknown as TdApi)
    render(<Page />)
    ran(TYPES)
    ran(TESTS, { error: `Exit code 1\n${FAILS}` })
    await settle()
    const [types, tests] = within(screen.getByRole('list', { name: 'Steps' })).getAllByRole('button') as [HTMLElement, HTMLElement]
    expect([types.tabIndex, tests.tabIndex]).toEqual([0, -1])
    expect(tests.getAttribute('aria-label')).toBe('Tests, step 2 of 2, failed, 1 failed, 11 passed')
    // The first one that failed is open.
    expect(tests.getAttribute('aria-expanded')).toBe('true')
    // What a run printed as failed stands at its step, also when the same was stopped after that.
    ran(TYPES, { output: 'src/a.ts(1,1): error TS2322: no' })
    ran(TYPES, { response: { interrupted: true }, output: '' })
    await settle()
    expect(screen.getByText(/^An earlier run, .+: cannot tell\. It ended well, and still its output tells of an error\./)).toBeTruthy()
    act(() => types.focus())
    fireEvent.keyDown(types, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tests)
    expect([types.tabIndex, tests.tabIndex]).toEqual([-1, 0])
    fireEvent.keyDown(tests, { key: 'Home' })
    fireEvent.click(types)
    expect(types.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(types.getAttribute('aria-controls') ?? '')?.textContent).toContain('Main')
    fireEvent.click(types)
    expect(types.getAttribute('aria-expanded')).toBe('false')
    useTestingStore.setState({ notes: {}, looks: {} })
  })

  describe('without a plan', () => {
    const oneOff = (n: number): string => `python3 - <<'E'\nopen('shop/a.py', 'w').write('${n}')\nE\n.venv/bin/pytest tests/unit/test_a.py -q 2>&1 | tail -1`
    const LAST = 'What was left of the output of the line says 11 passed. A failure can have been cut away. How it ended was hidden by "| tail".'
    it('is a list of what was tested, once each, and the last one that failed is open', async () => {
      render(<Page />)
      for (let i = 0; i < 11; i++) ran(oneOff(i), { output: `${i + 1} passed in 0.31s\n`, ...(i === 10 && { agentId: 'h1' }) })
      ran(TESTS, { error: `Exit code 1\n${FAILS}` })
      await settle()
      expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull()
      const [red, doubt, ...more] = entries() as [HTMLElement, HTMLElement]
      expect(more).toEqual([])
      expect([red.getAttribute('aria-label'), doubt.getAttribute('aria-label')]).toEqual(['npx vitest run, failed, 1 failed, 11 passed', `pytest tests/unit/test_a.py, cannot tell, ${LAST}, 11 runs`])
      expect([red, doubt].map((e) => e.getAttribute('aria-expanded'))).toEqual(['true', 'false'])
      expect(screen.getByText(LAST)).toBeTruthy()
      // No wall of code by itself.
      expect(document.querySelector('.testing-tab')?.textContent).not.toContain('python3 -')
      fireEvent.click(doubt)
      expect([red, doubt].map((e) => e.getAttribute('aria-expanded'))).toEqual(['false', 'true'])
      const runs = [...document.getElementById(doubt.getAttribute('aria-controls')!)!.querySelectorAll('li')]
      expect(runs[0]?.textContent).toMatch(/says 11 passed\.[^]*Helper/)
      expect(runs.length).toBeLessThanOrEqual(11)
      fireEvent.click(doubt)
      expect(doubt.getAttribute('aria-expanded')).toBe('false')
    })
    it('says the last run beside a failure that nobody has taken back, and an earlier doubt beside a pass', async () => {
      render(<Page />)
      ran(TESTS, { error: `Exit code 1\n${FAILS}` })
      ran(`${TESTS} | tail -1`)
      await settle()
      expect(entries()).toHaveLength(1)
      expect(screen.getByText(/^The last run, .+: cannot tell\. What was left of its output says 12 passed\./)).toBeTruthy()
      // Whoever only hears the name of it hears that too.
      expect(node(/^npx vitest run, failed, 1 failed, 11 passed, 2 runs, the last run: cannot tell, What was left/)).toBeTruthy()
      ran('npx jest --cache | tail -1')
      ran('npx jest --no-cache')
      await settle()
      expect(node(/^npx jest, passed, 12 passed, 2 runs, an earlier run: cannot tell, What was left of its output says 12 passed\./)).toBeTruthy()
      expect(screen.getByText(/^An earlier run, .+: cannot tell\./)).toBeTruthy()
    })
    it('shows the first twelve of sixty, and all of them on a press', async () => {
      render(<Page />)
      for (let i = 0; i < 60; i++) log.run(`${TESTS} tests/a${i}.test.ts`, i === 3 ? { error: 'Exit code 1' } : {})
      show()
      await settle()
      expect(entries()).toHaveLength(12)
      // The failure is never among those that are left out.
      expect(entries()[0]?.getAttribute('aria-label')).toMatch(/a3\.test\.ts, failed/)
      fireEvent.click(screen.getByRole('button', { name: 'Show all 60' }))
      expect(entries()).toHaveLength(60)
    })
    it('has a failure that was only printed in sight and in the name, whatever ran since, and never behind "Show all"', async () => {
      render(<Page />)
      for (let i = 0; i < 14; i++) log.run(`${TESTS} tests/red${i}.test.ts | tail -4`, { output: FAILS })
      for (let i = 0; i < 6; i++) log.run(`${TESTS} tests/a${i}.test.ts`)
      log.run(`${TESTS} tests/red3.test.ts`, { response: { interrupted: true }, output: '' })
      show()
      await settle()
      const names = entries().map((e) => e.getAttribute('aria-label'))
      expect(names).toHaveLength(14)
      for (const name of names) expect(name).toMatch(/red\d+\.test\.ts, cannot tell, .*1 failed, 11 passed/)
      expect(screen.getByText(/^An earlier run, .+: cannot tell\. What was left of its output says 1 failed, 11 passed\./)).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Show all 20' })).toBeTruthy()
    })
    it('says where it ran when the same ran in two places, and what runs now', async () => {
      render(<Page />)
      ran('cd web && npm test', { dir: 'web' })
      ran('cd api && npm test', { dir: 'api', isOpen: true })
      await settle()
      expect(entries().map((e) => e.getAttribute('aria-label'))).toEqual(['npm test in api, running', 'npm test in web, passed, 12 passed'])
      expect(entries()[0]!.querySelector('.is-running')).toBeTruthy()
    })
  })

  it('says a change once, and not that it is looking', async () => {
    render(<Page />)
    ran(TYPES)
    await settle()
    const said = screen.getByRole('status')
    expect(said.textContent).toBe('npm run typecheck: Passed')
    log.call('Edit', { file_path: `${FOLDER}/a.ts` })
    show()
    await settle()
    expect(said.textContent).toBe('npm run typecheck: Passed')
    ran(TYPES, { error: 'Exit code 2' })
    await settle()
    expect(said.textContent).toBe('npm run typecheck: Failed')
  })

  it('says what is known of a run that proves nothing, without a colour', async () => {
    render(<Page />)
    ran(`${TESTS} | tail -5`)
    await settle()
    const said = screen.getAllByText('What was left of its output says 12 passed. A failure can have been cut away. How it ended was hidden by "| tail".')
    expect(said).toHaveLength(1)
    expect(said[0]!.closest('li')?.querySelector('.test-node')?.className).toContain('is-unclear')
    expect(document.querySelector('.testing-tab .is-passed')).toBeNull()
  })

  it('shows a command as text, on one line', async () => {
    render(<Page />)
    ran('npm run lint -- "<b>x</b>\u202e"')
    await settle()
    expect(document.querySelector('.testing-tab b b')).toBeNull()
    expect(screen.getAllByText('npm run lint -- "<b>x</b>"').length).toBeGreaterThan(0)
  })
})

describe('runs from before the app kept results', () => {
  const DAY = 86_400_000
  const old = (n: number): void => {
    for (let i = 0; i < n; i++) log.run(`${TESTS} tests/a${i}.test.ts | tail -1`, { isBare: true })
    show()
  }
  it('are one quiet line that opens to the list, and no question anywhere', async () => {
    vi.setSystemTime(log.now() + 4 * DAY)
    render(<Page />)
    old(11)
    await settle()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('No result recorded')
    const line = screen.getByRole('button', { name: /^11 runs from before the app kept results, the last on \d+ \w+$/ })
    expect(line.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.is-unclear')).toBeNull()
    expect(document.querySelector('.testing-tab')?.textContent).not.toMatch(/cannot tell/i)
    expect(screen.queryByText(/tests\/a10/)).toBeNull()
    fireEvent.click(line)
    expect(line.getAttribute('aria-expanded')).toBe('true')
    const list = document.getElementById(line.getAttribute('aria-controls')!)!
    // The last one first, and none of them has a sign.
    expect(list.querySelector('li')?.textContent).toContain('tests/a10.test.ts')
    expect(list.querySelector('.test-node')).toBeNull()
    expect(look).not.toHaveBeenCalled()
  })
  it('of today have their time, and one alone is one', async () => {
    vi.setSystemTime(log.now() + 5000)
    render(<Page />)
    old(1)
    expect(screen.getByRole('button', { name: /^1 run from before the app kept results, at \d\d:\d\d$/ })).toBeTruthy()
  })
  it('stand below what is known today, and in the header of a column there is nothing of them', async () => {
    render(<Page />)
    old(2)
    const column = render(<ColumnTests ticketId="T" ticketKey="TD-1" onOpen={() => undefined} />)
    expect(column.container.textContent).toBe('')
    ran(TYPES, { output: '' })
    await settle()
    // Types are no test: of those there is still no result.
    expect([screen.getByRole('heading', { level: 2 }).textContent, column.container.textContent]).toEqual(['No result recorded', 'Tests: no result recorded'])
    expect(document.querySelector('.is-unclear')).toBeNull()
    ran(TESTS)
    await settle()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Partly tested')
    expect(screen.getByRole('button', { name: /^2 runs from before/ })).toBeTruthy()
    expect(column.container.textContent).toBe('Tests 1 passed')
  })
})

describe('the whole command of a run', () => {
  const LINES = ["python3 - <<'E'", "s = open('shop/a.py').read()", '    # one', '    # two', 'E', 'npx vitest run 2>&1 | tail -1']
  const copyCommand = vi.fn<TdApi['testing']['copyCommand']>(async () => ({ copied: true }))
  const text = (): string => document.querySelector('.test-command pre')?.textContent ?? ''
  const open = async (command: string): Promise<void> => {
    copyCommand.mockClear()
    setApi({ testing: { look, copyCommand } } as unknown as TdApi)
    render(<Page />)
    ran(command)
    await settle()
    fireEvent.click(entries()[0]!)
  }
  it('is three lines at first, then all of it with its own line breaks', async () => {
    await open(LINES.join('\n'))
    expect(text()).toBe(LINES.slice(0, 3).join('\n'))
    const more = screen.getByRole('button', { name: 'Show all 6 lines' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(more)
    expect(text()).toBe(LINES.join('\n'))
    fireEvent.click(screen.getByRole('button', { name: 'Show three lines' }))
    expect(text()).toBe(LINES.slice(0, 3).join('\n'))
  })
  it('that is one long line is short at first too, and one that is short has no button for more', async () => {
    const long = `npx vitest run ${Array.from({ length: 60 }, (_, i) => `tests/part${i}.test.ts`).join(' ')}`
    await open(long)
    expect(text().length).toBeLessThan(400)
    fireEvent.click(screen.getByRole('button', { name: 'Show all of it' }))
    expect(text()).toBe(long)
    cleanup()
    log = createLog()
    await open(`${TESTS} | tail`)
    expect(text()).toBe(`${TESTS} | tail`)
    expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull()
  })
  it('is copied by main, which is told only the run', async () => {
    await open(LINES.join('\n'))
    const copy = screen.getByRole('button', { name: /^Copy the command/ })
    fireEvent.click(copy)
    await settle()
    expect(copyCommand).toHaveBeenCalledExactlyOnceWith('T', 'u1')
    expect(within(copy.closest('.test-command') as HTMLElement).getByRole('status').textContent).toBe('Copied')
    for (const [more, words] of [[{ hasSigns: true }, 'Copied. A sign stands for each character that nobody would see.'], [{ isOther: true }, 'Copied. Claude asked for this one, and a hook of yours made another command of it.']] as const) {
      copyCommand.mockResolvedValueOnce({ copied: true, ...more })
      fireEvent.click(copy)
      await settle()
      expect(within(copy.closest('.test-command') as HTMLElement).getByRole('status').textContent).toBe(words)
    }
    copyCommand.mockClear()
    copyCommand.mockResolvedValueOnce({ refused: 'This command is not in the log any more.' })
    fireEvent.click(copy)
    await settle()
    expect(screen.getByText('This command is not in the log any more.')).toBeTruthy()
  })
  it('of which the log has only the beginning says so, and is not copied', async () => {
    await open(`${TESTS} && echo xx… [4000 characters, SHA-256 ${'a1'.repeat(32)}]`)
    expect(text()).toBe(`${TESTS} && echo xx…`)
    expect(screen.getByText('The app kept only the beginning of this command.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Copy/ })).toBeNull()
  })
  it('stands behind each run from before the app kept results too, which has the short one by itself', async () => {
    copyCommand.mockClear()
    setApi({ testing: { look, copyCommand } } as unknown as TdApi)
    render(<Page />)
    ran(LINES.join('\n'), { isBare: true })
    fireEvent.click(screen.getByRole('button', { name: /^1 run from before/ }))
    const run = screen.getByRole('button', { name: /^npx vitest run/ })
    expect(document.querySelector('.test-command')).toBeNull()
    fireEvent.click(run)
    expect(text()).toBe(LINES.slice(0, 3).join('\n'))
  })
})

describe('the words and the sign for the whole', () => {
  const steps: PlanStep[] = [{ name: 'Types', command: TYPES }, { name: 'Look', how: 'x' }]
  const judge = (ticks: Array<{ key: string; at: number; tree: string }>, list = steps) =>
    judgeTesting({ events: log.events, plan: { steps: list, updatedAt: 1 }, ticks, look: { at: 1e9, tree: 'A' }, isAlive: true, folder: FOLDER })
  it('is green only when the app saw all of it: with a tick of the user it has the sign of a tick', () => {
    log.run(TYPES)
    expect(signOf(judge([], steps.slice(0, 1)))).toBe('passed')
    const ticked = judge([{ key: `hand\u0002Look\u0002x`, at: 5, tree: 'A' }])
    expect([ticked.overall, signOf(ticked)]).toEqual(['tested', 'ticked'])
    expect(countLine(ticked, 0)).toMatch(/^1 passed, 1 ticked by you, on the code of /)
  })
  it('a run that failed outside the plan is named with its command, in the line and in the header of a column too', () => {
    log.run(TYPES)
    log.run(TESTS, { error: `Exit code 1\n${FAILS}` })
    const t = judgeTesting({ events: log.events, plan: { steps: [{ name: 'Types', command: TYPES }], updatedAt: 1 }, ticks: [], look: { at: 1e9, tree: 'A' }, isAlive: true, folder: FOLDER })
    expect([signOf(t), shortLine(t), countLine(t, 0)]).toEqual(['failed', 'Checks 1 of 1, 1 failed outside the plan', '1 of 1 passed · 1 failed outside the plan'])
    show()
    render(<TestingTab ticketId="T" testing={t} />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Failing')
    expect(screen.getByText(/Failed outside the plan/).textContent).toMatch(/^Failed outside the plan: npx vitest run \(.+\)$/)
  })
  it('a failed step that was taken out is told in the header of a column too, and is never green', () => {
    log.run(TESTS, { error: 'Exit code 1' })
    log.run(TYPES)
    const t = judgeTesting({ events: log.events, plan: { steps: steps.slice(0, 1), updatedAt: 1, removed: [{ step: { name: 'Unit', command: TESTS }, at: log.now() }] }, ticks: [], look: { at: 1e9, tree: 'A' }, isAlive: true, folder: FOLDER })
    expect([signOf(t), shortLine(t), countLine(t, 0)]).toEqual(['failed', 'Checks 1 of 1, 1 failed and taken out', '1 of 1 passed · 1 failed and taken out'])
  })
  it('the header of a column speaks of tests alone, and never sounds better than the tab', () => {
    const free = (): Testing => judgeTesting({ events: log.events, plan: null, ticks: [], look: { at: 1e9, tree: 'A' }, isAlive: true, folder: FOLDER })
    log.run(TYPES, { output: '' })
    expect(shortLine(free())).toBe('Not tested')
    log.run(TESTS)
    expect(shortLine(free())).toBe('Tests 1 passed')
    log.run('npx eslint .', { error: 'Exit code 1' })
    expect(shortLine(free())).toBe('Tests 1 passed, 1 other check failed')
    log.run('make -C web test | tail', { output: FAILS })
    expect(shortLine(free())).toBe('Tests 1 passed, 1 other check failed, 1 may have failed')
    log = createLog()
    log.run('make -C web test | tail', { output: FAILS })
    expect(shortLine(free())).toBe('Tests: cannot tell, 1 may have failed')
    log.run('npx eslint .', { isOpen: true })
    expect(shortLine(free())).toBe('Checks are running')
    log.run(TESTS, { isOpen: true })
    expect(shortLine(free())).toBe('Tests are running')
  })
  it('counts what is left', () => {
    log.run(TYPES, { error: 'Exit code 1' })
    expect(countLine(judge([]), 0)).toBe('0 of 2 passed · 1 failed · 1 left')
    expect(shortLine(judge([]))).toBe('Checks 0 of 2, 1 check failed')
  })
})

describe('the plan, the ticks and the button', () => {
  const byHand: PlanStep = { name: 'Look at 420 px', how: 'No row may be cut.' }
  const key = 'hand\u0002Look at 420 px\u0002No row may be cut.'
  const plan = { steps: [{ name: 'Types', command: TYPES }, byHand], updatedAt: 1 }
  let notes: TestingNotes
  const tick = vi.fn(async (_id: string, k: string, on: boolean): Promise<TestingNotes | Refusal> => (notes = { plan, ticks: on ? [{ key: k, at: 1, tree }] : [], findings: null }))
  const askRuns = vi.fn(async () => undefined)
  const askTestPlan = vi.fn(async () => undefined)
  const prefillPending = vi.fn(async () => false)
  function Whole() {
    return <TestingPage ticketId="T" testing={useTesting('T')} />
  }
  beforeEach(() => {
    notes = { plan, ticks: [], findings: null }
    tick.mockClear()
    askRuns.mockReset().mockResolvedValue(undefined)
    useTestingStore.setState({ notes: {}, looks: {} })
    prefillPending.mockReset().mockResolvedValue(false)
    setApi({ testing: { look, read: async () => notes, tick, askRuns, askTestPlan }, terminal: { prefillPending }, system: { onNotice: () => () => undefined } } as unknown as TdApi)
  })

  it('a tick is the click of the user, has its own sign and never the green one, and can be taken back', async () => {
    render(<Whole />)
    ran(TYPES)
    await settle()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Waits for you')
    fireEvent.click(screen.getByRole('button', { name: 'I checked it: Look at 420 px' }))
    await settle()
    expect(tick).toHaveBeenCalledExactlyOnceWith('T', key, true)
    const heading = screen.getByRole('heading', { level: 2 })
    expect([heading.textContent, heading.className]).toEqual(['Tested', 'test-overall is-ticked'])
    expect(node(/Look at 420 px, step 2 of 2, you ticked it/).querySelector('.test-node')?.className).toContain('is-ticked')
    tree = 'B'
    await settle(LOOK_EVERY_MS)
    expect(node(/Look at 420 px, step 2 of 2, out of date/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'I checked it: Look at 420 px' }))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Take the tick back: Look at 420 px' }))
    await settle()
    expect(tick).toHaveBeenLastCalledWith('T', key, false)
  })

  it('says why a tick was not taken', async () => {
    tick.mockResolvedValueOnce({ refused: 'The app cannot look at the code now.' })
    render(<Whole />)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'I checked it: Look at 420 px' }))
    await settle()
    expect(screen.getByRole('alert').textContent).toBe('The app cannot look at the code now.')
  })

  it('asks Claude only on a click, and only while a command is left', async () => {
    render(<Whole />)
    await settle()
    expect(askRuns).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Ask Claude to run what is left' }))
    await settle()
    expect(askRuns).toHaveBeenCalledExactlyOnceWith('T')
    expect(screen.getByText(/Press Enter to send it/)).toBeTruthy()
    ran(TYPES)
    await settle()
    expect(screen.queryByRole('button', { name: 'Ask Claude to run what is left' })).toBeNull()
  })

  it('says where to press Enter when the terminal is in a window of its own, also once it comes back', async () => {
    act(() => useUi.getState().setOut(['T']))
    render(<Whole />)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Ask Claude to run what is left' }))
    await settle()
    expect(screen.getByText(/^Queued/).textContent).toBe('Queued. It will be typed into the terminal when Claude Code is ready. Press Enter in its own window to send it.')
    act(() => useUi.getState().setOut([]))
    expect(screen.getByText(/^Queued/).textContent).toMatch(/Press Enter to send it\.$/)
  })

  it('a second press, as by the Enter that sends the request, asks nothing again', async () => {
    render(<Whole />)
    await settle()
    const button = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('button', { name: 'Ask Claude to run what is left' })
    prefillPending.mockResolvedValue(true)
    button().focus()
    fireEvent.click(button())
    // At once, before anybody has answered.
    expect(button().disabled).toBe(true)
    fireEvent.click(button())
    await settle()
    // The keyboard is with the words that say what comes next, so an Enter presses nothing.
    expect(document.activeElement?.textContent).toMatch(/^Queued/)
    await settle(3000)
    expect(button().disabled).toBe(true)
    // It was typed, and waits in the terminal for the Enter of the user.
    prefillPending.mockResolvedValue(false)
    await settle(1100)
    expect(button().disabled).toBe(false)
    expect(document.activeElement).not.toBe(button())
    expect(askRuns).toHaveBeenCalledTimes(1)
  })

  it('can be pressed again when the request could not be typed', async () => {
    askRuns.mockRejectedValueOnce(new Error('Session not running'))
    render(<Whole />)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Ask Claude to run what is left' }))
    await settle()
    expect(screen.getByRole('alert').textContent).toBe('Session not running. Resume it first.')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ask Claude to run what is left' }).disabled).toBe(false)
  })

  it('reads the plan again when Claude has written, and shows its word as its word', async () => {
    render(<Whole />)
    await settle()
    notes = { plan: { steps: [{ name: 'Lint', command: 'npm run lint', saysPassed: true }], updatedAt: 2 }, ticks: [], findings: null }
    log.add({ kind: 'summary-updated', at: log.later(), sessionId: 's' })
    show()
    await settle()
    expect(node(/Lint, step 1 of 1, waiting/)).toBeTruthy()
    expect(screen.getByText('Claude says it passed. The app saw no run.')).toBeTruthy()
  })

  it('with the switch off there is no plan, whatever was written before, and none can be asked for', async () => {
    useUi.setState({ settings: { ...defaultSettings, claudeNotes: false } })
    render(<Whole />)
    ran(TYPES)
    await settle()
    expect(screen.getByText('No test plan yet')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /I checked it/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ask Claude for a test plan' })).toBeNull()
    expect(screen.getByText('Claude writes one only with "Let Claude write the test plan and findings" on in Settings.')).toBeTruthy()
  })

  describe('without a plan', () => {
    const ask = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('button', { name: 'Ask Claude for a test plan' })
    beforeEach(() => {
      notes = { plan: null, ticks: [], findings: null }
      askTestPlan.mockReset().mockResolvedValue(undefined)
    })
    it('the next step is to ask Claude for one: only on a click, and off until it is typed', async () => {
      render(<Whole />)
      ran(TYPES)
      await settle()
      expect(askTestPlan).not.toHaveBeenCalled()
      expect(screen.queryByRole('button', { name: 'Ask Claude to run what is left' })).toBeNull()
      prefillPending.mockResolvedValue(true)
      ask().focus()
      fireEvent.click(ask())
      expect(ask().disabled).toBe(true)
      fireEvent.click(ask())
      await settle()
      expect(askTestPlan).toHaveBeenCalledExactlyOnceWith('T')
      expect(askRuns).not.toHaveBeenCalled()
      // An Enter presses nothing: the keyboard is with the words that say what comes next.
      expect(document.activeElement?.textContent).toMatch(/^Queued/)
      // It was typed and sent, and the plan is there.
      prefillPending.mockResolvedValue(false)
      notes = { plan, ticks: [], findings: null }
      log.add({ kind: 'summary-updated', at: log.later(), sessionId: 's' })
      show()
      await settle(1100)
      expect(screen.queryByText(/^Queued/)).toBeNull()
      expect(screen.queryByRole('button', { name: 'Ask Claude for a test plan' })).toBeNull()
    })
    it('says that Resume comes first while no session runs, and types nothing', async () => {
      useUi.setState({ running: [] })
      render(<Whole />)
      ran(TYPES)
      await settle()
      const words = 'Resume the session first: this is typed into it.'
      expect(screen.getByText(words)).toBeTruthy()
      expect([ask().getAttribute('aria-disabled'), document.getElementById(ask().getAttribute('aria-describedby')!)?.textContent]).toEqual(['true', words])
      fireEvent.click(ask())
      await settle()
      expect(askTestPlan).not.toHaveBeenCalled()
      act(() => useUi.setState({ running: ['T'] }))
      expect(screen.queryByText(words)).toBeNull()
    })
    it('says why Claude was not asked, as while it waits for an answer', async () => {
      askTestPlan.mockRejectedValueOnce(new Error('Claude Code may have a question open.'))
      render(<Whole />)
      await settle()
      fireEvent.click(ask())
      await settle()
      expect(screen.getByRole('alert').textContent).toBe('Claude Code may have a question open.')
      expect(ask().disabled).toBe(false)
    })
    it('is offered only once it is known that there is none', async () => {
      let answer: (n: TestingNotes) => void = () => undefined
      setApi({ testing: { look, read: () => new Promise<TestingNotes>((r) => (answer = r)) }, terminal: { prefillPending }, system: { onNotice: () => () => undefined } } as unknown as TdApi)
      render(<Whole />)
      await settle()
      expect(screen.queryByRole('button', { name: 'Ask Claude for a test plan' })).toBeNull()
      answer({ plan: null, ticks: [], findings: null })
      await settle()
      expect(ask()).toBeTruthy()
    })
    it('is no step of a ticket that was never started, or that is done', async () => {
      const unstarted: Ticket = { ...ticket }
      delete unstarted.sessionId
      for (const T of [unstarted, { ...ticket, done: true }]) {
        useUi.setState({ tickets: { T } })
        render(<Whole />)
        await settle()
        expect(screen.queryByRole('button', { name: 'Ask Claude for a test plan' })).toBeNull()
        cleanup()
      }
    })
  })
})

// The strip with the meetings: what it says at which moment, that a press and nothing else opens or reads, and that it leaves the keyboard
// and the terminal alone.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MINUTE, type Meeting, type MeetingOpened, type MeetingsView } from '@shared/meetings'
import { defaultSettings } from '@shared/settings'
import App from '../../src/renderer/src/App'
import { setApi } from '../../src/renderer/src/api'
import { MeetingStrip } from '../../src/renderer/src/meetings/MeetingStrip'
import { clock } from '../../src/renderer/src/meetings/meetingWords'
import { onMeetingNews, setMeetings } from '../../src/renderer/src/meetings/meetingsStore'
import { SETTLES_MS } from '../../src/renderer/src/meetings/useStrip'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { ARM_MS } from '../../src/renderer/src/questions/useArmed'
import { MeetingsSection } from '../../src/renderer/src/settings/MeetingsSection'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const at = (h: number, m = 0, day = 28): number => new Date(2026, 11, day, h, m).getTime()
const NOW = at(11, 52)
const meeting = (id: string, start: number, minutes = 30, over: Partial<Meeting> = {}): Meeting => ({ id, title: id, start, end: start + minutes * MINUTE, answer: 'yes', opens: 'call', ...over })
const DAY = [meeting('Standup', at(11, 34), 30), meeting('PRD review', at(12)), meeting('Design sync', at(15), 30, { answer: 'open' }), meeting('Planning', at(10, 0, 29), 60)]
const view = (over: Partial<MeetingsView> = {}): MeetingsView => ({ from: 'mac', ways: { mac: { ok: true }, claude: { ok: true } }, meetings: DAY, readAt: NOW, calendars: [], ...over })

const calls = { use: vi.fn(async () => ({ ok: true as const })), again: vi.fn(async () => undefined), open: vi.fn<(id: string) => Promise<MeetingOpened>>(async () => ({ ok: true })), goTo: vi.fn(async () => undefined) }
let said: string[]
let off: () => void

/** Time goes by, and what waits for it happens. */
const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
function show(v: MeetingsView): void {
  act(() => setMeetings(v))
  pass(SETTLES_MS)
}
function open(v: MeetingsView): void {
  setMeetings(v)
  render(<MeetingStrip />)
  pass(SETTLES_MS)
}
const strip = (): HTMLElement => screen.getByRole('region', { name: 'Meetings' })
const shown = (): string[] => [...strip().querySelectorAll<HTMLElement>('.meeting')].map((b) => b.textContent ?? '')

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
  useUi.setState(useUi.getInitialState(), true)
  const base = createPreviewApi({ empty: true })
  for (const f of Object.values(calls)) f.mockClear()
  setApi({ ...base, meetings: { ...base.meetings, ...calls } })
  said = []
  off = onMeetingNews((text) => said.push(text))
})
afterEach(() => {
  off()
  cleanup()
  setMeetings(null)
  setApi(null)
  vi.useRealTimers()
})

describe('what the strip says', () => {
  it('the meetings of today in their order: one that runs with what is left, one in a few minutes, and those that come later', () => {
    open(view())
    expect(shown()).toEqual(['NowStandup12 min leftJoin', `${clock(at(12))}PRD reviewin 8 min`, `${clock(at(15))}Design sync`])
    expect([...strip().querySelectorAll('.meeting')].map((b) => b.className)).toEqual(['meeting is-now', 'meeting is-soon', 'meeting is-later'])
  })

  it('goes on by the clock alone: a meeting stands out, begins and is gone, and nothing is read for it', () => {
    open(view())
    pass(8 * MINUTE)
    expect(shown()).toEqual(['NowStandup4 min leftJoin', 'NowPRD review30 min leftJoin', `${clock(at(15))}Design sync`])
    pass(4 * MINUTE)
    expect(shown()[0]).toBe('NowPRD review26 min leftJoin')
    pass(26 * MINUTE)
    expect(shown()).toEqual([`${clock(at(15))}Design sync`])
    pass(at(14, 50) - Date.now())
    expect(shown()).toEqual([`${clock(at(15))}Design syncin 10 min`])
    expect([calls.again, calls.use, calls.open].map((f) => f.mock.calls)).toEqual([[], [], []])
  })

  it('after a sleep of the Mac it is right as soon as somebody is back, though no timer ran', () => {
    open(view())
    vi.setSystemTime(at(15, 10))
    act(() => void window.dispatchEvent(new Event('focus')))
    expect(shown()).toEqual(['NowDesign sync20 min leftJoin'])
  })

  it('with none left today it says so, and names the next one with its day', () => {
    open(view({ meetings: DAY.slice(3) }))
    expect(strip().textContent).toBe(`No more meetings todayTomorrow ${clock(at(10))}Planning`)
    show(view({ meetings: [] }))
    expect(strip().textContent).toBe('No more meetings today')
    // And with the new day it is one of today.
    show(view({ meetings: DAY.slice(3), readAt: at(23, 50) }))
    vi.setSystemTime(at(0, 1, 29))
    pass(MINUTE)
    expect(shown()).toEqual([`${clock(at(10))}Planning`])
  })

  it('the tip and the name say what a press does, and whether the user has answered', () => {
    open(view({ meetings: [...DAY.slice(2, 3), meeting('Check', at(16), 15, { opens: 'app' }), meeting('Page', at(17), 15, { opens: 'page', answer: 'maybe' })] }))
    const [design, check, page] = [...strip().querySelectorAll<HTMLElement>('.meeting')]
    expect(design!.title).toBe(`Design sync\nToday, ${clock(at(15))} to ${clock(at(15, 30))}\nYou have not answered.\nJoins the call in the browser.`)
    expect(design!.getAttribute('aria-label')).toBe(`Join Design sync, Today ${clock(at(15))}, You have not answered`)
    expect(design!.querySelector('.meeting-open')).not.toBeNull()
    expect(check!.title).toContain("It has no link to join: opens the Mac's Calendar.")
    expect(page!.title).toContain('You have answered with maybe.\nIt has no link to join: opens it in Google Calendar.')
  })

  it('a title is text, whatever is in it', () => {
    open(view({ meetings: [meeting('<img src=x onerror=alert(1)> https://evil.example', at(13))] }))
    expect(strip().querySelector('img, a')).toBeNull()
    expect(shown()[0]).toContain('<img src=x onerror=alert(1)>')
  })

  it('old ones say from when they are', () => {
    open(view({ readAt: NOW - 119 * MINUTE }))
    expect(strip().textContent).not.toContain('From')
    pass(2 * MINUTE)
    expect(strip().textContent).toContain(`From ${clock(NOW - 119 * MINUTE)}`)
    show(view({ readAt: at(20, 0, 25) }))
    expect(strip().textContent).toContain('From Friday 25 December')
  })

  it.each<[string, Partial<MeetingsView>, string]>([
    ['the last reading is of Friday', { readAt: at(17, 0, 25) }, 'Last read on Friday 25 December: there may be more by now'],
    ['it is of today, and old', { readAt: NOW - 121 * MINUTE }, `Last read at ${clock(NOW - 121 * MINUTE)}: there may be more by now`],
    ['there were more than are read at once', { isCut: true }, 'There may be more today than was read at once'],
    ['one could not be read', { unread: 1 }, 'One event could not be read'],
    ['nothing was read yet', { readAt: undefined }, 'Not read yet']
  ])('"No more meetings today" is said only when a reading of today says it, and not when %s', (_n, over, text) => {
    open(view({ meetings: DAY.slice(3), ...over }))
    expect(strip().textContent).toBe(`${text}Read againTomorrow ${clock(at(10))}Planning`)
    fireEvent.click(within(strip()).getByRole('button', { name: 'Read again' }))
    expect(calls.again).toHaveBeenCalledTimes(1)
    fireEvent.click(within(strip()).getByRole('button', { name: 'Meetings' }))
    expect(screen.getByRole('dialog').textContent).toContain(text)
    expect(document.body.textContent).not.toContain('No more meetings today')
  })

  it.each<[string, Partial<MeetingsView>, string]>([
    ['macOS asks', { doing: 'asking', meetings: [], readAt: undefined }, 'macOS is asking you now. Choose "Allow Full Access": the app only reads.'],
    ['it reads for the first time', { doing: 'reading', meetings: [], readAt: undefined }, 'Reading your meetings…'],
    ['macOS refuses', { meetings: [], trouble: { is: 'refused', text: 'macOS does not let the app read your calendar.' } }, 'macOS does not let the app read your calendar.Open System SettingsRead through Claude'],
    ['macOS has to ask once more', { meetings: [], trouble: { is: 'ask-again', text: 'macOS has to ask you once more.' } }, 'macOS has to ask you once more.Ask againRead through Claude'],
    ['no account is there', { meetings: [], trouble: { is: 'no-account', text: 'No account.' } }, 'No account.Add the accountRead through Claude'],
    ['it has stopped', { from: 'claude', meetings: [], trouble: { is: 'stopped', text: 'Claude Code did not answer in time.' } }, 'Stopped: Claude Code did not answer in time.Read again']
  ])('when %s', (_n, over, text) => {
    open(view(over))
    expect(strip().textContent).toBe(text)
  })

  it('a failure with meetings that are known leaves them there, and is said on the button of the day', () => {
    open(view({ trouble: { is: 'failed', text: 'x failed' } }))
    expect(shown()).toHaveLength(3)
    expect(within(strip()).getByRole('button', { name: 'Meetings: x failed' }).className).toContain('is-wrong')
  })

  it('a reading that goes on changes nothing of what is there', () => {
    open(view())
    const before = strip().innerHTML
    show(view({ doing: 'reading' }))
    expect(strip().innerHTML).toBe(before)
  })
})

describe('a press', () => {
  it('on a meeting opens that one, by its id', () => {
    open(view())
    fireEvent.click(within(strip()).getByRole('button', { name: /^Join PRD review/ }))
    expect(calls.open.mock.calls).toEqual([['PRD review']])
  })

  it('right after the strip has changed under the pointer is not meant for what is there now', () => {
    open(view())
    act(() => void vi.advanceTimersByTime(12 * MINUTE))
    const first = strip().querySelector<HTMLElement>('.meeting')!
    expect(first.textContent).toContain('PRD review')
    fireEvent.click(first)
    expect(calls.open).not.toHaveBeenCalled()
    pass(SETTLES_MS)
    fireEvent.click(first)
    expect(calls.open).toHaveBeenCalledTimes(1)
  })

  it('takes the keyboard from nobody, and one Enter that is held down is one', () => {
    const terminal = document.body.appendChild(document.createElement('textarea'))
    terminal.focus()
    open(view())
    const button = strip().querySelector<HTMLElement>('.meeting')!
    expect(fireEvent.mouseDown(button)).toBe(false)
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true)
    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false)
    pass(3 * 60 * MINUTE)
    show(view({ meetings: [] }))
    show(view({ from: undefined, meetings: [] }))
    expect(document.activeElement).toBe(terminal)
    terminal.remove()
  })

  it('that comes to nothing is said', async () => {
    calls.open.mockResolvedValueOnce({ ok: false, reason: 'The app does not have this meeting any more.' })
    open(view())
    fireEvent.click(strip().querySelector('.meeting')!)
    await act(async () => undefined)
    expect(said).toEqual(['The app does not have this meeting any more.'])
  })
})

describe('the question', () => {
  const asks = (over: Partial<MeetingsView> = {}): MeetingsView => view({ from: undefined, meetings: [], readAt: undefined, ...over })
  const button = (name: string | RegExp): HTMLElement => within(strip()).getByRole('button', { name })

  it('names both ways with what they cost, and nothing is chosen but by a press', () => {
    open(asks())
    expect(strip().textContent).toContain("Show today's meetings here?")
    expect(button(/^Use the Mac's calendar/).textContent).toBe("Use the Mac's calendar · free, macOS will ask you")
    expect(button(/^Read through Claude/).textContent).toBe('Read through Claude · a small paid run each hour')
    pass(10 * MINUTE)
    expect(calls.use).not.toHaveBeenCalled()
    fireEvent.click(button(/^Use the Mac's calendar/))
    expect(calls.use.mock.calls).toEqual([['mac']])
    fireEvent.click(button('Not now'))
    expect(calls.use.mock.calls).toEqual([['mac'], ['off']])
  })

  it('a press while it has just come up is not an answer', () => {
    setMeetings(asks())
    render(<MeetingStrip />)
    fireEvent.click(button('Not now'))
    fireEvent.click(button(/^Read through Claude/))
    expect(calls.use).not.toHaveBeenCalled()
  })

  it('until both ways were looked at none can be pressed, and the half second begins anew when a button takes the place of another', () => {
    open(asks({ ways: undefined }))
    expect(strip().textContent).toBe("Show today's meetings here?")
    expect(within(strip()).queryAllByRole('button')).toEqual([])
    act(() => setMeetings(asks()))
    fireEvent.click(button(/^Use the Mac's calendar/))
    pass(SETTLES_MS)
    act(() => setMeetings(asks({ ways: { mac: { ok: false, reason: 'x' }, claude: { ok: true } } })))
    fireEvent.click(button(/^Read through Claude/))
    expect(calls.use).not.toHaveBeenCalled()
    pass(SETTLES_MS)
    fireEvent.click(button(/^Read through Claude/))
    expect(calls.use.mock.calls).toEqual([['claude']])
  })

  it('a way that does not work here is not offered, and without any it says how to connect one', () => {
    open(asks({ ways: { mac: { ok: false, reason: 'x' }, claude: { ok: true } } }))
    expect(within(strip()).queryByRole('button', { name: /Mac's calendar/ })).toBeNull()
    show(asks({ ways: { mac: { ok: false, reason: 'x' }, claude: { ok: false, reason: 'y' } } }))
    expect(strip().textContent).toBe('To see your meetings here, connect Google Calendar in Claude Code with /mcp.Put away')
    fireEvent.click(button('Put away'))
    expect(calls.use.mock.calls).toEqual([['off']])
  })

  it('in a narrow window the ways are behind one button', () => {
    open(asks())
    fireEvent.click(button('Choose…'))
    const panel = screen.getByRole('dialog', { name: "Show today's meetings here?" })
    fireEvent.click(within(panel).getByRole('button', { name: 'Read through Claude' }))
    expect(calls.use.mock.calls).toEqual([['claude']])
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('the list of the day', () => {
  const list = (): HTMLElement => {
    fireEvent.click(within(strip()).getByRole('button', { name: /^Meetings/ }))
    return screen.getByRole('dialog', { name: 'Meetings' })
  }

  it('has today and the next day, when it was read, and a press opens a meeting', () => {
    open(view({ readAt: NOW - 4 * MINUTE }))
    const panel = list()
    expect(within(panel).getAllByRole('heading').map((h) => h.textContent)).toEqual(['Meetings', 'Today', 'Tomorrow'])
    expect(panel.textContent).toContain("Read 4 min ago, from the Mac's calendar")
    fireEvent.click(within(panel).getByRole('button', { name: /^Join Planning/ }))
    expect(calls.open.mock.calls).toEqual([['Planning']])
    fireEvent.click(within(panel).getByRole('button', { name: 'Read again' }))
    expect(calls.again).toHaveBeenCalledTimes(1)
  })

  it('gives the keyboard back to where it was', () => {
    const terminal = document.body.appendChild(document.createElement('textarea'))
    terminal.focus()
    open(view())
    const panel = list()
    expect(document.activeElement).toBe(panel)
    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(terminal)
    terminal.remove()
  })

  it('a calendar can be switched off there', async () => {
    const settings = fakeSettings({ ...defaultSettings, meetingCalendarsOff: ['b'] })
    const base = createPreviewApi({ empty: true })
    setApi({ ...base, settings: { ...base.settings, patch: settings.patch } })
    useUi.getState().setSettings(settings.saved())
    open(view({ calendars: [{ id: 'a', name: 'Work', isOff: false }, { id: 'b', name: 'Holidays', isOff: true }] }))
    const panel = list()
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Work' }))
    await act(async () => undefined)
    expect(settings.saved().meetingCalendarsOff).toEqual(['a', 'b'])
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Holidays' }))
    await act(async () => undefined)
    expect(settings.saved().meetingCalendarsOff).toEqual([])
  })

  it('hides the meetings, and says where they come back', async () => {
    open(view())
    fireEvent.click(within(list()).getByRole('button', { name: 'Hide meetings' }))
    await act(async () => undefined)
    expect(calls.use.mock.calls).toEqual([['off']])
    expect(said).toEqual(['The meetings are hidden. Settings, Meetings brings them back.'])
    show(view({ from: 'off', meetings: [] }))
    expect(screen.queryByRole('region', { name: 'Meetings' })).toBeNull()
  })

  it('says what does not fit in a line of its own', () => {
    const rows = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('meeting') && this.parentElement!.children[0] !== this ? 34 : 0
    })
    open(view())
    fireEvent.click(within(strip()).getByRole('button', { name: '2 more today' }))
    expect(screen.getByRole('dialog', { name: 'Meetings' })).toBeTruthy()
    expect([...strip().querySelectorAll('.meeting')].map((b) => b.classList.contains('is-behind'))).toEqual([false, true, true])
    rows.mockRestore()
  })
})

describe('in Settings', () => {
  it('each way is a button of its own, so that no arrow key chooses one; the one in use is named', () => {
    setMeetings(view({ ways: { mac: { ok: true }, claude: { ok: false, reason: 'No connector.' } } }))
    render(<MeetingsSection />)
    expect(screen.queryAllByRole('radio')).toEqual([])
    expect(screen.getByRole<HTMLButtonElement>('button', { name: "Use the Mac's calendar: in use" }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Read through Claude' }).disabled).toBe(true)
    expect(screen.getByText('No connector.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show no meetings' }))
    expect(calls.use.mock.calls).toEqual([['off']])
  })
})

describe('the place of the strip before main has answered', () => {
  const place = (): Element | null => document.querySelector('.meetings')

  it('is there from the first drawing when it was shown last time, with nothing in it to press', () => {
    open(view())
    cleanup()
    setMeetings(null)
    render(<MeetingStrip />)
    expect(place()?.outerHTML).toBe('<div class="meetings" aria-hidden="true"></div>')
    act(() => setMeetings(view({ from: 'off', meetings: [] })))
    expect(place()).toBeNull()
    cleanup()
    setMeetings(null)
    render(<MeetingStrip />)
    expect(place()).toBeNull()
  })
})

describe('in the window', () => {
  it('beside the questions that wait: what the strip says moves no card, so their buttons stay ready; when it comes or goes they count their second anew', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    // The page has no layout here. Every state of the strip has one height, by its stylesheet: measured in Chrome at 1280 and 420 px.
    const place = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(300, document.querySelector('.meetings') ? 138 : 100, 80, 24))
    vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] })
    setApi(createPreviewApi({ inboxDelayMs: 0, meetings: 'day', questions: 'kinds' }))
    render(<App />)
    await act(async () => void (await vi.advanceTimersByTimeAsync(50)))
    act(() => useUi.getState().setView('questions'))
    const isReady = (): boolean => [...document.querySelectorAll('.question-foot .btn')].some((b) => b.getAttribute('aria-disabled') === 'false')
    pass(ARM_MS + 200)
    expect(isReady()).toBe(true)
    for (const v of [view(), view({ meetings: [] }), view({ from: undefined, meetings: [] }), view({ meetings: [], trouble: { is: 'refused', text: 'x' } }), null]) {
      act(() => setMeetings(v))
      pass(300)
      expect(isReady()).toBe(true)
    }
    for (const v of [view({ from: 'off', meetings: [] }), view()]) {
      act(() => setMeetings(v))
      pass(300)
      expect(isReady()).toBe(false)
      pass(ARM_MS)
      expect(isReady()).toBe(true)
    }
    place.mockRestore()
    vi.unstubAllGlobals()
  })

  it('it stands over the work area, is not there in the welcome, and the terminal is the same element with it and without', async () => {
    vi.useRealTimers()
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    setApi(createPreviewApi({ inboxDelayMs: 0, meetings: 'day' }))
    render(<App />)
    await act(async () => undefined)
    const body = document.querySelector('.body')!
    expect([...body.children].map((el) => el.classList[0])).toEqual(['side', 'meetings', 'workspace'])
    const slot = document.querySelector('.term-slot')
    act(() => setMeetings(view({ from: 'off', meetings: [] })))
    expect([...body.children].map((el) => el.classList[0])).toEqual(['side', 'workspace'])
    expect(document.querySelector('.term-slot')).toBe(slot)
    cleanup()
    useUi.setState(useUi.getInitialState(), true)
    setApi(createPreviewApi({ empty: true, meetings: 'ask' }))
    render(<App />)
    await act(async () => undefined)
    expect(document.querySelector('.meetings')).toBeNull()
    vi.unstubAllGlobals()
  })
})

/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import { defaultSettings, type Settings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { getApi, setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { IconRail } from '../../src/renderer/src/shell/IconRail'
import { StatusBar } from '../../src/renderer/src/shell/StatusBar'
import { TitleBar } from '../../src/renderer/src/shell/TitleBar'
import { useUi } from '../../src/renderer/src/store'
import { RepoTiles } from '../../src/renderer/src/tickets/RepoTiles'
import { TicketRow } from '../../src/renderer/src/tickets/TicketRow'
import { asks, oldSlackTicket, slackTicket } from '../shared/slackTickets'

// xterm needs a real canvas; the shell never looks inside the terminal.
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    options: Record<string, unknown> = {}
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

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({
  id,
  source: 'manual',
  key: id.toUpperCase(),
  title: `Title ${id}`,
  createdAt: 1,
  updatedAt: 1,
  done: false,
  ...over
})

const settingsWith = (repos: string[]): Settings => ({
  ...defaultSettings,
  repos: repos.map((path) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }))
})

function mockMatchMedia(phone: boolean): void {
  window.matchMedia = ((query: string) => ({
    matches: phone && query.includes('max-width: 899px'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  })) as unknown as typeof window.matchMedia
}

/** shell.css on the page, so computed styles are the real ones. */
function loadShellCss(): void {
  const style = document.createElement('style')
  style.textContent = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/shell.css'), 'utf8')
  document.head.append(style)
}

/** The window's top bar (the terminal drawer has a header of its own). */
function titleBar(): HTMLElement {
  const bar = document.querySelector<HTMLElement>('header.titlebar')
  if (!bar) throw new Error('no title bar')
  return bar
}

async function renderApp(): Promise<void> {
  setApi(createPreviewApi({ inboxDelayMs: 0 }))
  await act(async () => void render(<App />))
}

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'matchMedia')
  document.head.innerHTML = ''
})

describe('App shell', () => {
  it('App renders titlebar, icon rail, sidebar, panel, status bar', async () => {
    await renderApp()
    const titlebar = titleBar()
    expect(within(titlebar).getByPlaceholderText('Search tickets')).toBeTruthy()
    const rail = screen.getByRole('navigation', { name: 'Sections' })
    for (const name of ['Tickets', 'Worktrees', 'Watcher', 'Settings']) expect(within(rail).getByRole('button', { name })).toBeTruthy()
    const sidebar = screen.getByRole('complementary', { name: 'Tickets' })
    expect(within(sidebar).getByRole('button', { name: 'New ticket' })).toBeTruthy()
    expect(screen.getByRole('main').closest('.panel')).not.toBeNull()
    const status = screen.getByRole('contentinfo')
    // The watcher's switch: on, with the next check time in its tooltip (Ruling P28).
    const watcherSwitch = await within(status).findByRole('switch', { name: 'Watcher · on' })
    expect(watcherSwitch.getAttribute('title')).toMatch(/^Next check \d\d:\d\d\. Click to turn the watcher off\.$/)
    expect(await within(status).findByText(/^Claude Code \d/)).toBeTruthy()
    // Settings arrive over IPC into the store: one tile for each demo repo.
    expect(await within(sidebar).findByRole('button', { name: 'web-shop' })).toBeTruthy()
  })

  it('shows a Claude Code update main noticed in this launch, once the window has loaded (spec §5.10)', async () => {
    const api = createPreviewApi({ inboxDelayMs: 0 })
    const info = await api.system.claudeInfo()
    api.system.claudeInfo = async () => ({ ...info, versionChange: 'Claude Code updated from 2.1.352 to 2.1.353' })
    setApi(api)
    await act(async () => void render(<App />))
    expect(await screen.findByText('Claude Code updated from 2.1.352 to 2.1.353.')).toBeTruthy()
  })

  it('below 900px the stacked mobile layout renders (no rail, no status bar)', async () => {
    mockMatchMedia(true)
    await renderApp()
    expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeNull()
    expect(screen.queryByRole('contentinfo')).toBeNull()
    expect(document.querySelector('.layout.is-phone')).not.toBeNull()
    // The rail's places and New ticket move into the header.
    const header = titleBar()
    for (const name of [/^Waiting for you/, 'Watcher', 'Worktrees', 'Settings', 'New ticket']) expect(within(header).getByRole('button', { name })).toBeTruthy()
    expect(screen.getByRole('complementary', { name: 'Tickets' })).toBeTruthy()
    expect(screen.getByRole('main')).toBeTruthy()
  })
})

/** The app's stylesheets in their real cascade order: theme.css imports shell.css and focus.css before its own rules. */
function loadAppCss(): void {
  const read = (f: string): string => readFileSync(resolve(process.cwd(), f), 'utf8')
  const style = document.createElement('style')
  style.textContent = [
    read('src/renderer/src/styles/shell.css'),
    read('src/renderer/src/styles/focus.css'),
    read('src/renderer/src/theme.css').replace(/^@import[^\n]*\n/gm, '')
  ].join('\n')
  document.head.append(style)
}

/**
 * Controls that remove the outline on keyboard focus and draw their own accent mark instead, and the stylesheet that
 * draws it. Every other :focus-visible rule that removes the outline must draw the focus corners.
 */
const CUSTOM_INDICATORS = [
  { selector: '.drawer-handle', file: 'styles/terminal.css' },
  { selector: '.side-divider', file: 'styles/shell.css' },
  { selector: '.list-divider', file: 'styles/shell.css' },
  { selector: '.column-divider', file: 'styles/columns.css' }
] as const

/** Every stylesheet under src/renderer/src, comments removed, in the app's cascade order: theme.css's imports, theme.css, then the rest. */
function allCss(): Array<{ file: string; text: string }> {
  const root = resolve(process.cwd(), 'src/renderer/src')
  const read = (f: string): string => readFileSync(join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.css'))
    .map((f) => f.split(sep).join('/'))
  const theme = readFileSync(join(root, 'theme.css'), 'utf8')
  const imported = [...theme.matchAll(/^@import '\.\/([^']+)';/gm)].map((m) => m[1] ?? '')
  const order = [...imported, 'theme.css', ...files.filter((f) => f !== 'theme.css' && !imported.includes(f)).sort()]
  expect([...order].sort()).toEqual([...files].sort())
  return order.map((file) => ({ file, text: file === 'theme.css' ? read(file).replace(/^@import[^\n]*\n/gm, '') : read(file) }))
}

/** All of them on the page, so computed styles are the real ones. */
function loadAllCss(): void {
  const style = document.createElement('style')
  style.textContent = allCss()
    .map((f) => f.text)
    .join('\n')
  document.head.append(style)
}

/** Plain style rules (selector list and body), including those inside @media blocks. */
const cssRules = (css: string): Array<{ selector: string; body: string }> =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: (m[1] ?? '').trim(), body: m[2] ?? '' }))

/** Focus by keyboard: a Tab press, then focus. */
function tabTo(el: HTMLElement): void {
  fireEvent.keyDown(document.body, { key: 'Tab' })
  act(() => el.focus())
}

/**
 * The element draws the target corners itself (its own ::after), so they move with it. jsdom drops a background-image
 * that uses var(), so this reads the pseudo-element's box; the stylesheet check below pins its four gradients.
 */
function hasCorners(el: Element): boolean {
  const after = getComputedStyle(el, '::after')
  return after.content === '""' && after.position === 'absolute'
}
const hasOutline = (el: Element): boolean => !['', 'none'].includes(getComputedStyle(el).outlineStyle)
/** A ring of box-shadow. Where there is none, jsdom says `currentcolor none`. */
const hasRing = (el: Element | null): boolean => el !== null && !/(^|\s)none$|^$/.test(getComputedStyle(el).boxShadow)

describe('focus corners', () => {
  it('keyboard focus shows .focus-corners on Tab focus, not on mouse click', async () => {
    loadAppCss()
    await renderApp()
    const rail = screen.getByRole('navigation', { name: 'Sections' })
    const tickets = within(rail).getByRole('button', { name: 'Tickets' })
    const worktrees = within(rail).getByRole('button', { name: 'Worktrees' })

    tabTo(tickets)
    expect(hasCorners(tickets)).toBe(true)
    // The corners replace the outline on that same element.
    expect(hasOutline(tickets)).toBe(false)

    fireEvent.mouseDown(worktrees)
    act(() => worktrees.focus())
    expect(hasCorners(worktrees)).toBe(false)
    expect(hasCorners(tickets)).toBe(false)
    // Nothing is drawn apart from the element, so nothing can be left behind.
    expect(document.querySelector('.focus-corners')).toBeNull()
  })

  it('small controls keep the outline instead of corners', async () => {
    loadAppCss()
    await renderApp()
    const slack = screen.getByRole('button', { name: 'Slack' })
    tabTo(slack)
    expect(hasCorners(slack)).toBe(false)
    expect(hasOutline(slack)).toBe(true)
  })

  it('focus corners stay attached when the list re-orders', async () => {
    loadAppCss()
    await renderApp()
    // No session of the demo runs, so nothing needs the person yet.
    act(() => useUi.getState().setRunning([]))
    expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull()
    const row = within(screen.getByRole('region', { name: 'Not running' })).getByText('Fix the login redirect loop').closest('button')
    if (!row) throw new Error('no row')
    tabTo(row)
    expect(hasCorners(row)).toBe(true)

    // Two tickets arrive and a Needs you group opens above the focused row.
    const now = Date.now()
    act(() => {
      useUi.getState().upsertTicket(ticket('new-1', { title: 'Fresh one', updatedAt: now + 1 }))
      useUi.getState().upsertTicket(ticket('new-2', { title: 'Asks a question', updatedAt: now + 2 }))
      useUi.getState().setEvents('new-2', [{ kind: 'permission-request', at: 1, sessionId: 's' }])
    })
    expect(screen.getByRole('region', { name: 'Needs you' })).toBeTruthy()

    expect(document.activeElement).toBe(row)
    const framed = [...document.querySelectorAll('*')].filter(hasCorners)
    expect(framed).toEqual([row])
  })

  it('no focusable element loses its focus indication (all CSS)', async () => {
    loadAllCss()
    await renderApp()
    // Side by side too, so its column divider is on the page.
    await act(async () => void fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Layout' })).getByRole('radio', { name: 'Side by side' })))
    expect(screen.getByRole('separator', { name: 'Resize terminal column' })).toBeTruthy()
    await act(async () => void fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Layout' })).getByRole('radio', { name: 'Dashboard first' })))
    const seen = new Set<string>()
    const unmarked: string[] = []
    const check = (): void => {
      for (const el of [...document.querySelectorAll<HTMLElement>('button, input, [tabindex]:not([tabindex="-1"])')]) {
        tabTo(el)
        if (document.activeElement !== el) continue // disabled
        // The ring of the search field, and of the line that adds a to-do, shows on its container instead.
        const ring = hasRing(el.closest('.search, .add-todo-line'))
        // An allow-listed control draws its own indicator, a pseudo-element the next test pins.
        const own = CUSTOM_INDICATORS.some((c) => el.matches(c.selector)) && getComputedStyle(el, '::after').content === '""'
        const name = el.getAttribute('aria-label') ?? el.textContent ?? el.tagName
        seen.add(name)
        // The bookmarks all have one name.
        for (const place of ['row-todo', 'btn-todo', 'slack-todo']) if (el.classList.contains(place)) seen.add(place)
        if (!hasCorners(el) && !hasOutline(el) && !ring && !own) unmarked.push(name)
      }
    }
    check()
    // With a ticket: one with attached threads that is not started, and one with a session.
    for (const id of ['ABC-9', 'SHOP-214']) {
      await act(async () => useUi.getState().select(id))
      check()
    }
    await act(async () => void fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Layout' })).getByRole('radio', { name: 'Side by side' })))
    check()
    for (const name of ['Resize list', 'Resize terminal', 'Resize terminal column', 'Search tickets', 'Add a to-do']) expect(seen, name).toContain(name)
    // The header's buttons, the bookmarks on messages, the Jira status, the threads and the tabs.
    for (const name of ['Start', 'Resume', 'Mark done', 'row-todo', 'btn-todo', 'slack-todo', 'Jira status: To Do. Change it', 'Show as its own ticket', 'Slack thread (3)', '04 Graph', 'Timeline']) expect(seen, name).toContain(name)
    expect(unmarked).toEqual([])

    // jsdom drops the `outline` shorthand, so this stylesheet scan is what catches a removed outline. In every stylesheet,
    // a :focus-visible rule may drop the outline only where corners are drawn on that same element, on the search input and the
    // line that adds a to-do (whose containers show a ring), or on an allow-listed control that draws its own indicator.
    const css = allCss()
      .map((f) => f.text)
      .join('\n')
    const rules = cssRules(css)
    const bare: string[] = []
    for (const rule of rules.filter((r) => r.selector.includes(':focus-visible') && /outline:\s*(none|0)\b/.test(r.body))) {
      for (const selector of rule.selector.split(',').map((x) => x.trim())) {
        if (selector === '.search-input:focus-visible') {
          expect(css).toMatch(/\.search:focus-within\s*{[^}]*box-shadow/)
          continue
        }
        if (selector === '.add-todo-input:focus-visible') {
          expect(css).toMatch(/\.add-todo-line:focus-within\s*{[^}]*box-shadow/)
          continue
        }
        if (CUSTOM_INDICATORS.some((c) => selector === `${c.selector}:focus-visible`)) continue
        const corners = rules.find((r) => r.selector === `${selector}::after`)
        const drawn = corners !== undefined && /content:\s*''/.test(corners.body) && (corners.body.match(/linear-gradient\(var\(--accent\), var\(--accent\)\)/g) ?? []).length === 8
        if (!drawn) bare.push(selector)
      }
    }
    expect(bare).toEqual([])
  })

  it('allow-listed custom indicators exist', () => {
    for (const { selector, file } of CUSTOM_INDICATORS) {
      const source = allCss().find((f) => f.file === file)
      expect(source, file).toBeDefined()
      const rules = cssRules(source?.text ?? '')
      const parts = (r: { selector: string }): string[] => r.selector.split(',').map((x) => x.trim())
      // It does remove the outline (otherwise it needs no place on this list)...
      expect(rules.some((r) => parts(r).includes(`${selector}:focus-visible`) && /outline:\s*(none|0)\b/.test(r.body)), selector).toBe(true)
      // ...and on keyboard focus draws a visible accent mark of its own instead.
      const indicator = rules.find(
        (r) =>
          parts(r).some((p) => p === `${selector}:focus-visible` || p === `${selector}:focus-visible::after` || p === `${selector}:focus-visible::before`) &&
          /(?:box-shadow|background|border)[\w-]*\s*:[^;]*var\(--accent/.test(r.body)
      )
      expect(indicator?.body, selector).toBeDefined()
      if (indicator && /::(after|before)/.test(indicator.selector)) {
        expect(indicator.body, selector).toMatch(/content:\s*''/)
        expect(indicator.body, selector).toMatch(/(?:width|height):\s*[1-9]/)
      }
    }
  })
})

describe('RepoTiles', () => {
  it('more than 3 repos shows a "+N" tile that opens a menu of the rest', () => {
    useUi.getState().setSettings(settingsWith(['/r/payments', '/r/web-app', '/r/docs', '/r/infra', '/r/mobile']))
    render(<RepoTiles />)
    expect(screen.getByRole('button', { name: 'payments' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'web-app' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'docs' })).toBeNull()
    const more = screen.getByRole('button', { name: '3 more repos' })
    expect(more.textContent).toBe('+3')
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(more)
    const menu = screen.getByRole('menu')
    expect(within(menu).getAllByRole('menuitemradio').map((i) => i.textContent)).toEqual(['docs', 'infra', 'mobile'])
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'infra' }))
    expect(useUi.getState().repoFilter).toBe('/r/infra')
    expect(screen.queryByRole('menu')).toBeNull()
    // The "+N" tile shows that a repo inside it is the filter, and the menu marks which one.
    expect(more.className).toContain('is-active')
    expect(more.getAttribute('title')).toBe('Showing infra')
    fireEvent.click(more)
    expect(screen.getByRole('menuitemradio', { name: 'infra' }).getAttribute('aria-checked')).toBe('true')
  })

  it('shows every repo when there are 3 or fewer; a click filters and a second click clears', () => {
    useUi.getState().setSettings(settingsWith(['/r/payments', '/r/web-app', '/r/docs/']))
    render(<RepoTiles />)
    expect(screen.queryByRole('button', { name: /more repos/ })).toBeNull()
    const docs = screen.getByRole('button', { name: 'docs' })
    expect(docs.getAttribute('title')).toBe('/r/docs/')
    fireEvent.click(docs)
    expect(useUi.getState().repoFilter).toBe('/r/docs/')
    expect(docs.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(docs)
    expect(useUi.getState().repoFilter).toBeNull()
  })

  it('shows nothing before settings arrive or without repos', () => {
    const { container, rerender } = render(<RepoTiles />)
    expect(container.innerHTML).toBe('')
    useUi.getState().setSettings(settingsWith([]))
    rerender(<RepoTiles />)
    expect(container.innerHTML).toBe('')
  })
})

describe('TicketRow', () => {
  it('TicketRow truncates a 300-char title with ellipsis and full title in title attribute', () => {
    loadShellCss()
    const long = `${'T'.repeat(292)} 🚀 end.`
    expect(long).toHaveLength(300)
    useUi.getState().setTickets([ticket('a', { title: long })])
    render(
      <ul>
        <TicketRow ticket={useUi.getState().tickets['a'] as Ticket} now={Date.now()} />
      </ul>
    )
    const title = screen.getByText(long)
    expect(title.getAttribute('title')).toBe(long)
    const style = getComputedStyle(title)
    expect(style.textOverflow).toBe('ellipsis')
    expect(style.whiteSpace).toBe('nowrap')
    expect(style.overflow).toBe('hidden')
  })

  it('a 200-char key and a long Slack channel truncate the same way, with the full text as a tooltip', () => {
    loadShellCss()
    const key = `KEY-${'9'.repeat(196)}`
    const channel = `#${'very-long-channel-name-'.repeat(8)}end`
    const jira = ticket('j', { source: 'jira', key })
    // Without the name of who wrote, the channel stands in its place.
    const slack = ticket('s', { source: 'slack', key: 'SLACK-1', slack: { channel, author: '', permalink: 'https://x.slack.com/a', threadTs: '1' } })
    useUi.getState().setTickets([jira, slack])
    render(
      <ul>
        <TicketRow ticket={jira} now={Date.now()} />
        <TicketRow ticket={slack} now={Date.now()} />
      </ul>
    )
    for (const [text, tooltip] of [[key, key], [channel, `Message in ${channel}`]] as const) {
      const el = screen.getByText(text)
      expect(el.getAttribute('title')).toBe(tooltip)
      const style = getComputedStyle(el)
      expect(style.textOverflow).toBe('ellipsis')
      expect(style.whiteSpace).toBe('nowrap')
      expect(style.overflow).toBe('hidden')
      expect(style.minWidth).toBe('0px')
    }
  })

  it('line 1 shows the status, the source icon, the key (or who wrote in Slack) and the age', () => {
    const now = Date.now()
    const slack = ticket('s', {
      source: 'slack',
      key: 'SLACK-1',
      sourceTime: { at: now - 4 * 60_000, kind: 'sent' },
      slack: { channel: '#payments-oncall', author: 'maya', permalink: 'https://x.slack.com/a', threadTs: '1' }
    })
    const jira = ticket('j', { source: 'jira', key: 'PAY-412', createdAt: now - 2 * 3_600_000, updatedAt: now })
    useUi.getState().setTickets([slack, jira])
    useUi.getState().setEvents('j', [{ kind: 'prompt', at: 1, sessionId: 's', text: 'x', fromHelper: false }])
    useUi.getState().select('j')
    render(
      <ul>
        <TicketRow ticket={slack} now={Date.now()} />
        <TicketRow ticket={jira} now={Date.now()} />
      </ul>
    )
    const [s, j] = screen.getAllByRole('listitem')
    if (!s || !j) throw new Error('rows missing')
    expect(within(s).getByText('maya')).toBeTruthy()
    expect(within(s).getByText('4m')).toBeTruthy()
    expect(s.querySelector('[data-icon="message-circle"]')).not.toBeNull()
    expect(within(s).getByRole('img', { name: 'Status: Not started' })).toBeTruthy()
    expect(within(j).getByText('PAY-412')).toBeTruthy()
    expect(within(j).getByText('2h')).toBeTruthy()
    expect(j.querySelector('[data-icon="diamond"]')).not.toBeNull()
    expect(within(j).getByRole('img', { name: 'Status: Working' })).toBeTruthy()
    expect(j.className).toContain('is-selected')
    expect(j.querySelector('.ticket-main')?.getAttribute('aria-current')).toBe('true')
    fireEvent.click(s.querySelector('.ticket-main') as HTMLElement)
    expect(useUi.getState().selectedId).toBe('s')
  })
})

describe('IconRail', () => {
  it('switches places, selects the watcher, and marks the active item', () => {
    render(<IconRail />)
    const button = (name: string): HTMLElement => screen.getByRole('button', { name })
    expect(button('Tickets').getAttribute('aria-current')).toBe('page')
    fireEvent.click(button('Worktrees'))
    expect(useUi.getState().view).toBe('worktrees')
    expect(button('Worktrees').getAttribute('aria-current')).toBe('page')
    expect(button('Tickets').getAttribute('aria-current')).toBeNull()
    fireEvent.click(button('Watcher'))
    expect(useUi.getState().view).toBe('dashboard')
    expect(useUi.getState().selectedId).toBe('watcher')
    expect(button('Watcher').getAttribute('aria-current')).toBe('page')
    fireEvent.click(button('Settings'))
    expect(useUi.getState().view).toBe('settings')
    // Back to the tickets from the watcher: nothing selected.
    fireEvent.click(button('Tickets'))
    expect(useUi.getState().view).toBe('dashboard')
    expect(useUi.getState().selectedId).toBeNull()
  })
})

describe('unsaved Settings edits', () => {
  const settingsButton = (): HTMLElement => screen.getByRole('button', { name: 'Settings' })
  const lines = async (): Promise<HTMLTextAreaElement> => (await screen.findByLabelText(/Your lines for Manual tickets/)) as HTMLTextAreaElement

  it.each([
    ['', false],
    [' in a narrow window', true]
  ])('survive a look at a ticket, and the Settings button shows a dot meanwhile%s', async (_n, phone) => {
    mockMatchMedia(phone)
    await renderApp()
    fireEvent.click(settingsButton())
    const field = await lines()
    expect(settingsButton().querySelector('.unsaved-dot')).toBeNull()
    fireEvent.change(field, { target: { value: 'Always write the test first.' } })
    expect(settingsButton().querySelector('.unsaved-dot')).not.toBeNull()
    // Its name is the same; a screen reader hears about the changes after it.
    expect(screen.getByRole('button', { name: 'Settings', description: 'Settings (unsaved changes)' })).toBe(settingsButton())

    await act(async () => void fireEvent.click(document.querySelector('.ticket-main') as HTMLElement))
    expect(useUi.getState().view).toBe('dashboard')
    expect(settingsButton().querySelector('.unsaved-dot')).not.toBeNull()
    fireEvent.click(settingsButton())
    expect((await lines()).value).toBe('Always write the test first.')

    // The Jira form's site and email count too.
    fireEvent.change(screen.getByLabelText('Jira site'), { target: { value: 'https://team.atlassian.net' } })
    fireEvent.change(field.isConnected ? field : await lines(), { target: { value: '' } })
    expect(useUi.getState().settingsDraft).toBeNull()
    expect(settingsButton().querySelector('.unsaved-dot')).not.toBeNull()

    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Discard' })))
    expect((screen.getByLabelText('Jira site') as HTMLInputElement).value).toBe('')
    expect(settingsButton().querySelector('.unsaved-dot')).toBeNull()
  })
})

describe('the app quits in the middle of a field of Settings', () => {
  it('the window sends what is typed there as it goes', async () => {
    await renderApp()
    const patch = vi.spyOn(getApi().settings, 'patch')
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.change(await screen.findByLabelText('Check every (minutes, 15 to 30)'), { target: { value: '25' } })
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    expect(patch.mock.calls).toEqual([[{ watcherIntervalMin: 25 }]])
    await act(async () => undefined)
  })
})

describe('StatusBar', () => {
  it('shows the watcher, the running sessions, who needs you, the branch and the Claude Code version', () => {
    const at = new Date()
    at.setHours(14, 30, 0, 0)
    useUi.getState().setWatcher({ state: 'idle', nextCheckAt: at.getTime() })
    useUi.getState().setTickets([ticket('a', { branch: 'td/PAY-412' }), ticket('b'), ticket('c')])
    const ask: TdEvent[] = [{ kind: 'permission-request', at: 2, sessionId: 's' }]
    useUi.getState().setEvents('b', ask)
    useUi.getState().setEvents('c', ask)
    useUi.getState().setRunning(['a', 'b'])
    useUi.getState().select('a')
    const { rerender } = render(<StatusBar claudeVersion="2.1.352" />)
    const bar = screen.getByRole('contentinfo')
    expect(within(bar).getByRole('switch', { name: 'Watcher · on' }).getAttribute('title')).toBe('Next check 14:30. Click to turn the watcher off.')
    expect(within(bar).getByText('2 sessions')).toBeTruthy()
    expect(within(bar).getByText('2 need you')).toBeTruthy()
    expect(within(bar).getByText('td/PAY-412')).toBeTruthy()
    expect(within(bar).getByText('Claude Code 2.1.352')).toBeTruthy()

    useUi.getState().setWatcher({ state: 'paused', pausedReason: 'offline' })
    useUi.getState().setRunning(['a'])
    // c is answered: Claude works on it again.
    useUi.getState().appendEvent('c', { kind: 'tool-end', at: 3, sessionId: 's', toolUseId: 't', tool: 'Bash', ok: true })
    useUi.getState().select(null)
    rerender(<StatusBar claudeVersion={null} />)
    expect(within(bar).getByText('Watcher · paused: offline')).toBeTruthy()
    expect(within(bar).getByText('1 session')).toBeTruthy()
    expect(within(bar).getByText('1 needs you')).toBeTruthy()
    expect(within(bar).queryByText('td/PAY-412')).toBeNull()
    expect(within(bar).queryByText(/Claude Code/)).toBeNull()
  })

  it('shows a cup, which says why, only while the Mac is kept awake', () => {
    render(<StatusBar claudeVersion={null} />)
    const cup = (): HTMLElement | null => screen.queryByRole('img', { name: 'Keeping the Mac awake while Claude works' })
    expect(cup()).toBeNull()
    act(() => useUi.getState().setKeepingAwake(true))
    expect(cup()?.title).toBe('Keeping the Mac awake while Claude works')
    expect(cup()?.querySelector('[data-icon="coffee"]')).not.toBeNull()
    act(() => useUi.getState().setKeepingAwake(false))
    expect(cup()).toBeNull()
  })

  it('the cup is right from the start, and follows what main says', async () => {
    const api = createPreviewApi({ inboxDelayMs: 0 })
    let say: (active: boolean) => void = () => undefined
    api.system.keepingAwake = async () => true
    api.system.onKeepingAwake = (cb) => {
      say = cb
      return () => undefined
    }
    setApi(api)
    await act(async () => void render(<App />))
    expect(screen.getByRole('img', { name: 'Keeping the Mac awake while Claude works' })).toBeTruthy()
    act(() => say(false))
    expect(screen.queryByRole('img', { name: 'Keeping the Mac awake while Claude works' })).toBeNull()
  })
})

describe('TitleBar', () => {
  /** The tickets in the list of the search. Below them it offers to search in all of Slack and Jira (outsideSearch.test.tsx). */
  const ticketsFound = (): HTMLElement[] => screen.getAllByRole('option').filter((o) => o.querySelector('.search-key'))

  it('⌘K does nothing while a dialog is open', () => {
    render(<TitleBar phone={false} onNew={() => undefined} />)
    const dialog = document.createElement('div')
    dialog.setAttribute('aria-modal', 'true')
    document.body.append(dialog)
    fireEvent.keyDown(window, { key: 'k', code: 'KeyK', metaKey: true })
    expect(document.activeElement).not.toBe(screen.getByRole('combobox', { name: 'Search tickets' }))
    dialog.remove()
    fireEvent.keyDown(window, { key: 'k', code: 'KeyK', metaKey: true })
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Search tickets' }))
  })
  it('⌘K works on a non-Latin keyboard: it goes by the key, not the letter it types (Task 7 m7)', () => {
    render(<TitleBar phone={false} onNew={() => undefined} />)
    // A Russian layout: the K key types "л".
    fireEvent.keyDown(window, { key: 'л', code: 'KeyK', metaKey: true })
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Search tickets' }))
  })
  it('⌘K follows the printed letter on Dvorak, not the QWERTY place', () => {
    render(<TitleBar phone={false} onNew={() => undefined} />)
    const search = screen.getByRole('combobox', { name: 'Search tickets' })
    // Dvorak: the K position types "t"; the key labelled K sits on QWERTY's V.
    fireEvent.keyDown(window, { key: 't', code: 'KeyK', metaKey: true })
    expect(document.activeElement).not.toBe(search)
    fireEvent.keyDown(window, { key: 'k', code: 'KeyV', metaKey: true })
    expect(document.activeElement).toBe(search)
  })
  it('⌘K focuses "Search tickets" and Enter opens the top result', () => {
    useUi.getState().setTickets([ticket('a', { key: 'WEB-1', title: 'Fix the pay page' }), ticket('b', { key: 'PAY-412', title: 'Upgrade the SDK' })])
    useUi.getState().setView('settings')
    render(<TitleBar phone={false} onNew={() => undefined} />)
    const search = screen.getByRole('combobox', { name: 'Search tickets' })
    fireEvent.keyDown(window, { key: 'k', code: 'KeyK', metaKey: true })
    expect(document.activeElement).toBe(search)
    fireEvent.change(search, { target: { value: 'pay' } })
    expect(ticketsFound().map((o) => o.textContent)).toEqual(['PAY-412Upgrade the SDK', 'WEB-1Fix the pay page'])
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(useUi.getState().selectedId).toBe('b')
    expect(useUi.getState().view).toBe('dashboard')
    expect((search as HTMLInputElement).value).toBe('')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('a Slack ticket is found by its channel and shown as who wrote and the message, never as "@you in"', () => {
    useUi.getState().setTickets([slackTicket([asks('Jane Doe', '> the refunds\n> fail')]), oldSlackTicket()])
    render(<TitleBar phone={false} onNew={() => undefined} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Search tickets' }), { target: { value: '#payments' } })
    const list = screen.getByRole('listbox')
    expect(ticketsFound().map((o) => o.querySelector('.search-title')?.textContent)).toEqual([
      'can you check why the refunds fail? It began after the last release.',
      'Jane Doe: the refunds fail'
    ])
    expect(list.outerHTML).not.toContain('@you in')
  })

  it('of results that match equally well the newest comes first, by the time its row shows', () => {
    const at = (n: number): Partial<Ticket> => ({ sourceTime: { at: n, kind: 'assigned' }, updatedAt: 100 - n })
    useUi.getState().setTickets([ticket('a', { key: 'PAY-1', ...at(10) }), ticket('b', { key: 'PAY-2', ...at(30) }), ticket('c', { key: 'PAY-3', ...at(20) })])
    render(<TitleBar phone={false} onNew={() => undefined} />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Search tickets' }), { target: { value: 'pay' } })
    expect(ticketsFound().map((o) => o.querySelector('.search-key')?.textContent)).toEqual(['PAY-2', 'PAY-3', 'PAY-1'])
  })

  it('ArrowDown picks the next result and Escape closes the list', () => {
    useUi.getState().setTickets([ticket('a', { key: 'PAY-1' }), ticket('b', { key: 'PAY-2' })])
    render(<TitleBar phone={false} onNew={() => undefined} />)
    const search = screen.getByRole('combobox', { name: 'Search tickets' })
    fireEvent.change(search, { target: { value: 'pay' } })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(useUi.getState().selectedId).toBe('b')
    fireEvent.change(search, { target: { value: 'pay' } })
    fireEvent.keyDown(search, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
  })
})

describe('older days that the watcher does not read by itself', () => {
  it('one notice when the user is back, which stands until it is dismissed, and never again', async () => {
    const api = createPreviewApi({ inboxDelayMs: 0, olderDays: 11 })
    const told = vi.spyOn(api.watcher, 'olderDays')
    setApi(api)
    await act(async () => void render(<App />))
    const text = '11 older days are not read. You can have them read in the Watcher panel.'
    expect(screen.getByText(text).getAttribute('role')).toBe('status')
    expect(screen.getByText(text).closest('.toast')).not.toBeNull()
    expect(told).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(told.mock.calls).toEqual([['told']])
    expect(screen.queryByText(text)).toBeNull()
    // Neither a later status nor a reload shows it again.
    act(() => api.watcher.checkNow())
    expect(useUi.getState().watcher).toMatchObject({ state: 'checking', older: { days: 11 } })
    expect(screen.queryByText(text)).toBeNull()
    cleanup()
    await act(async () => void render(<App />))
    expect(useUi.getState().watcher.older).toEqual({ days: 11 })
    expect(screen.queryByText(text)).toBeNull()
    expect(told).toHaveBeenCalledOnce()
  })

  it('it waits behind another notice: after two weeks away there is often a new Claude Code too', async () => {
    const api = createPreviewApi({ inboxDelayMs: 0, olderDays: 11 })
    const info = await api.system.claudeInfo()
    api.system.claudeInfo = async () => ({ ...info, versionChange: 'Claude Code updated from 2.1.352 to 2.1.353' })
    setApi(api)
    await act(async () => void render(<App />))
    expect(screen.getByText('Claude Code updated from 2.1.352 to 2.1.353.')).toBeTruthy()
    expect(screen.queryByText(/older days are not read\. You can/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.getByText(/older days are not read\. You can/)).toBeTruthy()
    // Answered in the panel it goes too.
    act(() => api.watcher.olderDays('leave'))
    expect(screen.queryByText(/older days are not read\. You can/)).toBeNull()
  })
})

/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const PHONE = '@media (max-width: 899px)'
// The shell and ticket list live in styles/shell.css, the dashboard in styles/dashboard.css, everything else in theme.css; each keeps its own phone block.
const files = ['src/renderer/src/theme.css', 'src/renderer/src/styles/shell.css', 'src/renderer/src/styles/dashboard.css'].map((f) => readFileSync(resolve(process.cwd(), f), 'utf8'))
const desktop = files.map((css) => (css.includes(PHONE) ? css.slice(0, css.indexOf(PHONE)) : css)).join('\n')
const mobile = files.map((css) => (css.includes(PHONE) ? css.slice(css.indexOf(PHONE)) : '')).join('\n')

// jsdom does not apply media queries, so these pin the rules the phone layout relies on.
describe('mobile layout CSS', () => {
  it('stacks below 900 px and leaves the desktop rules outside the query', () => {
    for (const css of files) expect(css).toContain(PHONE)
    expect(mobile).toMatch(/\.body\s*{\s*flex-direction: column/)
    // Beside the page the list is as wide as the user has made it (shell/Sidebar.tsx); above it, as wide as the window.
    expect(desktop).not.toMatch(/\.sidebar\s*{[^}]*width:/)
    expect(mobile).toMatch(/\.sidebar\s*{[^}]*width: 100%/)
  })
  it('drops the floating panel and the backdrop on a phone', () => {
    expect(mobile).toMatch(/\.layout\s*{[^}]*background: var\(--bg\)/)
    expect(mobile).toMatch(/\.panel\s*{[^}]*border-radius: 0/)
  })
  it('keeps the phone header draggable in a narrow macOS window, clear of the traffic lights', () => {
    expect(mobile).not.toMatch(/\.titlebar\.is-phone\s*{[^}]*no-drag/)
    expect(desktop).toMatch(/\.titlebar\s*{[^}]*-webkit-app-region: drag/)
    expect(mobile).toMatch(/\.titlebar\.is-phone\.has-traffic-lights > \.app-name\s*{[^}]*margin-left: \d+px/)
  })
  it('gives the buttons of the header a line more where they are wider than the window, and breaks none in two', () => {
    expect(mobile).toMatch(/\.header-actions\s*{[^}]*flex-wrap: wrap/)
    expect(mobile).toMatch(/\.header-actions \.btn\s*{[^}]*white-space: nowrap/)
  })
  it('hides the drawer body while collapsed and shows the dashboard actions', () => {
    expect(mobile).toMatch(/\.drawer:not\(\.is-expanded\) \.drawer-body\s*{\s*display: none/)
    expect(mobile).toMatch(/\.dash-actions\s*{\s*display: flex/)
  })
  it('shows the ticket actions in the dashboard header on the desktop too (the rows have no buttons)', () => {
    expect(desktop).not.toMatch(/\.dash-actions\s*{\s*display: none/)
    expect(desktop).toMatch(/\.dash-actions\s*{[^}]*display: flex/)
  })
  it('makes tap targets 44 px', () => {
    expect(mobile).toMatch(/\.btn\s*{\s*min-height: 44px/)
    expect(mobile).toMatch(/\.tab\s*{\s*min-height: 44px/)
    expect(mobile).toMatch(/\.ticket-main\s*{\s*min-height: 44px/)
    expect(mobile).toMatch(/\.dash-actions \.btn-small\s*{\s*min-height: 44px/)
  })
  it('uses 16 px side gutters', () => {
    expect(mobile).toMatch(/\.dashboard\s*{\s*padding: 12px 16px/)
    expect(mobile).toMatch(/\.tickets\s*{[^}]*padding: 8px 16px/)
  })
  it('shows a status word on the phone strip rows, not colour alone, and makes the whole Done row tappable', () => {
    expect(desktop).toMatch(/\.row-status\s*{[^}]*display: none/)
    expect(mobile).toMatch(/\.row-status\s*{\s*display: inline/)
    expect(mobile).toMatch(/\.ticket-section\.is-done \.group-toggle\s*{[^}]*min-height: 44px/)
  })
  it('but not on a row in To do, where it is always the same one: beside the bookmark the Jira status needs that room', () => {
    const [desktopTodo, ...phone] = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/todo.css'), 'utf8').split(PHONE)
    const rule = /\.ticket-row:has\(> \.row-tick\) \.row-status\s*{\s*display: none/
    expect(phone.join('\n')).toMatch(rule)
    expect(desktopTodo).not.toMatch(rule)
  })
})

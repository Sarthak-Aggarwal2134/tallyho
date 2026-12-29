/// <reference types="node" />
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setApi } from '../../src/renderer/src/api'
import { TABS } from '../../src/renderer/src/dashboard/Tabs'
import App from '../../src/renderer/src/App'
import { FEATURES, GROUPS } from '../../src/renderer/src/onboarding/features'
import { newSince, TOUR_VERSION } from '../../src/renderer/src/onboarding/tourSteps'
import { DEMO_PLAN } from '../../src/renderer/src/preview/demoPlans'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const PICTURES = resolve(process.cwd(), 'src/renderer/src/assets/tour')
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth']
const words = (s: string): number => s.trim().split(/\s+/).length

/**
 * The headings of docs/details.md and where the guide tells of them. A new heading fails the test until it stands here: with the entry
 * that tells of it, or below with the reason why none does.
 */
const TOLD_IN: Record<string, string> = {
  'Your Slack groups': 'slack-groups',
  'Views of a tab': 'layouts',
  'What a change does, before and now': 'board',
  'What a change does': 'board',
  'A change without a story': 'board',
  'Why / Impact': 'why',
  'Asking about a change': 'why-chat',
  'Usage and limits': 'usage',
  "Claude's memory": 'memory',
  'Changes, line by line': 'changes',
  'What people get': 'people',
  'One line under the title': 'head-lines',
  'Two tickets in one file': 'same-file',
  'Tickets about the same work': 'matches',
  'Reviewing a pull request': 'pull-review',
  Testing: 'testing',
  'What the app saw': 'saw',
  Exploration: 'exploration',
  'Only public channels': 'watcher',
  'The list by keyboard': 'list-keys',
  'Epics as folders': 'folders',
  'Folders of your own': 'own-folders',
  'The page of a folder': 'folder-page',
  'Joining tickets': 'joined',
  'Hiding the sidebar': 'sidebar',
  'New ticket from anywhere': 'new-ticket',
  'A new ticket in Jira or Slack': 'new-ticket',
  'Tickets beside each other': 'columns',
  'A chat in its own window': 'ticket-window',
  'A whole ticket in its own window': 'ticket-window',
  'The graph in its own window': 'graph-window',
  'The chat about a change in its own window': 'graph-window',
  Fonts: 'fonts',
  'Model and effort': 'model',
  'What a ticket session loads': 'session-loads',
  'What the app needs': 'setup',
  'What Settings saves by itself': 'settings',
  Prompts: 'prompts',
  'Skills that come with the app': 'skills',
  "Claude's plan": 'plan',
  'A folder that is gone': 'restore',
  'The folder of a done ticket': 'done-folder',
  'The code index': 'code-tool',
  'When checks run': 'watcher',
  'Waiting for you': 'questions',
  Alerts: 'alerts',
  Meetings: 'meetings',
  'Messages from apps': 'left-out',
  'Answer in Slack': 'slack-reply',
  'To do': 'todo',
  'Images and files': 'images',
  'A port for each ticket': 'port',
  'Taking over a session': 'take-over'
}
const NOT_TOLD: Record<string, string> = {
  'The name': 'What stayed where it was when the app got its name: nothing to look for.',
  'The window': 'What a second copy of the app does, and when a shortcut waits: nothing to look for.',
  'Setup commands and quitting': 'What happens by itself when the app quits.',
  'The Jira run that changes a status': 'How the app keeps that run to its one change. The feature is the entry jira-status.',
  'What holds a check back': 'What a check cannot do: a safeguard, not a feature.',
  'The session log': 'What a file on disk holds.'
}

describe('the list of features', () => {
  it('has each id once, and something in each group', () => {
    const ids = FEATURES.map((f) => f.id)
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([])
    for (const g of GROUPS) expect(FEATURES.some((f) => f.group === g.id), g.id).toBe(true)
  })

  it('says each in one or two plain sentences of 30 words at most, without long dashes', () => {
    for (const f of FEATURES) {
      expect(f.title.trim(), f.id).not.toBe('')
      expect(words(f.body), `${f.id}: ${words(f.body)} words`).toBeLessThanOrEqual(30)
      expect(f.body.match(/[.!?](?=\s|$)/g)?.length ?? 0, f.id).toBeLessThanOrEqual(2)
      expect(f.away, f.id).toMatch(/^[A-Z].*[^.]\.$/)
      // A new tab gives those behind it another number.
      const said = /(\w+) tab\b/.exec(f.away)?.[1]
      const at = ORDINALS.indexOf(said ?? '')
      if (at >= 0) expect(`tab-${TABS[at]?.id}`, f.id).toBe(f.anchor)
      expect([f.title, f.body, f.away].join(' '), f.id).not.toMatch(/[–—]/)
      expect(f.since, f.id).toBeGreaterThanOrEqual(1)
    }
  })

  it('says what is new above the number that somebody saw, and nothing to a new user', () => {
    expect(newSince(0)).toEqual([])
    expect(newSince(1).map((f) => f.id)).toEqual(FEATURES.filter((f) => f.since > 1).map((f) => f.id))
    expect(newSince(1).length).toBeGreaterThan(5)
    expect(newSince(TOUR_VERSION)).toEqual([])
    expect(newSince(TOUR_VERSION + 5)).toEqual([])
  })

  it('says of Teams what the app says of it: it is off at first, and not yet tried with a real account', () => {
    const teams = FEATURES.find((f) => f.id === 'teams')
    expect(teams?.body).toMatch(/^If you turn it on/)
    expect(teams?.body).toContain('Not yet tried with a real Teams account.')
    // Everywhere else the word stands only in the name of its group.
    for (const f of FEATURES) if (f !== teams) expect(`${f.title} ${f.body} ${f.away}`, f.id).not.toMatch(/Teams/)
  })

  it('has a picture for what is new, each file is used, and they are 8 KB at most on average', () => {
    // These have none, as a picture of a switch or of a line to drag would show nothing that their words do not say.
    const wordsSayAll = ['code-tool', 'keep-awake', 'resize', 'teams']
    for (const f of FEATURES) if (f.since > 1) expect(f.image !== undefined, f.id).toBe(!wordsSayAll.includes(f.id))
    const files = readdirSync(PICTURES)
    const used = new Set(FEATURES.flatMap((f) => (f.image === undefined ? [] : [basename(f.image)])))
    expect(files.toSorted()).toEqual([...used].toSorted())
    expect(files.reduce((n, f) => n + statSync(resolve(PICTURES, f)).size, 0)).toBeLessThanOrEqual(files.length * 8 * 1024)
  })
})

describe('the list and docs/details.md', () => {
  const headings = [...readFileSync(resolve(process.cwd(), 'docs/details.md'), 'utf8').matchAll(/^## (.+)$/gm)].map((m) => m[1]!)

  it('each heading is told of by an entry, or stands among the exceptions with its reason', () => {
    expect(headings.length).toBeGreaterThan(10)
    const lost = headings.filter((h) => !(h in TOLD_IN) && !(h in NOT_TOLD))
    expect(lost, 'add an entry to onboarding/features.ts for these, and name it in TOLD_IN').toEqual([])
  })

  it('and what stands here is still there', () => {
    expect([...Object.keys(TOLD_IN), ...Object.keys(NOT_TOLD)].filter((h) => !headings.includes(h))).toEqual([])
    expect(Object.values(TOLD_IN).filter((id) => !FEATURES.some((f) => f.id === id))).toEqual([])
    expect(Object.keys(TOLD_IN).filter((h) => h in NOT_TOLD)).toEqual([])
  })
})

describe('the places that the entries name', () => {
  beforeEach(() => {
    useUi.setState(useUi.getInitialState(), true)
    vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  })
  afterEach(() => {
    cleanup()
    setApi(null)
    vi.unstubAllGlobals()
  })

  it('are all in the real window: on the page of a started Jira ticket, of a Slack ticket, of one with a plan, or in Settings', async () => {
    setApi(createPreviewApi({ inboxDelayMs: 0, plan: 'open', meetings: 'day' }))
    await act(async () => void render(<App />))
    await screen.findAllByText('SHOP-214')
    const seen = new Set<string>()
    const look = (): void => document.querySelectorAll<HTMLElement>('[data-tour]').forEach((el) => seen.add(el.dataset['tour']!))
    const started = Object.values(useUi.getState().tickets).find((t) => t.source === 'jira' && t.sessionId !== undefined)
    const fromSlack = Object.values(useUi.getState().tickets).find((t) => t.source === 'slack' && t.sessionId === undefined)
    if (!started || !fromSlack) throw new Error('the demo has no such ticket')
    for (const id of [started.id, fromSlack.id, DEMO_PLAN]) {
      await act(async () => useUi.getState().select(id))
      look()
    }
    // A tab has its own switches.
    for (const tab of ['graph', 'why'] as const) {
      await act(async () => useUi.getState().setTab(tab))
      look()
    }
    await act(async () => useUi.getState().setView('settings'))
    await waitFor(() => expect(document.querySelector('#settings-prompts')).not.toBeNull())
    look()
    const missing = FEATURES.filter((f) => !seen.has(f.anchor)).map((f) => `${f.id}: ${f.anchor}`)
    expect(missing).toEqual([])
  })
})

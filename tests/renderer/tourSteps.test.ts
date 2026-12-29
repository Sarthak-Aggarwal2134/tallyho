/// <reference types="node" />
import { readdirSync, statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { createElement } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, settingsSchema, type Settings } from '@shared/settings'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { shouldAutoStart, TOUR_VERSION } from '../../src/renderer/src/onboarding/tourSteps'
import { tourStore } from '../../src/renderer/src/onboarding/useTour'
import { WAY } from '../../src/renderer/src/onboarding/way'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'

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

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  tourStore.setState(tourStore.getInitialState(), true)
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
})

const STEPS = WAY.filter((s) => !s.isEnd)
const words = (s: string): number => s.trim().split(/\s+/).length

describe('the steps of the tour', () => {
  it('are the way of one ticket, eight of them, and a last card that is no step', async () => {
    expect(STEPS.map((s) => s.id)).toEqual(['way-list', 'way-same', 'way-start', 'way-claude', 'way-lines', 'way-board', 'way-tested', 'way-done'])
    expect(WAY.at(-1)?.isEnd).toBe(true)
    expect(WAY.filter((s) => s.isEnd)).toHaveLength(1)

    // The whole app on the tickets view, a ticket selected and its terminal open: every place is on the page.
    setApi(createPreviewApi({ inboxDelayMs: 0 }))
    await act(async () => void render(createElement(App)))
    await screen.findAllByText('SHOP-214')
    await act(async () => useUi.getState().select('SHOP-231'))
    const places = new Set<string>()
    const look = (): void => document.querySelectorAll<HTMLElement>('[data-tour]').forEach((el) => places.add(el.dataset['tour']!))
    look()
    await act(async () => useUi.getState().select('SHOP-214'))
    look()
    for (const s of WAY) for (const anchor of [s.anchor, s.also]) if (anchor !== undefined) expect(places.has(anchor), `${s.id}: ${anchor}`).toBe(true)
  })

  it('say it in 45 words at most, plainly, and each with something to press', () => {
    for (const s of WAY) {
      expect(words(s.body), `${s.id}: ${words(s.body)} words`).toBeLessThanOrEqual(45)
      expect([s.title, s.body, s.bodyNarrow ?? ''].join(' '), s.id).not.toMatch(/[–—]/)
    }
    for (const s of STEPS) expect(s.body, s.id).toMatch(/\b([Pp]ress|[Oo]pen)\b/)
  })

  it('have a large picture each, for a light theme and for a dark one, of 60 KB at most, and no file lies there for nothing', () => {
    const folder = resolve(process.cwd(), 'src/renderer/src/assets/way')
    for (const s of STEPS) expect(s.pictures, s.id).toBeTruthy()
    const files = readdirSync(folder)
    expect(files.toSorted()).toEqual(STEPS.flatMap((s) => [basename(s.pictures!.light), basename(s.pictures!.dark)]).toSorted())
    for (const f of files) expect(statSync(resolve(folder, f)).size, f).toBeLessThanOrEqual(60 * 1024)
  })
})

describe('shouldAutoStart', () => {
  const unseen: Settings = { ...defaultSettings, onboarding: { tourSeen: 0 } }
  const seen: Settings = { ...defaultSettings, onboarding: { tourSeen: TOUR_VERSION } }

  it('starts for a first v1.1 open with a repo or ticket, outside test runs, and only until it is seen', () => {
    expect(shouldAutoStart(unseen, true, false)).toBe(true)
    expect(shouldAutoStart(unseen, false, false)).toBe(false)
    expect(shouldAutoStart(unseen, true, true)).toBe(false)
    expect(shouldAutoStart(seen, true, false)).toBe(false)
    // A newer app's tour seen, then this app: not shown again.
    expect(shouldAutoStart({ ...defaultSettings, onboarding: { tourSeen: TOUR_VERSION + 1 } }, true, false)).toBe(false)
  })

  it('never again for somebody who has seen an older one, and version 1.1 shows its own to nobody who has seen this one', () => {
    expect(shouldAutoStart({ ...defaultSettings, onboarding: { tourSeen: 1 } }, true, false)).toBe(false)
    // Version 1.1 shows its tour when the number is lower than 1, its own.
    expect(Number.isInteger(TOUR_VERSION) && TOUR_VERSION > 1).toBe(true)
  })

  it('an older settings file reads tourSeen 0; a saved version survives a round trip; a bad value falls back alone', () => {
    expect(defaultSettings.onboarding).toEqual({ tourSeen: 0 })
    const older: Record<string, unknown> = { ...defaultSettings }
    delete older['onboarding']
    expect(settingsSchema.parse(older).onboarding).toEqual({ tourSeen: 0 })
    const saved = settingsSchema.parse(JSON.parse(JSON.stringify(settingsSchema.parse({ ...defaultSettings, onboarding: { tourSeen: 1 } }))))
    expect(saved.onboarding).toEqual({ tourSeen: 1 })
    const bad = settingsSchema.parse({ ...defaultSettings, repos: [{ path: '/r', jiraProjectKeys: [] }], onboarding: { tourSeen: 'yes' } })
    expect(bad.onboarding).toEqual({ tourSeen: 0 })
    expect(bad.repos).toHaveLength(1)
  })
})

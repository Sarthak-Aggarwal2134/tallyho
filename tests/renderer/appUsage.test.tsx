import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { appUsage, RUN_KINDS, type AppRun, type AppUsage } from '@shared/appUsage'
import type { TdApi } from '@shared/ipc'
import { setApi } from '../../src/renderer/src/api'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { UsageButton } from '../../src/renderer/src/usage/UsageButton'
import { APP_NOTE, APP_NOTHING, dollarWords, KIND_NAME, tokenWords } from '../../src/renderer/src/usage/usageWords'
import { press } from './input'

afterEach(() => {
  cleanup()
  setApi(null)
})
const NOW = new Date(2026, 11, 29, 15, 0).getTime()
const DAY = 24 * 60 * 60_000
const run = (over: Partial<AppRun> = {}): AppRun => ({ at: NOW - 60_000, ms: 1000, kind: 'check', input: 0, output: 1000, read: 50_000, written: 0, usd: 0.002, end: 'ended', ...over })

async function open(ofApp: () => Promise<AppUsage>): Promise<HTMLElement> {
  const api = createPreviewApi()
  setApi({ ...api, usage: { ...api.usage, ofApp } } as TdApi)
  render(<UsageButton className="rail-item" />)
  fireEvent.click(screen.getByRole('button', { name: /^Usage and limits/ }))
  return screen.findByRole('region', { name: 'Tallyho itself' })
}

describe('what the app itself uses, in the card with the limits', () => {
  it('has tokens first, then about how many dollars, today and in the last seven days, and says that own sessions are not in it', async () => {
    const part = await open(async () => appUsage([run(), run({ kind: 'board', usd: 0.4, read: 900_000 }), ...Array.from({ length: 5 }, () => run({ at: NOW - 3 * DAY })), run({ at: NOW - 20 * DAY })], NOW))
    const rows = within(part).getAllByRole('definition').map((d) => [...d.children].map((c) => c.textContent))
    expect(rows).toEqual([['952K tokens', 'about $0.40', '2 runs'], ['1.21M tokens', 'about $0.41', '7 runs']])
    expect(within(part).getByText(APP_NOTE)).toBeTruthy()
    expect(APP_NOTE).toMatch(/Your own sessions are not in it\..*a subscription pays none/)
    expect(part.textContent).not.toContain('Counted since')
  })

  it('has the rest behind a line that the keyboard reaches', async () => {
    const part = await open(async () => appUsage([run({ at: NOW - 2 * DAY }), run({ kind: 'board', read: 900_000 })], NOW))
    const summary = within(part).getByText('By what it was for')
    screen.getByRole('dialog').focus()
    press('Tab')
    // The card is still there for it: with nothing to reach in it a Tab closes it.
    expect(screen.queryByRole('dialog')).toBeTruthy()
    summary.focus()
    press('Tab')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('names each kind of run with its own numbers', async () => {
    const part = await open(async () => appUsage([run({ at: NOW - 2 * DAY }), run({ kind: 'board', read: 900_000 })], NOW))
    const summary = within(part).getByText('By what it was for')
    fireEvent.click(summary)
    expect(within(part).getAllByRole('rowheader', { hidden: true }).map((h) => h.textContent)).toEqual(['What a change does, drawn', 'Checks of Slack and Jira'])
    expect(within(part).getAllByRole('row', { hidden: true }).at(-1)!.textContent).toBe('none51K tokensunder $0.011 run')
    expect(part.textContent).toContain('Counted since 27 December.')
  })

  it('says so while there is nothing, and is not there while nobody knows', async () => {
    const part = await open(async () => appUsage([], NOW))
    expect(part.textContent).toContain(APP_NOTHING)
    cleanup()
    const api = createPreviewApi()
    setApi({ ...api, usage: { ...api.usage, ofApp: () => Promise.reject(new Error('gone')) } } as TdApi)
    render(<UsageButton className="rail-item" />)
    fireEvent.click(screen.getByRole('button', { name: /^Usage and limits/ }))
    await screen.findByRole('dialog')
    expect(screen.queryByText('Tallyho itself')).toBeNull()
  })

  it('has a name for each kind, and gives no price that nobody knows', () => {
    expect(new Set(RUN_KINDS.map((k) => KIND_NAME[k])).size).toBe(RUN_KINDS.length)
    expect([1, 999, 12_345].map(tokenWords)).toEqual(['1 token', '999 tokens', '12.3K tokens'])
    expect(dollarWords({ runs: 2, tokens: 5, usd: 0, unpriced: 2 })).toBeUndefined()
    expect(dollarWords({ runs: 3, tokens: 5, usd: 0.126, unpriced: 1 })).toBe('about $0.13, 1 run without a price')
  })
})

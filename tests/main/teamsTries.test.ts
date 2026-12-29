import { describe, expect, it } from 'vitest'
import { DAY_MS } from '../../src/main/watcher/checkPrompt'
import { createTeamsTries } from '../../src/main/watcher/teamsTries'

const NOW = 1_800_000_000_000

describe('what a check of Teams could not read twice', () => {
  it('is told for three days, as no check goes back further', () => {
    const tries = createTeamsTries({ missing: [{ from: NOW - 5 * DAY_MS, to: NOW - 4 * DAY_MS, whys: [] }, { from: NOW - 3.5 * DAY_MS, to: NOW - DAY_MS, whys: [] }] })
    tries.setNow(NOW)
    expect(tries.missing()).toEqual([{ from: NOW - 3 * DAY_MS, to: NOW - DAY_MS, whys: [] }])
    tries.setNow(NOW + 2 * DAY_MS)
    expect(tries.kept().missing).toEqual([])
  })
})

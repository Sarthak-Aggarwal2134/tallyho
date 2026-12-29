import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NO_COURIER } from '@shared/checkWays'
import type { WatcherRun } from '@shared/ipc'
import { createRunLog, LOG_FILE_LINES, LOG_MEMORY_RUNS } from '../../src/main/watcher/runLog'

let dir: string
let file: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-runlog-'))
  file = join(dir, 'watcher-log.jsonl')
})
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

const run = (i: number, over: Partial<WatcherRun> = {}): WatcherRun => ({
  id: `run-${i}`,
  startedAt: 1_000 + i,
  durationMs: 10,
  outcome: 'success',
  tools: ['mcp__claude_ai_Slack__slack_search_public_and_private'],
  slackItems: 1,
  jiraTickets: 0,
  result: `result ${i}`,
  ...over
})

describe('watcher run log (R21)', () => {
  it('keeps the last 20 runs in memory, newest first, and a finished run replaces its running record', async () => {
    const log = createRunLog({ file })
    const seen: WatcherRun[][] = []
    log.onChange((runs) => seen.push(runs))
    log.record(run(0, { outcome: 'running', durationMs: undefined, result: undefined }))
    expect(log.list().map((r) => r.outcome)).toEqual(['running'])
    log.record(run(0))
    expect(log.list()).toEqual([run(0)])
    for (let i = 1; i <= 25; i++) log.record(run(i))
    expect(LOG_MEMORY_RUNS).toBe(20)
    expect(log.list()).toHaveLength(20)
    expect(log.list()[0]?.id).toBe('run-25')
    expect(log.list()[19]?.id).toBe('run-6')
    expect(seen).toHaveLength(27)
    await log.settled()
  })

  it('appends only finished runs to the file and keeps it to the last 500 lines', async () => {
    const log = createRunLog({ file })
    log.record(run(0, { outcome: 'running' }))
    await log.settled()
    await expect(readFile(file, 'utf8')).rejects.toThrow()
    for (let i = 1; i <= 505; i++) log.record(run(i))
    await log.settled()
    const lines = (await readFile(file, 'utf8')).trim().split('\n')
    expect(LOG_FILE_LINES).toBe(500)
    expect(lines).toHaveLength(500)
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ id: 'run-6' })
    expect(JSON.parse(lines[499] ?? '')).toMatchObject({ id: 'run-505' })
  })

  it('loads the last 20 valid runs from the file, skipping lines that do not parse', async () => {
    const lines = [...Array.from({ length: 30 }, (_, i) => JSON.stringify(run(i))), 'not json', JSON.stringify({ id: 'x', outcome: 'weird' })]
    await writeFile(file, `${lines.join('\n')}\n`)
    const log = createRunLog({ file })
    await log.load()
    expect(log.list()).toHaveLength(20)
    expect(log.list()[0]?.id).toBe('run-29')
    expect(log.list()[19]?.id).toBe('run-10')
  })

  it('keeps the denied tool names through the file', async () => {
    const log = createRunLog({ file })
    log.record(run(1, { outcome: 'failed', denied: ['mcp__x__y'], error: 'denied' }))
    await log.settled()
    const again = createRunLog({ file })
    await again.load()
    expect(again.list()[0]?.denied).toEqual(['mcp__x__y'])
  })

  it('starts empty without a file', async () => {
    const log = createRunLog({ file })
    await log.load()
    expect(log.list()).toEqual([])
  })

  it('knows when the last check finished, from the whole file, so a restart looks from there (M12)', async () => {
    const lines = [
      run(1),
      run(2, { outcome: 'ok-with-denials', warning: 'w', denied: ['mcp__x__send'] }),
      ...Array.from({ length: 30 }, (_, i) => run(10 + i, { outcome: 'failed', error: 'boom' }))
    ]
    await writeFile(file, lines.map((r) => JSON.stringify(r)).join('\n') + '\nnot json\n')
    const log = createRunLog({ file })
    expect(log.lastSuccessAt()).toBeUndefined()
    await log.load()
    expect(log.list().every((r) => r.outcome === 'failed')).toBe(true)
    expect(log.lastSuccessAt()).toBe(run(2).startedAt)
    log.record(run(50, { outcome: 'failed', error: 'x' }))
    expect(log.lastSuccessAt()).toBe(run(2).startedAt)
    log.record(run(60))
    expect(log.lastSuccessAt()).toBe(run(60).startedAt)
    // The appends run in the background: let them land before the folder is removed.
    await log.settled()
  })

  it.each<[string, Partial<WatcherRun>, boolean]>([
    ['did not say, as in version 1.1', {}, true],
    ['did not say, as in version 1.1, with a refused Slack tool', { outcome: 'ok-with-denials', denied: ['mcp__claude_ai_Slack__slack_read_thread'] }, true],
    ['searched Slack', { slackRead: true }, true],
    ['was refused a Slack tool that writes', { slackRead: true, outcome: 'ok-with-denials', denied: ['mcp__claude_ai_Slack__slack_send_message'] }, true],
    ['was refused a look at a profile', { slackRead: true, outcome: 'ok-with-denials', denied: ['mcp__claude_ai_Slack__slack_read_user_profile'] }, true],
    ['did not search Slack', { slackRead: false }, false],
    ['did not say, but had no Slack connector', { connectors: { slack: false, jira: true } }, false],
    ['was refused the read of a thread', { slackRead: true, outcome: 'ok-with-denials', denied: ['mcp__claude_ai_Slack__slack_read_thread'] }, false],
    ['failed after a good search', { slackRead: true, outcome: 'failed', error: 'x' }, false],
    ['ran too long after a good search', { slackRead: true, outcome: 'timeout', error: 'x' }, false]
  ])('a run that %s: whether a restart looks from it', async (_n, over, moves) => {
    const log = createRunLog({ file })
    log.record(run(1))
    log.record(run(2, over))
    await log.settled()
    const again = createRunLog({ file })
    await again.load()
    expect(again.lastSuccessAt()).toBe(run(moves ? 2 : 1).startedAt)
    expect(log.lastSuccessAt()).toBe(again.lastSuccessAt())
  })

  it('keeps through the file whether Slack was read and what was still loading', async () => {
    const log = createRunLog({ file })
    const connectors: WatcherRun['connectors'] = { slack: false, jira: false, loading: ['slack'], signedOut: ['jira'], notAllowed: 'mcp__y__slack_search', notAllowedThread: 'mcp__y__slack_read_thread' }
    const said = run(1, { slackRead: false, slackError: 'ratelimited', jiraSynced: true, lookedBack: true, reportFailed: true, leftOut: 2, fromApps: { messages: 3, names: ['Calendar App'] }, byHand: { messages: 1, names: ['Build Status'] }, closed: ['SLACK-3'], readUpTo: 5, connectors })
    log.record(said)
    await log.settled()
    const again = createRunLog({ file })
    await again.load()
    expect(again.list()).toEqual([said])
  })

  it('the next window begins where a run read up to, not when it started: a restart in the middle of a long absence skips nothing', async () => {
    const log = createRunLog({ file })
    log.record(run(900, { slackRead: true, readUpTo: 500 }))
    expect(log.lastSuccessAt()).toBe(500)
    log.record(run(910, { slackRead: false, outcome: 'failed', readUpTo: 700 }))
    await log.settled()
    const again = createRunLog({ file })
    await again.load()
    expect(again.lastSuccessAt()).toBe(500)
    expect(again.list().at(-1)).toMatchObject({ readUpTo: 500 })
  })

  it('the newest line that moved the window decides, not the latest time: a clock that was wrong once is forgotten', async () => {
    const log = createRunLog({ file })
    log.record(run(900_000, { slackRead: true, readUpTo: 900_000 }))
    log.record(run(5, { slackRead: true, readUpTo: 500 }))
    expect(log.lastSuccessAt()).toBe(500)
    log.record(run(6, { slackRead: false }))
    await log.settled()
    const again = createRunLog({ file })
    await again.load()
    expect(again.lastSuccessAt()).toBe(500)
  })

  it('always keeps the newest line that moved the window, however many checks without Slack come after it', async () => {
    const lines = [run(1), run(2, { slackRead: true, readUpTo: 2000 }), ...Array.from({ length: LOG_FILE_LINES - 2 }, (_, i) => run(10 + i, { slackRead: false }))]
    await writeFile(file, lines.map((r) => JSON.stringify(r)).join('\n') + '\n')
    const log = createRunLog({ file })
    await log.load()
    for (let i = 0; i < 4; i++) log.record(run(2000 + i, { slackRead: false }))
    await log.settled()
    const kept = (await readFile(file, 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as WatcherRun)
    expect(kept).toHaveLength(LOG_FILE_LINES)
    expect(kept[0]?.id).toBe('run-2')
    expect(kept.at(-1)?.id).toBe('run-2003')
    const again = createRunLog({ file })
    await again.load()
    expect(again.lastSuccessAt()).toBe(2000)
    // Once a check reads Slack again, the old line may go.
    log.record(run(3000, { slackRead: true, readUpTo: 4000 }))
    log.record(run(3001))
    await log.settled()
    expect(await readFile(file, 'utf8')).not.toContain('"run-2"')
  })

  it.each<[string, Partial<WatcherRun>, boolean]>([
    ['whose Jira list was taken', { jiraSynced: true, slackRead: false, outcome: 'failed' }, true],
    ['of version 1.1 that sent a list', { jiraTickets: 3 }, true],
    ['of version 1.1 that sent none', { jiraTickets: 0 }, false],
    ['of version 1.1 that failed', { jiraTickets: 3, outcome: 'failed' }, false],
    ['whose list was not taken', { jiraTickets: 3, slackRead: true }, false]
  ])('knows when the Jira list was last taken: a run %s', async (_n, over, synced) => {
    const log = createRunLog({ file })
    log.record(run(5, over))
    await log.settled()
    const again = createRunLog({ file })
    await again.load()
    for (const l of [log, again]) expect(l.lastJiraSyncAt()).toBe(synced ? run(5).startedAt : undefined)
  })

  it('keeps how each connector was read, and says whose answers could not be read twice in a day, also after a restart', async () => {
    const DAY = 24 * 60 * 60_000
    const now = 10 * DAY
    const log = createRunLog({ file })
    const went = (i: number, ago: number, way: WatcherRun['way']): void => log.record(run(i, { startedAt: now - ago, way }))
    went(1, 2 * DAY, { slack: 'a search: a result', jira: 'courier' })
    went(2, 5000, { slack: 'a search: a result', jira: 'the Jira list: another form' })
    // These are no answers in another form.
    for (let i = 3; i < 6; i++) went(i, 4000, { slack: NO_COURIER.otherSlack, jira: NO_COURIER.oldClaude })
    expect(log.copies(now)).toEqual([])
    went(6, 3000, { slack: 'a thread: a reply', jira: 'courier' })
    expect(log.copies(now)).toEqual(['slack'])
    // More than the panel shows.
    for (let i = 7; i < 7 + LOG_MEMORY_RUNS; i++) went(i, 2000, { slack: 'courier' })
    expect(log.copies(now)).toEqual(['slack'])
    expect(log.copies(now + DAY)).toEqual([])
    await log.settled()
    const again = createRunLog({ file })
    await again.load()
    expect(again.copies(now)).toEqual(['slack'])
    expect(again.list()[0]?.way).toEqual({ slack: 'courier' })
  })
})

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import { defaultSettings } from '@shared/settings'
import { createToolHandlers, withEventBroadcast } from '../../src/main/ipc'
import { ticketDir } from '../../src/main/paths'
import { withFoundIssues } from '../../src/main/watcher/jiraFound'
import { startEventServer, type EventServer } from '../../src/main/server/eventServer'
import { createTicketStore, FINDINGS_NOTE, PLAN_NOTE, type TicketStore } from '../../src/main/store/ticketStore'

const input = {
  why: { short: 'Exports die on one blip.', detail: 'One 5xx loses the night.', links: [{ kind: 'file', path: 'src/a.ts', line: 3 }] },
  what: { short: 'Retries uploads.' },
  sideEffects: { short: 'Failures take 30 s.' },
  architecture: { short: 'One helper.', links: [{ kind: 'file', path: 'src/lib/retry.ts' }] },
  impact: { short: 'Export job.' }
}

let root: string
let store: TicketStore
let server: EventServer
let broadcasts: Array<[string, TdEvent]>
let client: Client | undefined

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-summary-'))
  broadcasts = []
  store = withEventBroadcast(createTicketStore(root), (_channel, id, e) => void broadcasts.push([id as string, e as TdEvent]))
  server = await startEventServer({
    onEvent: () => undefined,
    // As the app does it: nothing on the way may lose what a tool can do.
    tools: withFoundIssues(createToolHandlers({ store, isWatcherSession: () => false, now: () => 4242 }), () => undefined)
  })
})

afterEach(async () => {
  await client?.close()
  client = undefined
  await server.close()
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

/** A token for `session`, bound to `ticketId` the way the session manager binds a ticket's process. */
async function connect(session: string, ticketId?: string): Promise<Client> {
  const c = new Client({ name: 'test', version: '0.0.0' })
  const token = `tok-${session}`
  server.registerSession(token, session, ticketId)
  await c.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.port}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } }
    })
  )
  client = c
  return c
}

describe('update_summary end to end', () => {
  it('writes summary.json for the session\'s ticket and appends summary-updated', async () => {
    const c = await connect('s1', 'T')
    const result = await c.callTool({ name: 'update_summary', arguments: input })
    expect(result.isError).toBeFalsy()

    expect(await store.readSummary('T')).toEqual({ ...input, updatedAt: 4242 })
    const onDisk = JSON.parse(await readFile(join(ticketDir(root, 'T'), 'summary.json'), 'utf8')) as { updatedAt: number }
    expect(onDisk.updatedAt).toBe(4242)
    const event: TdEvent = { kind: 'summary-updated', at: 4242, sessionId: 's1' }
    expect(await store.readEvents('T')).toEqual([event])
    expect(broadcasts).toEqual([['T', event]])
  })

  it('advertises `changes` in the update_summary input schema, and caps what it stores', async () => {
    const c = await connect('s1', 'T')
    const tool = (await c.listTools()).tools.find((t) => t.name === 'update_summary')
    const props = (tool?.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}
    expect(Object.keys(props)).toContain('changes')
    const changes = Array.from({ length: 60 }, (_, i) => ({ file: `src/${'d/'.repeat(200)}f${i}.ts`, what: 'w'.repeat(400), why: 'y' }))
    const result = await c.callTool({ name: 'update_summary', arguments: { ...input, changes } })
    expect(result.isError).toBeFalsy()
    const stored = await store.readSummary('T')
    expect(stored?.changes).toHaveLength(50)
    expect(Array.from(stored?.changes?.[0]?.what ?? '')).toHaveLength(300)
    // A long path is kept whole, never cut into a different path.
    expect(stored?.changes?.[0]?.file).toBe(changes[0]?.file)
  })

  it('takes what the change affects, keeps it when it is left out, and replaces it with an empty list', async () => {
    const c = await connect('s1', 'T')
    const affected = [{ place: 'Nightly export', effect: 'unclear', what: 'Its timeout may be too short now' }]
    await c.callTool({ name: 'update_summary', arguments: { ...input, affected } })
    await c.callTool({ name: 'update_summary', arguments: input })
    expect((await store.readSummary('T'))?.affected).toEqual(affected)
    await c.callTool({ name: 'update_summary', arguments: { ...input, affected: [] } })
    expect((await store.readSummary('T'))?.affected).toEqual([])
  })

  it('refuses an effect that it does not know with the three it knows, and takes null as left out', async () => {
    const c = await connect('s1', 'T')
    const place = { place: 'Nightly export', effect: 'changes', what: 'It tries again', from: null }
    const refused = await c.callTool({ name: 'update_summary', arguments: { ...input, affected: [{ ...place, effect: 'faster' }] } })
    expect(refused.isError).toBe(true)
    for (const effect of ['changes', 'safe', 'unclear']) expect(JSON.stringify(refused.content)).toContain(effect)
    expect(await store.readSummary('T')).toBeNull()
    expect((await c.callTool({ name: 'update_summary', arguments: { ...input, affected: [place] } })).isError).toBeFalsy()
    expect((await store.readSummary('T'))?.affected).toEqual([{ place: 'Nightly export', effect: 'changes', what: 'It tries again' }])
  })

  it('keeps the story when it is left out', async () => {
    const c = await connect('s1', 'T')
    const story = { headline: 'Nothing works differently', scenes: [] }
    await c.callTool({ name: 'update_summary', arguments: { ...input, story } })
    await c.callTool({ name: 'update_summary', arguments: input })
    expect((await store.readSummary('T'))?.story).toEqual(story)
  })

  it('takes them all also where the user does not let Claude write a plan and findings', async () => {
    await store.writeSettings({ ...defaultSettings, claudeNotes: false })
    const c = await connect('s1', 'T')
    const tool = (await c.listTools()).tools.find((t) => t.name === 'update_summary')
    const offered = Object.keys((tool?.inputSchema as { properties?: object }).properties ?? {})
    expect(offered).toEqual(expect.arrayContaining(['affected', 'story', 'ways', 'ideas']))
    expect(offered).not.toContain('testPlan')
    const affected = [{ place: 'Nightly export', effect: 'safe', what: 'It has its own retry', evidence: 'Read src/a.ts' }]
    const story = { headline: 'One failed upload loses nothing', scenes: [{ when: 'Storage fails once', steps: [{ side: 'after', kind: 'again', text: 'It tries again' }] }] }
    const ways = [{ name: 'Try again', gist: 'Up to three tries', isTaken: true, weighed: 'working' }]
    const ideas = [{ name: 'Safe to do twice', kind: 'twice', what: 'Twice is as good as once.' }]
    expect((await c.callTool({ name: 'update_summary', arguments: { ...input, affected, story, ways, ideas } })).isError).toBeFalsy()
    expect(await store.readSummary('T')).toMatchObject({ affected, story, ways, ideas })
  })

  describe('the test plan', () => {
    const call = async (args: Record<string, unknown>) => {
      const c = client ?? (await connect('s1', 'T'))
      const r = await c.callTool({ name: 'update_summary', arguments: args })
      return { isError: r.isError === true, text: (r.content as Array<{ text: string }>)[0]?.text ?? '' }
    }
    const steps = [{ name: 'Unit tests', command: 'npx vitest run' }, { name: 'Look at 420 px', how: 'No row may be cut.' }]

    it('goes into a file of its own, and leaves the summary as it is, with its time', async () => {
      expect((await call(input)).text).toBe('Summary updated.')
      const before = await store.readSummary('T')
      expect(await call({ testPlan: steps })).toEqual({ isError: false, text: 'Test plan saved: 2 steps.' })
      expect(await store.readSummary('T')).toEqual(before)
      expect(await store.readNote('T', PLAN_NOTE)).toEqual({ steps, updatedAt: 4242 })
      expect((await store.readEvents('T')).map((e) => e.kind)).toEqual(['summary-updated', 'summary-updated'])
    })

    it('a field that is left out stays, and a first summary needs all five', async () => {
      expect(await call({ what: { short: 'Retries.' } })).toMatchObject({ isError: true, text: expect.stringContaining('Missing: why, sideEffects, architecture, impact') })
      expect(await store.readNote('T', PLAN_NOTE)).toBeNull()
      await call({ ...input, changes: [{ file: 'a.ts', what: 'x' }] })
      await call({ what: { short: 'New.' } })
      expect(await call({})).toMatchObject({ isError: true })
      expect(await store.readSummary('T')).toMatchObject({ ...input, what: { short: 'New.' }, changes: [{ file: 'a.ts', what: 'x' }] })
    })

    it('is kept with its findings when the first summary beside it is not whole, and Claude is told what is missing', async () => {
      const { isError, text } = await call({ what: { short: 'Retries.' }, testPlan: steps, findings: { list: [{ state: 'likely', text: 'x' }] } })
      expect(isError).toBe(false)
      expect(text).toContain('Test plan saved: 2 steps.')
      expect(text).toContain('Findings saved: 1.')
      expect(text).toMatch(/The summary was not saved.*Missing: why, sideEffects, architecture, impact\./)
      expect((await store.readNote('T', PLAN_NOTE))?.steps).toEqual(steps)
      expect(await store.readSummary('T')).toBeNull()
      // The window reads them again on this event alone.
      expect((await store.readEvents('T')).map((e) => e.kind)).toEqual(['summary-updated'])
    })

    it('is cut and cleaned, a bad step goes alone, and a command is never cut into another one', async () => {
      await call({ testPlan: [{ name: 'A\u202e\nB' }, 7, { name: 'Long', command: `npx vitest run ${'x'.repeat(400)}` }, { name: 'w'.repeat(200), command: 'npm run lint' }, ...Array.from({ length: 20 }, (_, i) => ({ name: `S${i}`, command: `npx vitest run s${i}` }))] })
      const plan = await store.readNote('T', PLAN_NOTE)
      expect(plan?.steps).toHaveLength(12)
      expect(plan?.steps.slice(0, 2)).toEqual([{ name: 'A B' }, { name: 'Long' }])
      expect(plan?.steps[2]?.name).toHaveLength(60)
    })

    it('says at once which step can never pass', async () => {
      const { text } = await call({ testPlan: [{ name: 'Piped', command: 'npm test | tail' }, { name: 'Own', command: './check.sh' }, { name: 'Good', command: 'npm test' }] })
      expect(text).toMatch(/"Piped" can never show as passed: It ran behind a pipe/)
      expect(text).toMatch(/"Own" can never show as passed/)
      expect(text).not.toContain('"Good"')
    })

    it('says of a script of package.json what is in the way', async () => {
      const folder = join(root, 'shop')
      await mkdir(folder)
      await writeFile(join(folder, 'package.json'), JSON.stringify({ scripts: { lint: 'eslint . || true', test: 'vitest run' } }))
      await store.add({ id: 'T', source: 'manual', key: 'TD-1', title: 'Retry', createdAt: 1, updatedAt: 1, done: false, worktreePath: folder })
      const { text } = await call({ testPlan: [{ name: 'Lint', command: 'npm run lint' }, { name: 'Unit', command: 'npm test' }, { name: 'Build', command: 'npm run build' }] })
      expect(text).toContain('"Lint" would not show as passed now: its script in package.json: Other commands in the same line hide how it ended.')
      expect(text).toContain('"Build" would not show as passed now: its script in package.json: It could not be read.')
      expect(text).not.toContain('"Unit"')
    })

    it('notes what was taken out, and writes over no file that it cannot read', async () => {
      await call({ testPlan: steps })
      await call({ testPlan: [{ name: 'Types', command: 'npm run typecheck' }] })
      expect((await store.readNote('T', PLAN_NOTE))?.removed).toEqual([{ step: steps[0], at: 4242 }])
      const path = join(ticketDir(root, 'T'), 'testing.json')
      await writeFile(path, '{ "steps": ')
      expect((await call({ testPlan: steps })).isError).toBe(true)
      expect(await readFile(path, 'utf8')).toBe('{ "steps": ')
    })

    it('the findings have a file of their own, and each call has the whole list', async () => {
      expect((await call({ findings: { question: 'Why?', list: [{ state: 'likely', text: 'The queue is full.', file: 'src/queue.ts' }] } })).text).toBe('Findings saved: 1.')
      expect(await store.readNote('T', FINDINGS_NOTE)).toEqual({ question: 'Why?', list: [{ state: 'likely', text: 'The queue is full.', file: 'src/queue.ts' }], updatedAt: 4242 })
      await call({ findings: { list: [] } })
      expect(await store.readNote('T', FINDINGS_NOTE)).toEqual({ list: [], updatedAt: 4242 })
      expect(await store.readSummary('T')).toBeNull()
    })

    it('is offered only to the session of a ticket, and only while the user lets Claude write it', async () => {
      const schemaOf = async (c: Client): Promise<string> => JSON.stringify((await c.listTools()).tools.find((t) => t.name === 'update_summary'))
      expect(await schemaOf(await connect('s1', 'T'))).toContain('testPlan')
      await client?.close()
      expect(await schemaOf(await connect('run'))).not.toContain('testPlan')
      await client?.close()
      await store.writeSettings({ ...defaultSettings, claudeNotes: false })
      const off = await connect('s2', 'T')
      expect(await schemaOf(off)).not.toMatch(/testPlan|findings|pipe/)
      await off.callTool({ name: 'update_summary', arguments: { ...input, testPlan: steps } })
      expect(await store.readSummary('T')).toMatchObject(input)
      expect(await store.readNote('T', PLAN_NOTE)).toBeNull()
    })
  })

  it('a graph-node or session-moment link is refused by the tool schema (I9)', async () => {
    const c = await connect('s1', 'T')
    const result = await c.callTool({ name: 'update_summary', arguments: { ...input, impact: { short: 'x', links: [{ kind: 'moment', at: 1 }] } } })
    expect(result.isError).toBe(true)
    expect(await store.readSummary('T')).toBeNull()
  })

  it('a token bound to no ticket is a tool error and writes nothing', async () => {
    const c = await connect('ghost')
    const result = await c.callTool({ name: 'update_summary', arguments: input })
    expect(result.isError).toBe(true)
    expect(await store.readSummary('T')).toBeNull()
    expect(await store.readEvents('T')).toEqual([])
  })
})

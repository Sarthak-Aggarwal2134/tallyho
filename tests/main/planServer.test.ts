// The request that Claude Code's hook holds open for a plan, over the real local server.
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import { IPC } from '@shared/ipc'
import { MAX_COMMENT_CHARS, type PlanResult } from '@shared/plans'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { writePlugin } from '../../src/main/claude/plugin'
import { registerPlanIpc } from '../../src/main/plans/planIpc'
import { startEventServer, type EventServer } from '../../src/main/server/eventServer'
import { PLAN, planWorld, SESSION, settled, ticket } from './planWorld'

let server: EventServer
let world: Awaited<ReturnType<typeof planWorld>>
let events: TdEvent[]
const noTool = async (): Promise<string> => ''

beforeEach(async () => {
  world = await planWorld()
  events = []
  server = await startEventServer({ onEvent: (e) => void events.push(e), onPlan: world.desk.present, tools: { updateSummary: noTool, addToInbox: noTool, syncJira: noTool } })
  server.registerSession('tok', SESSION, 'T1')
})
afterEach(async () => server.close().catch(() => undefined))

const body = (plan: string, over: Record<string, unknown> = {}): string => JSON.stringify({ session_id: SESSION, hook_event_name: 'PermissionRequest', tool_name: 'ExitPlanMode', tool_input: { plan }, ...over })
const post = (path: string, text: string, o: { token?: string; signal?: AbortSignal } = {}): Promise<Response> =>
  fetch(`http://127.0.0.1:${server.port}${path}`, { method: 'POST', headers: { authorization: `Bearer ${o.token ?? 'tok'}`, 'content-type': 'application/json' }, body: text, ...(o.signal && { signal: o.signal }) })
/** The answer when there is one by now. */
async function soon(asked: Promise<Response>): Promise<unknown> {
  const waits = Symbol()
  const first = await Promise.race([asked, settled(150).then(() => waits)])
  return first === waits ? 'waits' : [(first as Response).status, await (first as Response).json()]
}

describe('the plan of a session', () => {
  it('waits, and the other requests of the same process are answered meanwhile; the plan itself adds no event', async () => {
    const asked = post('/plan', body(PLAN))
    expect(await soon(asked)).toBe('waits')
    expect(await world.shown()).toMatchObject({ state: 'open' })
    expect(events).toEqual([])
    expect((await post('/hook/Notification', JSON.stringify({ session_id: SESSION, notification_type: 'permission_prompt' }))).status).toBe(200)
    expect(events).toHaveLength(1)
    world.event({ kind: 'interrupt' })
    expect(await soon(asked)).toEqual([200, {}])
  })

  it('a second one lets go of the first', async () => {
    const first = post('/plan', body(PLAN))
    await soon(first)
    const second = post('/plan', body(PLAN))
    expect([await soon(first), await soon(second)]).toEqual([[200, {}], 'waits'])
  })

  it('is approved with the plan as it came, however long and whatever characters it has, and the request ends with it', async () => {
    const plan = `1. **Delete** \u202Egpj.exe\t\n2. ${'word '.repeat(30_000)}`
    const input = { plan, planFilePath: world.planFile, allowedPrompts: [] }
    writeFileSync(world.planFile, plan)
    const asked = post('/plan', body(plan, { tool_input: input }))
    expect(await soon(asked)).toBe('waits')
    const { id } = (await world.shown())!
    expect(await world.desk.approve('T1', id, 'edit')).toEqual({ ok: true })
    expect(await soon(asked)).toEqual([200, { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] } } }])
    // Once more, and when the process ends: nothing.
    expect((await world.desk.approve('T1', id, 'edit')).ok).toBe(false)
    server.revokeSession('tok')
    expect(await world.shown()).toMatchObject({ state: 'approving' })
  })

  it('is not said to be approved when Claude Code has closed the request', async () => {
    const stop = new AbortController()
    const asked = post('/plan', body(PLAN), { signal: stop.signal }).catch(() => undefined)
    await settled(100)
    const { id } = (await world.shown())!
    stop.abort()
    await asked
    await settled(100)
    expect((await world.desk.approve('T1', id, 'ask')).ok).toBe(false)
  })

  it('of 200 KB is whole', async () => {
    const plan = `1. ${'word '.repeat(39_000)}\n2. end`
    expect(await soon(post('/plan', body(plan)))).toBe('waits')
    const shown = await world.shown()
    expect([shown!.text.endsWith('2. end'), shown!.isCut]).toEqual([true, undefined])
  })

  it.each([
    ['broken', '{ "tool_name": '],
    ['empty', ''],
    ['no object', '5'],
    ['larger than the server takes', body('x'.repeat(1_100_000))],
    ['of a helper', body(PLAN, { agent_id: 'a1' })],
    ['about another tool', body(PLAN, { tool_name: 'Edit' })]
  ])('a body that is %s is left to the terminal', async (_name, text) => {
    expect(await soon(post('/plan', text))).toEqual([200, {}])
  })

  it('is taken from the process of a ticket only', async () => {
    server.registerSession('run', 'r')
    expect(await soon(post('/plan', body(PLAN), { token: 'run' }))).toEqual([200, {}])
    expect((await post('/plan', body(PLAN), { token: 'other' })).status).toBe(401)
    expect(await world.shown()).toBeUndefined()
  })

  it('is let go when the token of its process ends: at its end, Mark done and a quit', async () => {
    const asked = post('/plan', body(PLAN))
    await soon(asked)
    server.revokeSession('tok')
    expect(await soon(asked)).toEqual([200, {}])
    expect(await world.shown()).toMatchObject({ state: 'closed' })
  })

  it('is closed when Claude Code goes away, or runs into its time limit', async () => {
    const stop = new AbortController()
    const asked = post('/plan', body(PLAN), { signal: stop.signal }).catch(() => undefined)
    await settled(100)
    expect(await world.shown()).toMatchObject({ state: 'open' })
    stop.abort()
    await asked
    await settled(100)
    expect(await world.shown()).toMatchObject({ state: 'closed' })
  })

  it('does not hold up the end of the server', async () => {
    const asked = post('/plan', body(PLAN)).catch(() => 'gone')
    await settled(100)
    const before = Date.now()
    await server.close()
    expect(Date.now() - before).toBeLessThan(1000)
    expect(await asked).toBe('gone')
  })
})

describe('the hook in the plugin', () => {
  const requests = async (planHook: boolean): Promise<Array<{ matcher?: string; hooks: Array<Record<string, unknown>> }>> => {
    const dir = await mkdtemp(join(tmpdir(), 'td-plug-'))
    await writePlugin(dir, { port: 4321, planHook })
    return (JSON.parse(await readFile(join(dir, 'hooks/hooks.json'), 'utf8')) as { hooks: Record<string, []> }).hooks['PermissionRequest']!
  }

  it('is for plans alone, beside the one of all requests, and never blocks when the app is gone', async () => {
    const [all, plan, ...more] = await requests(true)
    expect(all).toEqual((await requests(false))[0])
    expect(more).toEqual([])
    expect(plan).toEqual({
      matcher: 'ExitPlanMode',
      hooks: [{ type: 'http', url: 'http://127.0.0.1:4321/plan', headers: { Authorization: 'Bearer $TD_TOKEN' }, allowedEnvVars: ['TD_TOKEN'], timeout: 43_200 }]
    })
  })

  it('is not there for a Claude Code that is not known to have it', async () => {
    expect(await requests(false)).toHaveLength(1)
    expect(['2.1.355', '2.1.356', '2.1.358'].map((v) => detectCapabilities(v).planHook)).toEqual([false, true, true])
  })
})

describe("the window's calls", () => {
  type Handler = (event: unknown, ...args: unknown[]) => Promise<PlanResult>
  const handlers = new Map<string, Handler>()
  const call = (channel: string, ...args: unknown[]): Promise<PlanResult> => handlers.get(channel)!({}, ...args)
  beforeEach(() => registerPlanIpc({ ipcMain: { handle: (c, fn) => void handlers.set(c, fn as Handler), on: () => undefined }, desk: world.desk, store: { list: async () => [ticket()] } }))

  it('approve only with a plan of the desk and one of the two ways, and nothing beside them', async () => {
    const asked = post('/plan', body(PLAN))
    await soon(asked)
    const { id } = (await world.shown())!
    for (const args of [['T1', id], ['T1', id, 'auto'], ['T1', id, 'bypassPermissions'], ['T1', id, 'ask', 'more'], ['../T1', id, 'ask'], ['T1', 'plan-1', 'ask'], ['T1', null, 'ask'], ['T1', randomUUID(), 'ask'], []]) {
      expect(await call(IPC.plansApprove, ...args), JSON.stringify(args)).toMatchObject({ ok: false, reason: expect.any(String) as string })
    }
    expect(await soon(asked)).toBe('waits')
    expect(await call(IPC.plansApprove, 'T1', id, 'ask')).toEqual({ ok: true })
  })

  it('never reject: what goes wrong comes back as a reason', async () => {
    expect(await call(IPC.plansComment, 'T1', { id: randomUUID(), planId: randomUUID(), step: 1, text: 'x'.repeat(MAX_COMMENT_CHARS + 1) })).toEqual({ ok: false, reason: 'Your comment could not be saved.' })
    await writeFile(join(world.root, 'tickets/T1/plan-comments.json'), 'broken')
    expect(await call(IPC.plansComment, 'T1', { id: randomUUID(), planId: randomUUID(), step: 1, text: 'x' })).toMatchObject({ ok: false, reason: expect.stringContaining('plan-comments.json is damaged') as string })
  })
})

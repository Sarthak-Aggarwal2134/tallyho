// The hooks around a shortening of Claude's memory, over the real local server, with what main does behind it. Whatever becomes of a
// checkpoint, Claude Code has its answer at once, and that answer changes nothing.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { IPC } from '@shared/ipc'
import { createEventHandler, withEventBroadcast } from '../../src/main/ipc'
import type { MemoryDeps } from '../../src/main/memory/memoryDesk'
import { HOOK_WAIT_MS, startEventServer, type EventServer } from '../../src/main/server/eventServer'
import { memoryWorld, MODEL, session, settled, type World } from './memoryWorld'

const S = session()
const noTool = async (): Promise<string> => ''
let server: EventServer | undefined
afterEach(async () => server?.close().catch(() => undefined))

async function start(over: (w: World) => Partial<MemoryDeps> = () => ({})) {
  const w = await memoryWorld()
  w.again({ now: Date.now, ...over(w) })
  const sent: unknown[] = []
  const store = withEventBroadcast(w.store, (channel, ...args) => void (channel === IPC.eventsOnEvent && sent.push(args)))
  const record = createEventHandler({ store, sessions: { followSession: async () => undefined } })
  server = await startEventServer({
    onEvent: (e, id, body) => {
      const looked = record(e, id, body)
      w.desk.onEvent(id, e, body)
      return looked
    },
    tools: { updateSummary: noTool, addToInbox: noTool, syncJira: noTool }
  })
  server.registerSession('tok', S, 'T1')
  /** The answer, and how long it took. */
  const post = async (name: string, body: Record<string, unknown> = {}, token = 'tok'): Promise<[number, unknown, number]> => {
    const at = performance.now()
    const res = await fetch(`http://127.0.0.1:${server!.port}/hook/${name}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ session_id: S, hook_event_name: name, ...body }) })
    return [res.status, await res.json().catch(() => undefined), performance.now() - at]
  }
  return { w, sent, post }
}

const never = new Promise<never>(() => undefined)
const broken = async (): Promise<never> => Promise.reject(new Error('no disk'))

describe('a shortening', () => {
  it.each<[string, (w: World) => Partial<MemoryDeps>]>([
    ['all is well', () => ({})],
    ['the checkpoint is never saved', ({ store }) => ({ store: { ...store, updateNote: () => never } })],
    ['the log is never read', ({ store }) => ({ store: { ...store, settled: () => never, readEvents: () => never } })],
    ['nothing can be saved or read', ({ store }) => ({ store: { ...store, updateNote: broken, readNote: broken, readEvents: broken, readSummary: broken, settled: broken } })],
    ['no ticket can be read', () => ({ ticket: broken })]
  ])('is answered at once with {} when %s', async (_when, over) => {
    const { w, post } = await start(over)
    for (const [name, body] of [['PreCompact', { trigger: 'auto', custom_instructions: null }], ['PostCompact', { trigger: 'auto', compact_summary: 'x'.repeat(200_000) }], ['Stop', {}]] as const) {
      const [status, answer, ms] = await post(name, body)
      expect([name, status, answer]).toEqual([name, 200, {}])
      expect(ms, name).toBeLessThan(HOOK_WAIT_MS / 2)
    }
    await settled(50)
    w.desk.stop()
  })

  it('goes from the bodies of the hooks into the checkpoint and the meter, and its summary into neither the log nor the window', async () => {
    const { w, sent, post } = await start()
    const more = { model: MODEL, context_window: { context_window_size: 1_000_000 } }
    await post('PreToolUse', { tool_name: 'Bash', tool_use_id: 'c1', tool_input: { command: 'npm test' }, ...more })
    await post('PostToolUse', { tool_name: 'Bash', tool_use_id: 'c1', tool_input: { command: 'npm test' }, tool_response: { stdout: 'ok', stderr: '', interrupted: false }, ...more })
    w.record.set(S, { tokens: 820_000, at: 5, model: MODEL })
    await post('Stop', more)
    await settled(80)
    expect((await w.desk.read('T1')).reading).toMatchObject({ is: 'known', tokens: 820_000, of: 1_000_000 })
    await post('PreCompact', { trigger: 'manual', custom_instructions: null })
    // Claude Code's own helper, which writes the summary.
    await post('SubagentStop', { agent_id: 'a1', agent_type: '', last_assistant_message: '<summary>the hidden plan</summary>', ...more })
    await post('PostCompact', { trigger: 'manual', compact_summary: '<summary>the hidden plan</summary>' })
    await settled(120)
    const { reading, checkpoints } = await w.desk.read('T1')
    expect(reading).toEqual({ is: 'shortened' })
    expect(await w.desk.checkpoint('T1', checkpoints[0]!.id)).toMatchObject({ by: 'manual', summary: 'the hidden plan', commands: [{ command: 'npm test', end: 'well' }] })
    const log = await readFile(join(w.root, 'tickets', 'T1', 'events.jsonl'), 'utf8')
    expect(log).toContain('"memory-shortened"')
    for (const text of [log, JSON.stringify(sent), JSON.stringify(w.shown)]) expect(text).not.toContain('hidden')
  })

  it("puts no word of the summary into the log or the window in a session that runs as an agent, whose name Claude Code's own helper has", async () => {
    const { w, sent, post } = await start()
    const as = { agent_type: 'code-reviewer' }
    await post('UserPromptSubmit', { prompt: '/compact later', ...as })
    await post('PreCompact', { trigger: 'manual', custom_instructions: null, ...as })
    await post('SubagentStop', { agent_id: 'a1', ...as, last_assistant_message: '<summary>the hidden plan</summary>' })
    await post('PostCompact', { trigger: 'manual', compact_summary: '<summary>the hidden plan</summary>', ...as })
    await settled(120)
    expect((await w.desk.read('T1')).checkpoints).toHaveLength(1)
    const log = await readFile(join(w.root, 'tickets', 'T1', 'events.jsonl'), 'utf8')
    expect(log).toContain('helper-stop')
    for (const text of [log, JSON.stringify(sent), JSON.stringify(w.shown)]) expect(text).not.toContain('hidden')
  })

  it("of a check, which has no ticket, or with an odd body adds nothing and is answered all the same", async () => {
    const { w, sent, post } = await start()
    server!.registerSession('run', 'r')
    expect((await post('PreCompact', { trigger: 'auto' }, 'run')).slice(0, 2)).toEqual([200, {}])
    expect((await post('PostCompact', { session_id: 7 })).slice(0, 2)).toEqual([200, {}])
    await settled(50)
    expect([sent, (await w.desk.read('T1')).checkpoints]).toEqual([[], []])
  })
})

// A ticket's log as Claude Code's own hook bodies make it, for the tests of the judge.
import { parseHookEvent, tdEventSchema, type TdEvent } from '../../../src/shared/events'
import { readCommand, scriptOf } from '../../../src/shared/testing/command'

export const FOLDER = '/work/shop'
export const PASSES = ' Test Files  4 passed (4)\n      Tests  12 passed (12)\n'
export const FAILS = ' Test Files  1 failed | 3 passed (4)\n      Tests  1 failed | 11 passed (12)\n'

export interface RunOptions {
  id?: string
  output?: string
  /** What the failure hook says; without it the call went well. */
  error?: string
  /** On top of `stdout`, `stderr` and `interrupted`, as in a saved session; null for a body without a response. */
  response?: Record<string, unknown> | null
  input?: Record<string, unknown>
  /** The code before and after; undefined: the app could not look. */
  before?: string | undefined
  after?: string | undefined
  dir?: string | undefined
  /** What main found out when it began. A script of package.json is one that the app can follow, unless this says otherwise. */
  facts?: Partial<Pick<Extract<TdEvent, { kind: 'code-seen' }>, 'doubt' | 'place' | 'script' | 'isTest' | 'runs'>>
  /** Without the looks, as in a log of an older version. */
  isOld?: boolean
  /** As a version wrote it that kept neither the end of a run nor its numbers: the call was over, and at most that it was an error. Without the looks too. */
  isBare?: boolean
  agentId?: string
  /** Its end never comes. */
  isOpen?: boolean
}

export function createLog() {
  const events: TdEvent[] = []
  let at = 1000
  let n = 0
  const add = (e: TdEvent | null): void => {
    if (!e) throw new Error('No event')
    // As it is read back from disk.
    events.push(tdEventSchema.parse(JSON.parse(JSON.stringify(e))))
  }
  const body = { session_id: 's', cwd: FOLDER }
  const log = {
    events,
    now: () => at,
    later: (ms = 1000): number => (at += ms),
    add: (e: TdEvent) => add(e),
    hook: (name: string, more: Record<string, unknown> = {}) => add(parseHookEvent(name, { ...body, ...more }, log.later())),
    call(tool: string, input: Record<string, unknown>) {
      const id = `u${++n}`
      log.hook('PreToolUse', { tool_name: tool, tool_use_id: id, tool_input: input })
      log.hook('PostToolUse', { tool_name: tool, tool_use_id: id, tool_input: input, tool_response: {} })
    },
    /** Its beginning, and what ends it: other runs can come between the two. */
    begin(command: string, given: RunOptions = {}): { id: string; end(): void } {
      const o = given.isBare ? { ...given, isOld: true } : given
      const id = o.id ?? `u${++n}`
      const call = { tool_name: 'Bash', tool_use_id: id, tool_input: { command, ...o.input }, ...(o.agentId && { agent_id: o.agentId, agent_type: 'Explore' }) }
      const tree = (key: 'before' | 'after'): string | undefined => (key in o ? o[key] : 'A')
      const dir = 'dir' in o ? o.dir : ''
      log.hook('PreToolUse', call)
      const looks = (when: 'start' | 'end', of: string | undefined): void => add({ kind: 'code-seen', at: log.later(), sessionId: 's', toolUseId: id, when, ...(of !== undefined && { tree: of }), ...(when === 'start' && { ...(dir !== undefined && { dir }), ...(readCommand(command).parts.some(scriptOf) && { script: 'followed' as const }), ...o.facts }) })
      if (!o.isOld) looks('start', tree('before'))
      return {
        id,
        end() {
          if (o.error !== undefined) log.hook('PostToolUseFailure', { ...call, error: o.error })
          else log.hook('PostToolUse', { ...call, ...(typeof o.response === 'string' ? { tool_response: PASSES } : o.response !== null && { tool_response: { stdout: o.output ?? PASSES, stderr: '', interrupted: false, isImage: false, noOutputExpected: false, ...o.response } }) })
          const over = events.at(-1)
          if (o.isBare && over?.kind === 'tool-end') for (const key of ['end', 'counts', 'says', 'neverBegan'] as const) delete over[key]
          if (!o.isOld) looks('end', tree('after'))
        }
      }
    },
    run(command: string, o: RunOptions = {}): string {
      const { id, end } = log.begin(command, o)
      if (!o.isOpen) end()
      return id
    }
  }
  return log
}

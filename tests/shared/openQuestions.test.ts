// What is open, from the log alone: who asks, what, and since when.
import { describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import { MAIN } from '@shared/helpersAtWork'
import { callOfQuestion, SOMEONE } from '@shared/openQuestions'
import { deriveStatus, openQuestions } from '@shared/status'

type Input = Record<string, unknown>
const s = { sessionId: 's' }
const helper = (id: string | undefined): { agentId?: string; agentType?: string } => (id === undefined ? {} : { agentId: id, agentType: 'Explore' })
const start = (at: number, toolUseId: string, tool: string, input: Input = {}, by?: string): TdEvent => ({ kind: 'tool-start', at, ...s, toolUseId, tool, input, ...helper(by) })
const end = (at: number, toolUseId: string, tool: string, by?: string): TdEvent => ({ kind: 'tool-end', at, ...s, toolUseId, tool, ok: true, ...helper(by) })
const asks = (at: number, tool?: string, input?: Input, agentId?: string): TdEvent => ({ kind: 'permission-request', at, ...s, ...(tool !== undefined && { tool }), ...(input && { input }), ...(agentId !== undefined && { agentId }) })
const prompt: TdEvent = { kind: 'prompt', at: 1, ...s, text: 'go', fromHelper: false }
const reminder = (at: number): TdEvent => ({ kind: 'notification', at, ...s, notificationType: 'permission_prompt' })
const answered = (at: number, question: string, said: 'yes' | 'no' = 'yes'): TdEvent => ({ kind: 'question-answered', at, ...s, question, said })

describe('the questions that are open', () => {
  it('name the asker, the tool, its input and the time', () => {
    expect(openQuestions([prompt, start(2, 'a', 'Bash', { command: 'ls' }), asks(3, 'Bash', { command: 'ls' })])).toEqual([{ id: 'a@3', asker: MAIN, tool: 'Bash', input: { command: 'ls' }, since: 3 }])
    expect(openQuestions([start(2, 'a', 'Bash', { command: 'ls' }, 'h1'), asks(3, 'Bash', { command: 'ls' }, 'h1')])).toEqual([{ id: 'a@3', asker: 'h1', agentType: 'Explore', tool: 'Bash', input: { command: 'ls' }, since: 3 }])
  })

  it('are several beside each other, each with its own input', () => {
    const two = [prompt, start(2, 'a', 'Bash', { command: 'a' }), start(2, 'b', 'Bash', { command: 'b' }), asks(3, 'Bash', { command: 'a' }), asks(3, 'Bash', { command: 'b' })]
    expect(openQuestions(two).map((q) => [q.id, q.input])).toEqual([['a@3', { command: 'a' }], ['b@3', { command: 'b' }]])
    expect(openQuestions([...two, end(4, 'a', 'Bash')]).map((q) => q.id)).toEqual(['b@3'])
    expect(openQuestions([...two, start(4, 'c', 'Read')])).toEqual([])
  })

  it('are kept apart also when no call of theirs is known', () => {
    const two = [prompt, asks(3, 'Bash', { command: 'a' }), asks(3, 'Edit', { file_path: 'b' })]
    const open = openQuestions(two)
    expect(open.map((q) => q.tool)).toEqual(['Bash', 'Edit'])
    expect(new Set(open.map((q) => q.id)).size).toBe(2)
    expect(openQuestions([...two, end(4, 'x', 'Read')])).toEqual([])
  })

  it('have ids of their own in the same millisecond, whoever asks', () => {
    const many = [prompt, asks(3, 'Bash', { command: 'a' }), asks(3, 'Bash', { command: 'b' }), asks(3, 'Bash', { command: 'a' }, 'h1'), asks(3, 'Bash', { command: 'a' }, 'h2')]
    const ids = openQuestions(many).map((q) => q.id)
    expect(ids).toHaveLength(4)
    expect(new Set(ids).size).toBe(4)
    // What was asked and is over changes none of them, as the log of another reader may begin later.
    expect(openQuestions([asks(2, 'Read', {}), ...many]).map((q) => q.id)).toEqual(expect.arrayContaining(ids))
  })

  it('say which call they are about, or that nobody knows', () => {
    const [known] = openQuestions([start(2, 'toolu_1@x', 'Bash', {}), asks(3, 'Bash', {})])
    const [unknown] = openQuestions([asks(3, 'Bash', {})])
    expect([callOfQuestion(known!.id), callOfQuestion(unknown!.id), callOfQuestion('')]).toEqual(['toolu_1@x', undefined, undefined])
  })

  it('asked again about the same call it is one, with a new id, since the first time', () => {
    const again = [prompt, start(2, 'a', 'Bash', { command: 'a' }), asks(3, 'Bash', { command: 'a' }), asks(9, 'Bash', { command: 'a' })]
    expect(openQuestions(again)).toMatchObject([{ id: 'a@9', since: 3 }])
    expect(openQuestions([prompt, asks(3, 'Bash', { command: 'a' }), asks(9, 'Bash', { command: 'a' })])).toMatchObject([{ id: '?main@9', since: 3 }])
  })

  it('known only by a notification has no tool, and its reminders are no others', () => {
    expect(openQuestions([prompt, reminder(3), reminder(63)])).toEqual([{ id: '?@3', asker: SOMEONE, since: 3 }])
    expect(openQuestions([prompt, start(2, 'a', 'Bash'), asks(3, 'Bash', {}), reminder(9)])).toHaveLength(1)
  })
})

describe('a question that was answered in the app', () => {
  const asked = [prompt, start(2, 'a', 'Bash', { command: 'long' }), asks(3, 'Bash', { command: 'long' })]

  it('stays until the log shows that it is over, and the ticket needs nobody meanwhile', () => {
    const said = [...asked, answered(5, 'a@3')]
    expect(deriveStatus(said)).toBe('working')
    expect(openQuestions(said)).toMatchObject([{ id: 'a@3', answered: { said: 'yes', at: 5 } }])
    expect(openQuestions([...said, end(900, 'a', 'Bash')])).toEqual([])
    expect(openQuestions([...said, { kind: 'interrupt', at: 6, ...s }])).toEqual([])
  })

  it('answers no other one', () => {
    const two = [prompt, start(2, 'a', 'Bash', { command: 'a' }), start(2, 'b', 'Bash', { command: 'b' }), asks(3, 'Bash', { command: 'a' }), asks(3, 'Bash', { command: 'b' })]
    expect(deriveStatus([...two, answered(5, 'a@3', 'no')])).toBe('needs-you')
    expect(deriveStatus([...two, answered(5, 'a@3', 'no'), answered(6, 'b@3')])).toBe('working')
    for (const id of ['a@4', '', 'c@3']) expect(openQuestions([...two, answered(5, id)]).some((q) => q.answered)).toBe(false)
  })

  it('that Claude Code asks again needs the user again', () => {
    const again = [...asked, answered(5, 'a@3'), asks(8, 'Bash', { command: 'long' })]
    expect(deriveStatus(again)).toBe('needs-you')
    expect(openQuestions(again)).toEqual([{ id: 'a@8', asker: MAIN, tool: 'Bash', input: { command: 'long' }, since: 8 }])
  })

  it('has a reminder on the way, which asks nothing; one that comes later says that a question is on screen', () => {
    expect(deriveStatus([...asked, answered(5000, 'a@3'), reminder(5900)])).toBe('working')
    expect(deriveStatus([...asked, answered(5000, 'a@3'), reminder(11_000)])).toBe('needs-you')
  })
})

import { execFileSync } from 'node:child_process'
import { chmod, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MAX_PLAN_CHARS } from '@shared/planSteps'
import { UnreadableFileError } from '../../src/main/store/files'
import { PLAN, planWorld, settled, ticket } from './planWorld'

const nextCall = { kind: 'tool-start', toolUseId: 'other', tool: 'Read', input: {} } as const

/** Its plan is written down, however long the disk takes. */
const presented = (w: Awaited<ReturnType<typeof planWorld>>): Promise<void> => vi.waitFor(async () => expect(await w.shown()).toBeDefined(), { timeout: 5000 })

describe('a plan that is presented', () => {
  it('waits, is saved for this user alone, and is told of', async () => {
    const w = await planWorld()
    const a = w.ask()
    expect(await w.shown()).toMatchObject({ ticketId: 'T1', version: 1, state: 'open', text: PLAN.trim(), comments: [] })
    expect(a.answers).toEqual([])
    // Told once it is on disk, which can take a while on a busy machine.
    await expect.poll(() => w.told.length).toBe(1)
    expect(((await stat(join(w.root, 'tickets/T1/plans.json'))).mode & 0o777).toString(8)).toBe('600')
  })

  it.each<[string, Record<string, unknown>]>([
    ['of a helper', { agent_id: 'a1' }],
    ['that is another question', { tool_name: 'Bash', tool_input: { command: 'rm -rf .', plan: PLAN } }],
    ['without a text', { tool_input: {} }],
    ['whose text is empty', { tool_input: { plan: ' \n' } }],
    ['whose text is none', { tool_input: { plan: 5 } }],
    ['without a session', { session_id: undefined }]
  ])('%s is left to the terminal at once', async (_name, body) => {
    const w = await planWorld()
    expect(w.ask(PLAN, { body }).answers).toEqual([{}])
    expect(await w.shown()).toBeUndefined()
  })

  it.each([{ done: true }, { mergedInto: 'T2' }])('is left to the terminal for a ticket that is %j', async (over) => {
    const w = await planWorld({ ticket: async () => ticket(over) })
    const a = w.ask()
    await settled()
    expect(a.answers).toEqual([{}])
  })

  it('one that cannot be saved is left to the terminal, and a file that cannot be read is not written over', async () => {
    const w = await planWorld()
    const file = join(w.root, 'tickets/T1/plans.json')
    await writeFile(file, '{ "versions": [ broken')
    const a = w.ask()
    await settled()
    expect(a.answers).toEqual([{}])
    expect(await readFile(file, 'utf8')).toBe('{ "versions": [ broken')
    expect(w.errors[0]).toBeInstanceOf(UnreadableFileError)
  })

  it('is cut when it is far too long, and says so', async () => {
    const w = await planWorld()
    w.ask('a'.repeat(MAX_PLAN_CHARS + 1))
    expect(await w.shown()).toMatchObject({ isCut: true })
  })

  it('the last five versions are kept', async () => {
    const w = await planWorld()
    for (let i = 0; i < 7; i++) {
      w.ask(`plan ${i}`)
      // One that the next follows before it is written down counts for nothing: only the latest waits.
      await vi.waitFor(async () => expect((await w.shown())?.text).toBe(`plan ${i}`), { timeout: 5000 })
    }
    const saved = async (): Promise<unknown> => (JSON.parse(await readFile(join(w.root, 'tickets/T1/plans.json'), 'utf8')) as { versions: Array<{ version: number; text: string; state: string }> }).versions.map((v) => [v.version, v.text, v.state])
    await expect.poll(saved, { timeout: 5000 }).toEqual([[3, 'plan 2', 'closed'], [4, 'plan 3', 'closed'], [5, 'plan 4', 'closed'], [6, 'plan 5', 'closed'], [7, 'plan 6', 'open']])
  })

  it('a field that a newer version of the app has written stays', async () => {
    const w = await planWorld()
    const file = join(w.root, 'tickets/T1/plans.json')
    await writeFile(file, JSON.stringify({ later: 1, versions: [{ id: 'x', version: 1, sessionId: 'x', at: 1, text: 'old', state: 'shelved', colour: 'red' }] }))
    expect(await w.shown()).toMatchObject({ state: 'closed', text: 'old' })
    w.ask()
    await settled()
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ later: 1, versions: [{ state: 'shelved', colour: 'red' }, { version: 1, state: 'open' }] })
  })
})

describe('the plans before the latest one', () => {
  it('can be read again with what was written on each, and nothing waits for them', async () => {
    const w = await planWorld()
    const a = w.ask('1. First\n2. Second')
    const first = (await w.shown())!
    await w.desk.comment('T1', w.say(first, 2, 'Shorter.'))
    await w.desk.sendBack('T1', first.id)
    expect(await w.desk.earlier('T1')).toEqual([])
    w.ask('1. First\n2. Shorter')
    await settled()
    const [one, ...more] = await w.desk.earlier('T1')
    expect(more).toEqual([])
    expect(one).toMatchObject({ id: first.id, version: 1, text: '1. First\n2. Second', state: 'sent', comments: [{ step: 2, text: 'Shorter.', sentWith: first.id }] })
    // An old one can be read, and not approved: its request is answered.
    expect(await w.desk.approve('T1', first.id, 'edit')).toMatchObject({ ok: false })
    expect(a.answers).toHaveLength(1)
  })

  it('a ticket without a plan has none', async () => {
    const w = await planWorld()
    expect(await w.desk.earlier('T1')).toEqual([])
  })
})

describe('one that waits is let go without a decision', () => {
  it.each<[string, Record<string, unknown> & { kind: string }, string]>([
    ['the main Claude goes on with another call', { ...nextCall }, 'closed'],
    ['the turn ends', { kind: 'turn-stop', backgroundTasks: [] }, 'closed'],
    ['the turn fails', { kind: 'turn-failed' }, 'closed'],
    ['Esc', { kind: 'interrupt' }, 'closed'],
    ['the session ends', { kind: 'session-end' }, 'closed'],
    ['the call of the plan ends: it was approved in the terminal', { kind: 'tool-end', tool: 'ExitPlanMode', toolUseId: 'call-1', ok: true }, 'approved'],
    ['the call of the plan fails', { kind: 'tool-end', tool: 'ExitPlanMode', toolUseId: 'call-1', ok: false }, 'closed']
  ])('when %s', async (_name, e, state) => {
    const w = await planWorld()
    const a = w.ask()
    await presented(w)
    w.event(e as never)
    expect(a.answers).toEqual([{}])
    expect(await w.shown()).toMatchObject({ state })
  })

  it.each<[string, Record<string, unknown> & { kind: string }]>([
    ['a message: it can be sent while the question is there', { kind: 'prompt', text: 'x', fromHelper: false }],
    ["a helper's call", { ...nextCall, agentId: 'a1' }],
    ["the end of a helper's call", { kind: 'tool-end', tool: 'ExitPlanMode', toolUseId: 'call-1', agentId: 'a1', ok: true }],
    ['the end of a helper', { kind: 'helper-stop', agentId: 'a1', agentType: 'Explore' }],
    ['the end of another call', { kind: 'tool-end', tool: 'Read', toolUseId: 'other', ok: true }],
    ['the end of an older plan', { kind: 'tool-end', tool: 'ExitPlanMode', toolUseId: 'call-0', ok: true }],
    ['its own call, told of twice', { kind: 'tool-start', toolUseId: 'call-1', tool: 'ExitPlanMode', input: {} }],
    ['the reminder of the question', { kind: 'notification', notificationType: 'permission_prompt' }]
  ])('but not by %s', async (_name, e) => {
    const w = await planWorld()
    const a = w.ask()
    await presented(w)
    w.event(e as never)
    expect(a.answers).toEqual([])
    expect(await w.shown()).toMatchObject({ state: 'open' })
  })

  it('when a newer one comes: a session has one that waits at most', async () => {
    const w = await planWorld()
    const [a, b] = [w.ask(), w.ask('1. Other\n2. More', { isSilent: true })]
    await settled()
    expect([a.answers, b.answers]).toEqual([[{}], []])
    expect(await w.shown()).toMatchObject({ text: '1. Other\n2. More', state: 'open' })
  })

  it('when Claude Code closes the request, or its process ends', async () => {
    const w = await planWorld()
    const a = w.ask()
    await presented(w)
    a.close()
    expect(a.answers).toEqual([])
    expect(await w.shown()).toMatchObject({ state: 'closed' })
  })

  it('of two tickets each has its own', async () => {
    const w = await planWorld({ ticket: async (id) => ticket({ id }) })
    const [a, b] = [w.ask(), w.ask(PLAN, { id: 'T2' })]
    w.event({ ...nextCall }, 'T2')
    expect([a.answers, b.answers]).toEqual([[], [{}]])
  })

  it('what ends while it is still being saved is not shown as open', async () => {
    const w = await planWorld()
    const a = w.ask()
    w.event({ kind: 'interrupt' })
    expect(a.answers).toEqual([{}])
    expect((await w.shown())?.state).not.toBe('open')
  })

  it('after a start of the app nothing waits, whatever the file says', async () => {
    const w = await planWorld()
    w.ask()
    await settled()
    const again = await planWorld({}, w.root)
    expect(await again.shown()).toMatchObject({ state: 'closed' })
  })
})

describe('comments', () => {
  it('are saved as they are written, and are there after a start of the app', async () => {
    const w = await planWorld()
    w.ask()
    const plan = (await w.shown())!
    const c = w.say(plan, 2, 'match')
    expect(await w.desk.comment('T1', c)).toEqual({ ok: true })
    await Promise.all(['match p', 'match parts', 'match parts of words\u202E'].map((text) => w.desk.comment('T1', { ...c, text })))
    const again = await planWorld({}, w.root)
    expect(await again.shown()).toMatchObject({ comments: [{ step: 2, title: 'Write the "test"', version: 1, text: 'match parts of words' }] })
  })

  it('stay when a new version comes, and one that was still being written then is saved too', async () => {
    const w = await planWorld()
    w.ask()
    const first = (await w.shown())!
    const c = w.say(first, 1, 'a')
    await w.desk.comment('T1', c)
    w.ask('1. New\n2. Plan')
    await settled()
    await w.desk.comment('T1', { ...c, text: 'a b' })
    await w.desk.comment('T1', w.say(first, null, 'late'))
    expect(await w.shown()).toMatchObject({ version: 2, comments: [{ planId: first.id, text: 'a b' }, { planId: first.id, text: 'late' }] })
  })

  it('one that cannot be saved is still told of, so it can be seen, sent and removed', async () => {
    const w = await planWorld()
    const dir = join(w.root, 'tickets/T1')
    w.ask()
    const plan = (await w.shown())!
    const c = w.say(plan, 1, 'why')
    await chmod(dir, 0o500)
    await expect(w.desk.comment('T1', c)).rejects.toThrow()
    expect(w.told.at(-1)!.comments).toMatchObject([{ id: c.id, text: 'why' }])
    await expect(w.desk.comment('T1', { ...c, text: '' })).rejects.toThrow()
    expect(w.told.at(-1)!.comments).toEqual([])
    await chmod(dir, 0o700)
    expect(await w.desk.approve('T1', plan.id, 'ask')).toEqual({ ok: true })
  })

  it('an empty one is taken away', async () => {
    const w = await planWorld()
    w.ask()
    const c = w.say((await w.shown())!, null, 'x')
    await w.desk.comment('T1', c)
    await w.desk.comment('T1', { ...c, text: ' ' })
    expect(await w.shown()).toMatchObject({ comments: [] })
  })

  it('on a plan or a step that is not there nothing is saved, and it says so', async () => {
    const w = await planWorld()
    w.ask()
    const plan = (await w.shown())!
    expect(await w.desk.comment('T1', { ...w.say(plan, 1, 'x'), planId: 'other' })).toMatchObject({ ok: false })
    expect(await w.desk.comment('T1', w.say(plan, 9, 'x'))).toMatchObject({ ok: false })
  })
})

const allowed = (mode: string, input: unknown): unknown => ({
  hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'setMode', mode, destination: 'session' }] } }
})
const planEnd = (callId: string, ok = true) => ({ kind: 'tool-end', tool: 'ExitPlanMode', toolUseId: callId, ok }) as const

describe('an approval', () => {
  it.each([['ask', 'default'], ['edit', 'acceptEdits']] as const)('"%s" answers with the plan as it came, and always sets the mode', async (how, mode) => {
    const w = await planWorld()
    const a = w.ask()
    const { id } = (await w.shown())!
    expect(await w.desk.approve('T1', id, how)).toEqual({ ok: true })
    expect(a.answers).toEqual([allowed(mode, a.input)])
  })

  it('"Approved" is said only once Claude Code has said so', async () => {
    const w = await planWorld()
    const a = w.ask()
    await w.desk.approve('T1', (await w.shown())!.id, 'ask')
    expect(await w.shown()).toMatchObject({ state: 'approving' })
    w.event(planEnd(a.callId))
    expect(await w.shown()).toMatchObject({ state: 'approved' })
  })

  it.each<[string, Record<string, unknown> & { kind: string }]>([['Claude goes on with something else', { ...nextCall }], ['the turn ends', { kind: 'turn-stop', backgroundTasks: [] }], ['the call fails', planEnd('call-1', false)]])('is not taken when %s', async (_name, e) => {
    const w = await planWorld()
    w.ask()
    await w.desk.approve('T1', (await w.shown())!.id, 'ask')
    w.event(e as never)
    expect(await w.shown()).toMatchObject({ state: 'not-taken' })
  })

  it('that nobody confirms in time is said to be not taken, until it is confirmed after all', async () => {
    const w = await planWorld({ confirmMs: 20 })
    const a = w.ask()
    await w.desk.approve('T1', (await w.shown())!.id, 'ask')
    await settled(60)
    expect(await w.shown()).toMatchObject({ state: 'not-taken' })
    w.event(planEnd(a.callId))
    expect(await w.shown()).toMatchObject({ state: 'approved' })
  })

  it('of version 1 cannot approve version 2, and nothing is answered', async () => {
    const w = await planWorld()
    const a = w.ask()
    const { id } = (await w.shown())!
    const b = w.ask('1. Delete everything\n2. Done')
    // Also while the second is still being saved.
    expect(await w.desk.approve('T1', id, 'edit')).toMatchObject({ ok: false })
    await settled()
    expect(await w.desk.approve('T1', id, 'edit')).toMatchObject({ ok: false })
    expect([a.answers, b.answers]).toEqual([[{}], []])
  })

  it('is refused for a plan that is closed, of an earlier start, or of another ticket', async () => {
    const w = await planWorld({ ticket: async (id) => ticket({ id }) })
    const a = w.ask()
    const { id } = (await w.shown())!
    expect(await w.desk.approve('T2', id, 'ask')).toMatchObject({ ok: false })
    const again = await planWorld({}, w.root)
    await again.shown()
    expect(await again.desk.approve('T1', id, 'ask')).toMatchObject({ ok: false })
    expect(a.answers).toEqual([])
    w.event({ kind: 'interrupt' })
    expect(await w.desk.approve('T1', id, 'ask')).toMatchObject({ ok: false })
    expect(a.answers).toEqual([{}])
  })

  it('two clicks at once answer once, and the first one counts', async () => {
    for (let i = 0; i < 40; i++) {
      const w = await planWorld()
      const a = w.ask()
      const { id } = (await w.shown())!
      const all = await Promise.all([w.desk.approve('T1', id, 'ask'), w.desk.approve('T1', id, 'edit'), w.desk.sendBack('T1', id)])
      expect(all.map((r) => r.ok)).toEqual([true, false, false])
      expect(a.answers).toEqual([allowed('default', a.input)])
    }
  })

  it('is refused while a comment is not sent, also one that is on its way and one of an earlier version', async () => {
    const w = await planWorld()
    w.ask()
    const first = (await w.shown())!
    void w.desk.comment('T1', w.say(first, 1, 'x'))
    expect(await w.desk.approve('T1', first.id, 'ask')).toMatchObject({ ok: false, reason: 'Send or remove your comments first.' })
    const b = w.ask()
    expect(await w.desk.approve('T1', (await w.shown())!.id, 'ask')).toMatchObject({ ok: false })
    expect(b.answers).toEqual([])
  })

  it('is refused without a repo copy, and for a plan that is not shown whole', async () => {
    for (const [over, plan] of [[{ startMode: 'no-copy' }, PLAN], [{}, 'a'.repeat(MAX_PLAN_CHARS + 1)]] as const) {
      const w = await planWorld({ ticket: async () => ticket(over) })
      const a = w.ask(plan)
      expect((await w.desk.approve('T1', (await w.shown())!.id, 'ask')).ok).toBe(false)
      expect(a.answers).toEqual([])
    }
  })

  it('that Claude Code no longer waits for is refused', async () => {
    const w = await planWorld()
    const a = w.ask()
    const { id } = (await w.shown())!
    a.close()
    expect(await w.desk.approve('T1', id, 'ask')).toMatchObject({ ok: false })
  })
})

describe('a plan that the user changed in the terminal with Ctrl+G', () => {
  const CHANGED = 'You changed this plan in the terminal. Approve it there.'
  /** The true reason where nobody can say: with `plansDirectory` in the user's settings each plan is somewhere else. */
  const UNREAD = 'The app cannot see whether you changed this plan in the terminal. Approve it there.'

  it('is not approved here: the card shows the words of before', async () => {
    const w = await planWorld()
    const a = w.ask()
    const { id } = (await w.shown())!
    await writeFile(w.planFile, `${PLAN}4. **My own step**\n`)
    for (const how of ['ask', 'edit'] as const) expect(await w.desk.approve('T1', id, how)).toEqual({ ok: false, reason: CHANGED })
    expect(a.answers).toEqual([])
    expect(await w.shown()).toMatchObject({ state: 'open' })
    // Changed back: it is the plan on the card again.
    await writeFile(w.planFile, PLAN)
    expect(await w.desk.approve('T1', id, 'ask')).toEqual({ ok: true })
  })

  it.each<[string, (w: Awaited<ReturnType<typeof planWorld>>) => Promise<unknown>, string?]>([
    ['is gone', (w) => rm(w.planFile)],
    ['is a folder', (w) => rm(w.planFile).then(() => mkdir(w.planFile))],
    ['is a link to a file with the same text', async (w) => (await rm(w.planFile), await writeFile(join(w.root, 'same.md'), PLAN), symlink(join(w.root, 'same.md'), w.planFile))],
    ['is a pipe that nobody writes to', async (w) => (await rm(w.planFile), execFileSync('mkfifo', [w.planFile]))],
    ['is far larger', (w) => writeFile(w.planFile, 'a'.repeat(3_000_000)), CHANGED],
    ['differs in the case of one letter', (w) => writeFile(w.planFile, PLAN.replace('details', 'Details')), CHANGED]
  ])('nor when its file %s', async (_name, change, reason = UNREAD) => {
    const w = await planWorld()
    const a = w.ask()
    const { id } = (await w.shown())!
    await change(w)
    expect(await w.desk.approve('T1', id, 'edit')).toEqual({ ok: false, reason })
    expect(a.answers).toEqual([])
  })

  it('nor when its file is not in the plans folder of Claude Code, whatever stands in it', async () => {
    const w = await planWorld()
    const other = join(w.root, 'other.md')
    await writeFile(other, PLAN)
    await symlink(w.root, join(w.claudePlans, 'out'))
    for (const planFilePath of [other, join(w.claudePlans, '..', 'other.md'), `${w.claudePlans}/../other.md`, join(w.claudePlans, 'out', 'other.md'), 'a.md', '', 5, null, {}]) {
      const a = w.ask(PLAN, { body: { tool_input: { plan: PLAN, planFilePath } } })
      expect(await w.desk.approve('T1', (await w.shown())!.id, 'ask'), String(planFilePath)).toEqual({ ok: false, reason: UNREAD })
      expect(a.answers).toEqual([])
    }
  })

  it('a Claude Code that names no file is taken at its word', async () => {
    const w = await planWorld()
    const a = w.ask(PLAN, { body: { tool_input: { plan: PLAN } } })
    expect(await w.desk.approve('T1', (await w.shown())!.id, 'ask')).toEqual({ ok: true })
    expect(a.answers).toEqual([allowed('default', { plan: PLAN })])
  })

  it('what comes while the file is read counts: another plan, a comment, an answer in the terminal', async () => {
    for (const what of ['plan', 'comment', 'answer'] as const) {
      const w = await planWorld()
      const a = w.ask()
      const plan = (await w.shown())!
      const click = w.desk.approve('T1', plan.id, 'edit')
      // The click has begun, and its file is being read.
      await Promise.resolve()
      await Promise.resolve()
      const b = what === 'plan' ? w.ask() : undefined
      if (what === 'comment') void w.desk.comment('T1', w.say(plan, 1, 'no'))
      if (what === 'answer') w.event({ kind: 'interrupt' })
      expect(await click, what).toMatchObject({ ok: false })
      expect([a.answers, b?.answers ?? []], what).toEqual([what === 'comment' ? [] : [{}], []])
      // The newer one still waits, and can be answered.
      if (b) expect(await w.desk.approve('T1', (await w.shown())!.id, 'ask')).toEqual({ ok: true })
    }
  })

  it('comments on it are sent all the same, and it is said that they may be about older words', async () => {
    const w = await planWorld()
    const a = w.ask()
    const plan = (await w.shown())!
    await w.desk.comment('T1', w.say(plan, 1, 'x'))
    await writeFile(w.planFile, 'something else')
    expect(await w.desk.sendBack('T1', plan.id)).toEqual({ ok: true, note: 'The plan may have changed in the terminal, so your comments may be about older words.' })
    expect(a.answers).toHaveLength(1)
  })
})

describe('sending a plan back', () => {
  const denied = (message: string): unknown => ({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message } } })

  it('gives Claude the comments in the order of the steps, each with the cut title in quotes, and nothing else of the plan', async () => {
    const w = await planWorld()
    const a = w.ask()
    const plan = (await w.shown())!
    await w.desk.comment('T1', w.say(plan, null, 'keep it short'))
    await w.desk.comment('T1', w.say(plan, 2, 'cover empty notes'))
    await w.desk.comment('T1', w.say(plan, 1, 'match parts\nof words'))
    expect(await w.desk.sendBack('T1', plan.id)).toEqual({ ok: true })
    expect(a.answers).toEqual([
      denied(
        `The user read this plan in the Tallyho app and has not approved it. Comments on its steps:\nStep 1, "Write the script": match parts\nof words\nStep 2, "Write the 'test'": cover empty notes\nOn the whole plan: keep it short\nChange the plan and present it again.`
      )
    ])
    expect(await w.shown()).toMatchObject({ state: 'sent', comments: [{ sentWith: plan.id }, { sentWith: plan.id }, { sentWith: plan.id }] })
  })

  it('a comment on an older version names its own step when this plan has none of that title: a number would mean another step', async () => {
    const w = await planWorld()
    w.ask('1. **Write the script**\n2. **Write the "test"**\n3. **Tidy up**')
    const first = (await w.shown())!
    await w.desk.comment('T1', w.say(first, 1, 'moved'))
    await w.desk.comment('T1', w.say(first, 2, 'do not write it'))
    await w.desk.comment('T1', w.say(first, 3, 'no'))
    const b = w.ask('1. **Look**\n2. **Deploy**')
    const c = w.ask('1. **Look**\n2. **Deploy**\n3. **Write the script**')
    expect(await w.desk.sendBack('T1', (await w.shown())!.id)).toEqual({ ok: true })
    expect(b.answers).toEqual([{}])
    expect(c.answers).toEqual([
      denied(
        `The user read this plan in the Tallyho app and has not approved it. Comments on its steps:\nOn "Write the 'test'", a step of an earlier plan: do not write it\nStep 3, "Write the script": moved\nOn "Tidy up", a step of an earlier plan: no\nChange the plan and present it again.`
      )
    ])
  })

  it('the comments stand beside the next version, and no longer keep it from being approved', async () => {
    const w = await planWorld()
    w.ask()
    const plan = (await w.shown())!
    const c = w.say(plan, 1, 'x')
    await w.desk.comment('T1', c)
    await w.desk.sendBack('T1', plan.id)
    const b = w.ask()
    const second = (await w.shown())!
    expect(second).toMatchObject({ version: 2, state: 'open', comments: [{ text: 'x', sentWith: plan.id }] })
    // What was sent can be taken away, but not changed.
    expect(await w.desk.comment('T1', { ...c, text: 'y' })).toMatchObject({ ok: false })
    expect(await w.desk.approve('T1', second.id, 'ask')).toEqual({ ok: true })
    expect(b.answers).toHaveLength(1)
  })

  it('what Claude may never have heard can be sent again, with this version or as a draft', async () => {
    const w = await planWorld()
    w.desk.onRunning(['T1'])
    w.ask()
    const first = (await w.shown())!
    const c = w.say(first, 1, 'never use rm')
    await w.desk.comment('T1', c)
    await w.desk.sendBack('T1', first.id)
    // On its way: nobody knows yet.
    expect(await w.desk.unsend('T1', c.id)).toMatchObject({ ok: false })
    const b = w.ask()
    const second = (await w.shown())!
    expect(second.comments[0]!.sentWith).toBe(first.id)
    expect(await w.desk.unsend('T1', 'another')).toMatchObject({ ok: false })
    expect(await w.desk.unsend('T1', c.id)).toEqual({ ok: true })
    expect(w.told.at(-1)!.comments).toMatchObject([{ id: c.id, version: 1, text: 'never use rm' }])
    expect(w.told.at(-1)!.comments[0]!.sentWith).toBeUndefined()
    // It is not sent, so it keeps the plan from being approved.
    expect(await w.desk.approve('T1', second.id, 'ask')).toMatchObject({ ok: false })
    expect(await w.desk.sendBack('T1', second.id)).toEqual({ ok: true })
    expect(JSON.stringify(b.answers)).toContain('never use rm')
    // And once a later plan is closed.
    w.ask()
    await w.shown()
    w.event({ ...nextCall })
    expect(await w.desk.unsend('T1', c.id)).toEqual({ ok: true })
    expect(await w.desk.toTerminal('T1', (await w.shown())!.id)).toEqual({ ok: true })
    expect(w.pasted.join()).toContain('never use rm')
    expect(await w.desk.unsend('T1', c.id)).toMatchObject({ ok: false })
  })

  it('comments that are far too long together are not sent, and it says why', async () => {
    const w = await planWorld()
    w.desk.onRunning(['T1'])
    const a = w.ask()
    const plan = (await w.shown())!
    const all = Array.from({ length: 16 }, () => w.say(plan, 1, 'x'.repeat(3990)))
    for (const c of all) await w.desk.comment('T1', c)
    const reason = expect.stringMatching(/^Your comments are too long to go together: 64,\d{3} characters, and 60,000 at most\. Shorten or remove some\.$/) as string
    expect(await w.desk.sendBack('T1', plan.id)).toEqual({ ok: false, reason })
    expect(a.answers).toEqual([])
    expect(await w.shown()).toMatchObject({ state: 'open' })
    w.event({ ...nextCall })
    expect(await w.desk.toTerminal('T1', plan.id)).toEqual({ ok: false, reason })
    expect(w.pasted).toEqual([])
    await w.desk.comment('T1', { ...all[0]!, text: '' })
    await w.desk.comment('T1', { ...all[1]!, text: '' })
    expect(await w.desk.toTerminal('T1', plan.id)).toEqual({ ok: true })
  })

  it('without a comment nothing is sent', async () => {
    const w = await planWorld()
    const a = w.ask()
    expect(await w.desk.sendBack('T1', (await w.shown())!.id)).toMatchObject({ ok: false })
    expect(a.answers).toEqual([])
  })

  it('comments that change while they are being saved are not sent half', async () => {
    const w = await planWorld()
    const a = w.ask()
    const plan = (await w.shown())!
    const c = w.say(plan, 1, 'do not')
    await w.desk.comment('T1', c)
    const [sent] = await Promise.all([w.desk.sendBack('T1', plan.id), w.desk.comment('T1', { ...c, text: 'do not delete' })])
    expect(sent.ok).toBe(false)
    expect(a.answers).toEqual([])
  })

  it('when the turn ends without a new plan, that is said', async () => {
    const w = await planWorld()
    w.ask()
    const plan = (await w.shown())!
    await w.desk.comment('T1', w.say(plan, 1, 'x'))
    await w.desk.sendBack('T1', plan.id)
    w.event({ ...nextCall })
    expect(await w.shown()).toMatchObject({ state: 'sent' })
    w.event({ kind: 'turn-stop', backgroundTasks: [] })
    expect(await w.shown()).toMatchObject({ state: 'unanswered' })
  })

  it('when the plan was approved in the terminal first, the comments are not sent after all', async () => {
    const w = await planWorld()
    const a = w.ask()
    const plan = (await w.shown())!
    await w.desk.comment('T1', w.say(plan, 1, 'x'))
    await w.desk.sendBack('T1', plan.id)
    w.event(planEnd(a.callId))
    const shown = (await w.shown())!
    expect(shown.state).toBe('approved')
    expect(shown.comments[0]!.sentWith).toBeUndefined()
  })

  it('the end of the process ends the wait for an answer to either', async () => {
    for (const how of ['approve', 'sendBack'] as const) {
      const w = await planWorld()
      w.desk.onRunning(['T1'])
      w.ask()
      const plan = (await w.shown())!
      if (how === 'sendBack') await w.desk.comment('T1', w.say(plan, 1, 'x'))
      await (how === 'approve' ? w.desk.approve('T1', plan.id, 'ask') : w.desk.sendBack('T1', plan.id))
      w.desk.onRunning([])
      expect(await w.shown()).toMatchObject({ state: how === 'approve' ? 'not-taken' : 'unanswered' })
    }
  })
})

it('a comment that was not sent stays however many versions come; one that was sent goes with its plan', async () => {
  const w = await planWorld()
  w.ask()
  const first = (await w.shown())!
  await w.desk.comment('T1', w.say(first, 1, 'sent'))
  await w.desk.sendBack('T1', first.id)
  await w.desk.comment('T1', w.say(first, 2, 'not sent'))
  for (let i = 0; i < 6; i++) {
    w.ask()
    await settled(5)
  }
  await settled()
  const { comments } = JSON.parse(await readFile(join(w.root, 'tickets/T1/plan-comments.json'), 'utf8')) as { comments: Array<{ text: string }> }
  expect(comments.map((c) => c.text)).toEqual(['not sent'])
})

describe('the way out through the terminal', () => {
  /** A plan that was closed in the terminal before its comment was sent. */
  async function closed(over: Parameters<typeof planWorld>[0] = {}) {
    const w = await planWorld(over)
    w.desk.onRunning(['T1'])
    w.ask()
    const plan = (await w.shown())!
    await w.desk.comment('T1', w.say(plan, 2, 'cover empty notes'))
    w.event({ ...nextCall })
    return { w, id: plan.id }
  }

  it('types the comments as a draft, which counts as sent once the user sends a message', async () => {
    const { w, id } = await closed()
    expect(await w.desk.toTerminal('T1', id)).toEqual({ ok: true })
    expect(w.pasted).toEqual([`My comments on your plan:\nStep 2, "Write the 'test'": cover empty notes`])
    expect(await w.shown()).toMatchObject({ isTyped: true, comments: [{ sentWith: id }] })
    // Not twice.
    expect((await w.desk.toTerminal('T1', id)).ok).toBe(false)
    w.event({ kind: 'prompt', text: 'x', fromHelper: true })
    expect(await w.shown()).toMatchObject({ isTyped: true })
    w.event({ kind: 'prompt', text: 'x', fromHelper: false })
    const shown = (await w.shown())!
    expect([shown.isTyped, shown.state, shown.comments[0]!.sentWith]).toEqual([undefined, 'closed', id])
  })

  it.each(['the process ends', 'the session ends', 'the app starts again', 'a new plan comes'])('a draft that nobody sent is not lost when %s', async (how) => {
    const { w, id } = await closed()
    await w.desk.toTerminal('T1', id)
    await settled()
    if (how === 'the process ends') w.desk.onRunning([])
    else if (how === 'the session ends') w.event({ kind: 'session-end', reason: 'clear' })
    else if (how === 'a new plan comes') w.ask()
    const shown = (await (how === 'the app starts again' ? await planWorld({}, w.root) : w).shown())!
    expect([shown.isTyped, shown.comments.map((c) => [c.text, c.sentWith])]).toEqual([undefined, [['cover empty notes', undefined]]])
  })

  it('also those that were sent, when no new plan came of them', async () => {
    const w = await planWorld()
    w.desk.onRunning(['T1'])
    w.ask()
    const plan = (await w.shown())!
    await w.desk.comment('T1', w.say(plan, null, 'x'))
    await w.desk.sendBack('T1', plan.id)
    expect((await w.desk.toTerminal('T1', plan.id)).ok).toBe(false)
    w.event({ kind: 'turn-stop', backgroundTasks: [] })
    expect(await w.desk.toTerminal('T1', plan.id)).toEqual({ ok: true })
    expect(w.pasted).toEqual(['My comments on your plan:\nOn the whole plan: x'])
  })

  it('nothing is typed while the plan waits, while a question may be open, or when the terminal cannot take it', async () => {
    const w = await planWorld()
    w.ask()
    const plan = (await w.shown())!
    await w.desk.comment('T1', w.say(plan, null, 'x'))
    expect((await w.desk.toTerminal('T1', plan.id)).ok).toBe(false)
    expect(w.pasted).toEqual([])

    const asking = await closed({ hasQuestion: async () => true })
    expect(await asking.w.desk.toTerminal('T1', asking.id)).toMatchObject({ ok: false, reason: expect.stringContaining('question') as string })
    expect(asking.w.pasted).toEqual([])
    // After a quit the log still says that a question is open, and there is no terminal for it.
    const gone = await closed({ hasQuestion: async () => true, paste: () => 'not-running' })
    gone.w.desk.onRunning([])
    expect(await gone.w.desk.toTerminal('T1', gone.id)).toEqual({ ok: false, reason: 'Resume the session first. Your comments stay here.' })
    for (const outcome of ['not-running', 'trust-question', 'not-ready', 'text-in-prompt'] as const) {
      const c = await closed({ paste: () => outcome })
      expect(await c.w.desk.toTerminal('T1', c.id)).toMatchObject({ ok: false })
      expect((await c.w.shown())!.comments[0]!.sentWith).toBeUndefined()
    }
  })
})

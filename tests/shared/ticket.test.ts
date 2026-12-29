import { describe, expect, it } from 'vitest'
import { isSessionId } from '@shared/sessionId'
import { branchNameFor, hasOwnFolder, manualKey, ticketSchema, type Ticket } from '@shared/ticket'
import { asks, withThreads } from './slackTickets'

const named = (key: string, title: string, over: Partial<Ticket> = {}): Ticket => ({ id: key, source: 'jira', key, title, createdAt: 1, updatedAt: 1, done: false, ...over })

describe('branchNameFor', () => {
  it('slugifies key and title', () => {
    expect(branchNameFor(named('SHOP-123', 'Fix retry loop!'))).toBe('shop-123-fix-retry-loop')
    expect(branchNameFor(named('TD-4', 'Fix retry loop!', { source: 'manual' }))).toBe('td-4-fix-retry-loop')
  })
  it('honours a template', () => {
    expect(branchNameFor(named('A-1', 'Do X'), { template: 'feat/{key}/{title}' })).toBe('feat-a-1-do-x')
    expect(branchNameFor(named('A-1', 'Do X'), { template: 'feat/{title}' })).toBe('feat-do-x')
  })
  it('falls back to ticket when nothing is left', () => {
    expect(branchNameFor(named('!!', '???'))).toBe('ticket')
  })
  it('caps at 60 chars without a trailing dash', () => {
    const b = branchNameFor(named('K-1', 'word '.repeat(30)))
    expect(b.length).toBeLessThanOrEqual(60)
    expect(b.endsWith('-')).toBe(false)
    expect(b.startsWith('k-1-word')).toBe(true)
  })
})

describe('branchNameFor: a Slack ticket', () => {
  const slack = named('SLACK-9', 'Kim Lowe: between us, the ACME contract ends in March', { source: 'slack', createdAt: new Date(2026, 11, 23, 12).getTime() })
  const NAME = 'slack-9-2026-12-23'

  it.each([
    [undefined, NAME],
    ['{key}-{title}', NAME],
    ['{title}/{key}', '2026-12-23-slack-9'],
    ['feat/{key}-{title}', `feat-${NAME}`],
    // The key and the day are always there: without either, two tickets could have one name.
    ['{key}', NAME],
    ['feat/{key}', `feat-${NAME}`],
    ['feat/{title}', `feat-${NAME}`],
    ['{title}', NAME],
    ['wip', NAME]
  ])('has the day in place of the title, and nothing of the message: template %s', (template, branch) => {
    expect(branchNameFor(slack, template === undefined ? {} : { template })).toBe(branch)
  })

  it('has the local day on which the ticket was made, so a new message does not change it', () => {
    for (const [hour, minute] of [[0, 5], [23, 55]] as const) expect(branchNameFor({ ...slack, createdAt: new Date(2026, 2, 4, hour, minute).getTime() })).toBe('slack-9-2026-03-04')
    // Each new request moves the time that its row shows.
    const asked: Ticket = { ...slack, title: 'Kim Lowe: and another thing', sourceTime: { at: slack.createdAt + 3 * 86_400_000, kind: 'sent' } }
    expect(branchNameFor(asked)).toBe(NAME)
  })

  it('a Jira ticket with a thread attached is named after its own title', () => {
    expect(branchNameFor(withThreads(named('ABC-1', 'Upgrade the SDK'), [asks('Kim Lowe', 'between us: ABC-1 is late')]))).toBe('abc-1-upgrade-the-sdk')
  })

  it('keeps the branch it has only where it works in its own folder still', () => {
    const before = { ...slack, branch: 'slack-9-the-refunds-fail' }
    expect(branchNameFor(before, { inOwnFolder: true })).toBe('slack-9-the-refunds-fail')
    expect(branchNameFor(before)).toBe(NAME)
    expect(branchNameFor(slack, { inOwnFolder: true })).toBe(NAME)
    // Others are named after their title, whatever they had.
    expect(branchNameFor(named('ABC-1', 'Upgrade the SDK', { branch: 'mine' }), { inOwnFolder: true })).toBe('abc-1-upgrade-the-sdk')
  })

  it.each([
    ['feature/platform-team/checkout-and-payments-squad/{key}-{title}', `feature-platform-team-checkout-and-paymen-${NAME}`],
    ['feature/platform-team/checkout-and-payments-squad/{title}', `feature-platform-team-checkout-and-paymen-${NAME}`],
    [`{key}-{title}/${'later '.repeat(20)}`, `${NAME}-later-later-later-later-later-later-later`],
    [`feat/{key}/${'x'.repeat(80)}/{title}`, `feat-slack-9-${'x'.repeat(36)}-2026-12-23`],
    [`${'a'.repeat(500)}/{key}/${'b'.repeat(500)}`, undefined]
  ])('a long template loses words of its own, never the key or the day: %s', (template, branch) => {
    const got = branchNameFor(slack, { template })
    if (branch !== undefined) expect(got).toBe(branch)
    expect(got.length).toBeLessThanOrEqual(60)
    // Whole, and not run into a word beside it.
    expect(`-${got}-`).toMatch(/-slack-9-(.*-)?2026-12-23-/)
  })
})

describe('manualKey', () => {
  it('prefixes TD-', () => expect(manualKey(7)).toBe('TD-7'))
})

describe('isSessionId', () => {
  it('accepts a UUID in either case', () => {
    expect(isSessionId('11111111-1111-4111-8111-111111111111')).toBe(true)
    expect(isSessionId('ABCDEF12-1111-4111-8111-111111111111')).toBe(true)
  })
  it.each(['', '--resume', '/tmp/x.jsonl', '--settings={"a":1}', 'sess-1', '11111111-1111-4111-8111-11111111111g', '11111111-1111-4111-8111-111111111111\n', 'a'.repeat(2048)])(
    'rejects %j',
    (s) => expect(isSessionId(s)).toBe(false)
  )
})

describe('ticketSchema sessionId (I3)', () => {
  const base = { id: 't1', source: 'manual', key: 'TD-1', title: 'x', createdAt: 1, updatedAt: 1, done: false }
  it('keeps a valid id', () => {
    const id = '11111111-1111-4111-8111-111111111111'
    expect(ticketSchema.parse({ ...base, sessionId: id }).sessionId).toBe(id)
  })
  it.each(['--dangerously-skip-permissions', '/tmp/x.jsonl', '', 5])('loads the ticket without a bad id %j', (bad) => {
    const t = ticketSchema.parse({ ...base, sessionId: bad })
    expect(t.title).toBe('x')
    expect(t.sessionId).toBeUndefined()
  })
})

describe('ticketSchema setupPendingFor', () => {
  const base = { id: 't1', source: 'manual', key: 'TD-1', title: 'x', createdAt: 1, updatedAt: 1, done: false }
  it('is kept, and is optional: older files load unchanged', () => {
    expect(ticketSchema.parse({ ...base, setupPendingFor: '/r/.claude/worktrees/TD-1' }).setupPendingFor).toBe('/r/.claude/worktrees/TD-1')
    expect(ticketSchema.parse(base)).toEqual(base)
  })
  it.each([5, null, ['/r']])('loads the ticket without a bad value %j', (bad) => {
    const t = ticketSchema.parse({ ...base, setupPendingFor: bad })
    expect(t.title).toBe('x')
    expect(t.setupPendingFor).toBeUndefined()
  })
})

describe('whether a ticket can have a folder for itself', () => {
  const at = (over: Partial<Ticket>): boolean => hasOwnFolder({ worktreePath: '/r/x', ...over })
  const taken = (place?: string): boolean => at({ startMode: 'taken-over', ...(place !== undefined && { takenOver: { at: 1, folder: '/r/x', place: place as 'main' } }) })
  it('is so for one that the app made, and for a worktree of the user', () => {
    expect([at({ startMode: 'new-branch' }), at({ startMode: 'existing-branch' }), at({}), taken('worktree')]).toEqual([true, true, true, true])
  })
  it('is not so without a folder, in the main one, without a repo, and where this version cannot say', () => {
    expect([hasOwnFolder({ startMode: 'new-branch' }), at({ startMode: 'no-copy' }), taken('main'), taken('none'), taken('submodule'), taken()]).toEqual([false, false, false, false, false, false])
  })
})

describe('the name in the form that the team writes', () => {
  const form = { key: 'first' as const, folders: [], upper: true, keyJoin: '-' as const, wordJoin: '-' as const, title: true }
  const jira = { source: 'jira' as const, key: 'SHOP-241', title: 'Fix login', createdAt: 0 }

  it('takes the form, with the key in capitals', () => {
    expect(branchNameFor(jira, { form })).toBe('SHOP-241-fix-login')
    expect(branchNameFor(jira, { form, template: '{key}-{title}' })).toBe('SHOP-241-fix-login')
  })

  it('lets the user’s own template go before it, the usual one too when they chose it', () => {
    expect(branchNameFor(jira, { form, template: 'work/{key}' })).toBe('work-shop-241')
    expect(branchNameFor(jira, { form, own: true })).toBe('shop-241-fix-login')
  })

  it('is as without it for a ticket that it cannot be filled for, and for a Slack ticket', () => {
    expect(branchNameFor({ ...jira, source: 'manual', key: 'TD-3' }, { form })).toBe('td-3-fix-login')
    const slack = { source: 'slack' as const, key: 'SLACK-4', title: 'Fix login', createdAt: 0 }
    expect(branchNameFor(slack, { form })).toBe(branchNameFor(slack))
  })
})

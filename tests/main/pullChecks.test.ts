// How a pull request stands, by what gh writes: nothing is said to have passed that has not.
import { describe, expect, it } from 'vitest'
import { standsOf } from '../../src/main/diff/pullChecks'

const run = (name: string, conclusion: string, more: Record<string, unknown> = {}) => ({ __typename: 'CheckRun', name, workflowName: 'CI', status: 'COMPLETED', conclusion, startedAt: '2026-12-01T10:00:00Z', ...more })
const of = (statusCheckRollup: unknown, reviewDecision: unknown = '') => standsOf(JSON.stringify({ reviewDecision, statusCheckRollup }))

describe('the checks', () => {
  it('are counted by how they ended, those of other services too', () => {
    expect(of([run('build', 'SUCCESS'), run('docs', 'SKIPPED'), run('lint', 'FAILURE'), { __typename: 'StatusContext', context: 'preview', state: 'SUCCESS' }, { __typename: 'StatusContext', context: 'scan', state: 'PENDING' }]).checks).toEqual({ passed: 2, failed: 1, running: 1, skipped: 1 })
    expect(of([run('build', '', { status: 'IN_PROGRESS' }), run('test', 'CANCELLED'), run('x', 'SOMETHING_NEW')]).checks).toEqual({ passed: 0, failed: 1, running: 2 })
  })

  const row = (name: string, state: string, hour = 10, event = 'push'): object => ({ name, state, event, workflow: 'CI', startedAt: `2026-12-01T${hour}:00:00Z` })
  const by = (...rows: object[]): unknown => standsOf(JSON.stringify({ statusCheckRollup: [run('of the other call', 'SUCCESS')] }), JSON.stringify(rows)).checks

  it('that failed count until a later run of the very same one has passed, in whichever order they come', () => {
    const [first, second] = [row('test', 'FAILURE'), row('test', 'SUCCESS', 11)]
    for (const all of [[first, second], [second, first]]) expect(by(...all)).toEqual({ passed: 1, failed: 0, running: 0 })
    expect(by(row('test', 'SUCCESS'), row('test', 'FAILURE', 11))).toEqual({ passed: 0, failed: 1, running: 0 })
    expect(by(first, row('test', 'IN_PROGRESS', 11))).toEqual({ passed: 0, failed: 1, running: 0 })
    expect(by(first, row('test', 'SKIPPED', 11))).toEqual({ passed: 0, failed: 1, running: 0 })
    // For another event it is another one.
    expect(by(first, row('test', 'SUCCESS', 11, 'pull_request'))).toEqual({ passed: 1, failed: 1, running: 0 })
    expect(by(first, { ...row('test', 'SUCCESS', 11), workflow: 'Nightly' })).toEqual({ passed: 1, failed: 1, running: 0 })
  })

  it('of which nobody says for which event they ran are not taken for the same', () => {
    expect(of([run('test', 'FAILURE'), run('test', 'SUCCESS', { startedAt: '2026-12-01T11:00:00Z' })]).checks).toEqual({ passed: 0, failed: 1, running: 0 })
    for (const none of [undefined, '', 'no checks', '[]', '{}']) expect(standsOf(JSON.stringify({ statusCheckRollup: [run('a', 'SUCCESS')] }), none).checks).toEqual({ passed: 1, failed: 0, running: 0 })
  })

  it('that were skipped have not passed, and one that could not start has failed', () => {
    expect(of([run('a', 'SKIPPED'), run('b', 'NEUTRAL')]).checks).toEqual({ passed: 0, failed: 0, running: 0, skipped: 2 })
    expect(of([run('a', 'STARTUP_FAILURE')]).checks).toEqual({ passed: 0, failed: 1, running: 0 })
  })

  it('that are none are not said to have passed', () => {
    for (const none of [null, [], undefined, 'x', 7]) expect(of(none)).toEqual({})
  })
})

it('the review is what GitHub asks for, and nothing where it asks for none', () => {
  expect(['REVIEW_REQUIRED', 'APPROVED', 'CHANGES_REQUESTED', '', null, 'MAYBE'].map((d) => of(null, d).decision)).toEqual(['waits', 'approved', 'changes', undefined, undefined, undefined])
})

it('an answer that nobody can read says nothing', () => {
  for (const text of ['', '{', '[]', 'null', '"x"']) expect(standsOf(text)).toEqual({})
})

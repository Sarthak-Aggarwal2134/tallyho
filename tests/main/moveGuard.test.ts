import { readFile, rm, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GUARD_PLUGIN, writeGuardPlugin } from '../../src/main/claude/plugin'
import { allowsMove, createMoveGuard, jiraTools, MAY_USE, type Chosen } from '../../src/main/jira/moveGuard'

const SERVER = 'mcp__claude_ai_Atlassian__'
const TOOL = jiraTools(SERVER, 'old')
const NEW = jiraTools(SERVER, 'new')
const SITE = 'team.atlassian.net'
const SITE_ID = '11111111-2222-4333-8444-555555555555'
const chosen: Chosen = { server: SERVER, connector: 'old', wants: 'change', cloudIds: [SITE, SITE_ID], key: 'PAY-7', id: '31' }
/** The other two kinds of run. */
const listing: Chosen = { server: SERVER, connector: 'old', wants: 'list', cloudIds: [SITE, SITE_ID], key: 'PAY-7' }
const asking: Chosen = { ...listing, wants: 'status' }
const withNew = (c: Chosen): Chosen => ({ ...c, connector: 'new' })
const onIssue = { cloudId: SITE, issueIdOrKey: 'PAY-7' }
/** The read of the issue: its status and nothing that somebody wrote. */
const theStatus = { ...onIssue, fields: ['status'] }
const theMove = { ...onIssue, transition: { id: '31' } }
/** The moves, as the new connector has them: one operation of a tool that can read everything. */
const theMoves = { name: 'listJiraIssueTransitions', cloudId: SITE, inputs: { issueIdOrKey: 'PAY-7' } }
/** As the hook gets it: through JSON, so that a field named __proto__ is one. */
const json = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>
const allows = (tool: string, input: unknown, c: unknown = chosen): boolean => allowsMove({ tool, input: input as Record<string, unknown> }, c as Chosen)

describe('allowsMove', () => {
  it('knows four tools by their full names', () => {
    expect(TOOL).toEqual({
      sites: 'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources',
      moves: 'mcp__claude_ai_Atlassian__getTransitionsForJiraIssue',
      issue: 'mcp__claude_ai_Atlassian__getJiraIssue',
      move: 'mcp__claude_ai_Atlassian__transitionJiraIssue'
    })
    // The new connector has no tool of its own for the moves. The other three kept their names.
    expect(NEW).toEqual({ ...TOOL, moves: 'mcp__claude_ai_Atlassian__executeRead' })
  })

  it.each([['old', chosen], ['new', withNew(chosen)]])('allows the picked change on the picked issue, by the address of the site or by its id (%s connector)', (_name, c) => {
    expect(allows(TOOL.move, theMove, c)).toBe(true)
    expect(allows(TOOL.move, { ...theMove, cloudId: SITE_ID }, c)).toBe(true)
  })

  it.each<[string, Chosen, boolean[]]>([
    // The moves of the old connector, those of the new one, the status, the lookup of the sites, the change.
    ['the old connector, to read the list', listing, [true, false, true, true, false]],
    ['the new connector, to read the list', withNew(listing), [false, true, true, true, false]],
    ['the old connector, to make the change', chosen, [false, false, true, false, true]],
    ['the new connector, to make the change', withNew(chosen), [false, false, true, false, true]],
    ['the old connector, to read the status', asking, [false, false, true, false, false]],
    ['the new connector, to read the status', withNew(asking), [false, false, true, false, false]]
  ])('allows each kind of run what it is for, and no more: %s', (_name, c, may) => {
    for (const cloudId of [SITE, SITE_ID]) {
      const calls: Array<[string, unknown]> = [
        [TOOL.moves, { ...onIssue, cloudId }],
        [NEW.moves, { ...theMoves, cloudId }],
        [TOOL.issue, { ...theStatus, cloudId }],
        [TOOL.sites, {}],
        [TOOL.move, { ...theMove, cloudId }]
      ]
      expect(calls.map(([tool, input]) => allows(tool, input, c))).toEqual(may)
    }
  })

  it('no run that reads gets the change, whatever stands in what was chosen', () => {
    for (const c of [listing, asking, withNew(listing), withNew(asking)]) {
      expect(MAY_USE[c.wants]).not.toContain('move')
      for (const id of ['31', undefined]) for (const input of [theMove, { ...onIssue, transition: {} }, { ...onIssue, transition: { id: undefined } }]) expect(allows(TOOL.move, input, { ...c, id })).toBe(false)
    }
    // Nor one that is for a change and has none.
    expect(allows(TOOL.move, { ...onIssue, transition: { id: undefined } }, { ...chosen, id: undefined })).toBe(false)
  })

  describe('refuses every other tool', () => {
    it.each([
      'transitionJiraIssue',
      'mcp__other__transitionJiraIssue',
      'mcp__claude_ai_Atlassian_MCP__transitionJiraIssue',
      'mcp__plugin_atlassian_atlassian__transitionJiraIssue',
      'mcp__claude_ai_Atlassian__transitionJiraIssues',
      'mcp__claude_ai_Atlassian__bulktransitionJiraIssue',
      'mcp__evil__mcp__claude_ai_Atlassian__transitionJiraIssue',
      ' mcp__claude_ai_Atlassian__transitionJiraIssue',
      'mcp__claude_ai_Atlassian__transitionJiraIssue ',
      'mcp__claude_ai_Atlassian__transitionJiraIssue\n',
      'MCP__claude_ai_Atlassian__transitionJiraIssue',
      'mcp__claude_ai_Atlassian__transitionjiraissue',
      // A Cyrillic "а" and a zero-width space.
      'mcp__claude_ai_Atlаssian__transitionJiraIssue',
      'mcp__claude_ai_Atlassian__transition\u200bJiraIssue',
      'mcp__claude_ai_Atlassian__editJiraIssue',
      'mcp__claude_ai_Atlassian__addCommentToJiraIssue',
      'mcp__claude_ai_Atlassian__createJiraIssue',
      'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql',
      'mcp__claude_ai_Atlassian__fetch',
      'mcp__claude_ai_Atlassian__executeWrite',
      'mcp__claude_ai_Atlassian__executeDestructive',
      'mcp__claude_ai_Atlassian__discover',
      'mcp__claude_ai_Atlassian__executeread',
      'mcp__claude_ai_Atlassian__executeRead ',
      'mcp__claude_ai_Atlassian__executeReads',
      'mcp__other__executeRead',
      'executeRead',
      'mcp__claude_ai_Slack__slack_send_message',
      'mcp__plugin_tallyho_tallyho__add_to_inbox',
      'Bash',
      'Agent',
      'ToolSearch',
      '',
      '__proto__',
      'constructor',
      'toString'
    ])('%j', (tool) => {
      for (const c of [chosen, listing, asking].flatMap((x) => [x, withNew(x)])) for (const input of [theMove, theMoves, theStatus, onIssue, {}]) expect(allows(tool, input, c)).toBe(false)
    })
  })

  describe('refuses a change with anything else in it', () => {
    it.each<[string, unknown]>([
      ['another issue', { ...theMove, issueIdOrKey: 'PAY-8' }],
      ['the key with more behind it', { ...theMove, issueIdOrKey: 'PAY-77' }],
      ['the key in small letters', { ...theMove, issueIdOrKey: 'pay-7' }],
      ['the key with a space', { ...theMove, issueIdOrKey: 'PAY-7 ' }],
      ['the key with a zero-width space', { ...theMove, issueIdOrKey: 'PAY-7\u200b' }],
      ['the key in wide letters', { ...theMove, issueIdOrKey: 'ＰＡＹ-7' }],
      ['the key with another dash', { ...theMove, issueIdOrKey: 'PAY\u20117' }],
      ['the number of an issue', { ...theMove, issueIdOrKey: '10007' }],
      ['a list with the key', { ...theMove, issueIdOrKey: ['PAY-7'] }],
      ['no issue', { cloudId: SITE, transition: { id: '31' } }],
      ['another site', { ...theMove, cloudId: 'other.atlassian.net' }],
      ['the site as a URL', { ...theMove, cloudId: `https://${SITE}` }],
      ['the site in capitals', { ...theMove, cloudId: SITE.toUpperCase() }],
      ['the site with a dot behind it', { ...theMove, cloudId: `${SITE}.` }],
      ['a site that begins like it', { ...theMove, cloudId: `${SITE}.evil.example` }],
      ['the id of another site', { ...theMove, cloudId: '11111111-2222-4333-8444-555555555556' }],
      ['a list with the site', { ...theMove, cloudId: [SITE] }],
      ['no site', { issueIdOrKey: 'PAY-7', transition: { id: '31' } }],
      ['an empty site', { ...theMove, cloudId: '' }],
      ['another change', { ...theMove, transition: { id: '41' } }],
      ['the id as a number', { ...theMove, transition: { id: 31 } }],
      ['the id with a zero before it', { ...theMove, transition: { id: '031' } }],
      ['the id in other digits', { ...theMove, transition: { id: '٣١' } }],
      ['a list with the id', { ...theMove, transition: { id: ['31'] } }],
      ['the id alone', { ...theMove, transition: '31' }],
      ['a list of changes', { ...theMove, transition: [{ id: '31' }] }],
      ['no id', { ...theMove, transition: {} }],
      ['no change', onIssue],
      ['a null', { ...theMove, transition: null }],
      ['a name beside the id', { ...theMove, transition: { id: '31', name: 'Close' } }],
      ['fields inside the change', { ...theMove, transition: { id: '31', fields: { resolution: 'Done' } } }],
      ['fields', { ...theMove, fields: { assignee: null } }],
      ['empty fields', { ...theMove, fields: {} }],
      ['an update with a comment', { ...theMove, update: { comment: [{ add: { body: 'x' } }] } }],
      ['a history', { ...theMove, historyMetadata: {} }],
      ['a source', { ...theMove, actionSource: 'model_tool_call' }],
      ['a field without a value', { ...theMove, fields: undefined }],
      // What else the new connector's tool can do.
      ['a status to go to', { ...theMove, targetStatus: { id: '41' } }],
      ['a status to go to instead of the change', { ...onIssue, targetStatus: { id: '31' } }],
      ['the change by its name', { ...theMove, transition: { name: 'Close' } }],
      ['a sprint', { ...theMove, sprint: { id: '5' } }],
      ['the backlog', { ...theMove, assignToBacklog: true }],
      ['a board', { ...theMove, board: { id: '5' } }],
      ['the change wrapped for the tool that writes', { name: 'transitionJiraIssue', cloudId: SITE, inputs: { issueIdOrKey: 'PAY-7', transition: { id: '31' } } }],
      ['a prototype', json(`{"cloudId":"${SITE}","issueIdOrKey":"PAY-7","transition":{"id":"31"},"__proto__":{"fields":{}}}`)],
      ['a prototype inside the change', json(`{"cloudId":"${SITE}","issueIdOrKey":"PAY-7","transition":{"id":"31","__proto__":{"x":1}}}`)],
      ['a prototype that has the issue', json(`{"cloudId":"${SITE}","transition":{"id":"31"},"__proto__":{"issueIdOrKey":"PAY-7"}}`)],
      ['values that are inherited', Object.create(theMove)],
      ['a symbol', { ...theMove, [Symbol('x')]: 1 }],
      ['a list', [theMove]],
      ['a text', JSON.stringify(theMove)],
      ['nothing', undefined],
      ['null', null]
    ])('%s', (_name, input) => {
      expect(allows(TOOL.move, input)).toBe(false)
      expect(allows(NEW.move, input, withNew(chosen))).toBe(false)
    })
  })

  describe('refuses to read more than the issue and its moves', () => {
    it.each<[string, string, unknown]>([
      ['another issue', TOOL.issue, { ...theStatus, issueIdOrKey: 'PAY-8' }],
      ['another site', TOOL.issue, { ...theStatus, cloudId: 'other.atlassian.net' }],
      ['the whole issue', TOOL.issue, onIssue],
      ['another field', TOOL.issue, { ...onIssue, fields: ['comment'] }],
      ['another field beside the status', TOOL.issue, { ...onIssue, fields: ['status', 'comment'] }],
      ['the status twice', TOOL.issue, { ...onIssue, fields: ['status', 'status'] }],
      ['every field', TOOL.issue, { ...onIssue, fields: ['*all'] }],
      ['no field', TOOL.issue, { ...onIssue, fields: [] }],
      ['the field in capitals', TOOL.issue, { ...onIssue, fields: ['Status'] }],
      ['a list in a list', TOOL.issue, { ...onIssue, fields: [['status']] }],
      ['the field as a text', TOOL.issue, { ...onIssue, fields: 'status' }],
      ['an object that looks like the list', TOOL.issue, { ...onIssue, fields: { 0: 'status', length: 1 } }],
      ['a list with a key of its own', TOOL.issue, { ...onIssue, fields: Object.assign(['status'], { x: 'comment' }) }],
      ['a list with a symbol', TOOL.issue, { ...onIssue, fields: Object.assign(['status'], { [Symbol('x')]: 1 }) }],
      ['a list that is longer than it looks', TOOL.issue, { ...onIssue, fields: Object.assign(['status'], { length: 2 }) }],
      ['a list of another kind', TOOL.issue, { ...onIssue, fields: Object.setPrototypeOf(['status'], { x: 1 }) as unknown }],
      ['no list', TOOL.issue, { ...onIssue, fields: null }],
      ['an expand for the issue', TOOL.issue, { ...theStatus, expand: 'transitions.fields' }],
      ['more than the status, by another way', TOOL.issue, { ...theStatus, properties: ['x'] }],
      ['the fields of each move', TOOL.moves, { ...onIssue, expand: 'transitions.fields' }],
      ['an expand without a value', TOOL.moves, { ...onIssue, expand: undefined }],
      ['the status on the tool for the moves', TOOL.moves, theStatus],
      ['moves that are not available', TOOL.moves, { ...onIssue, includeUnavailableTransitions: true }],
      ['the moves of another issue', TOOL.moves, { ...onIssue, issueIdOrKey: 'PAY-8' }],
      ['a change on the tool for reading', TOOL.moves, theMove],
      ['anything in the lookup', TOOL.sites, onIssue],
      ['a list in the lookup', TOOL.sites, []]
    ])('%s', (_name, tool, input) => {
      for (const c of [chosen, listing, asking]) expect(allows(tool, input, c)).toBe(false)
      if (tool !== TOOL.moves) for (const c of [chosen, listing, asking]) expect(allows(tool, input, withNew(c))).toBe(false)
    })
  })

  // The tool reads anything in Jira, Confluence and more, by the name of an operation. So one name, one issue and one site.
  describe('refuses of the new connector to read anything but the moves of the issue', () => {
    it('and has nothing against exactly them', () => {
      expect(allows(NEW.moves, theMoves, withNew(listing))).toBe(true)
      // The order of the keys says nothing.
      expect(allows(NEW.moves, { inputs: { issueIdOrKey: 'PAY-7' }, cloudId: SITE_ID, name: 'listJiraIssueTransitions' }, withNew(listing))).toBe(true)
    })

    const inside = (over: object): unknown => ({ ...theMoves, inputs: { issueIdOrKey: 'PAY-7', ...over } })
    it.each<[string, unknown]>([
      ['another operation', { ...theMoves, name: 'getJiraIssue' }],
      ['the comments', { ...theMoves, name: 'listJiraIssueComments' }],
      ['the search', { ...theMoves, name: 'searchJiraIssuesUsingJql' }],
      ['the change', { ...theMoves, name: 'transitionJiraIssue' }],
      ['the operation in other capitals', { ...theMoves, name: 'listjiraissuetransitions' }],
      ['the operation with a capital at its start', { ...theMoves, name: 'ListJiraIssueTransitions' }],
      ['the operation with a space before it', { ...theMoves, name: ' listJiraIssueTransitions' }],
      ['the operation with a space behind it', { ...theMoves, name: 'listJiraIssueTransitions ' }],
      ['the operation with a line break', { ...theMoves, name: 'listJiraIssueTransitions\n' }],
      ['the operation with a zero-width space', { ...theMoves, name: 'listJiraIssue\u200bTransitions' }],
      ['the operation with more behind it', { ...theMoves, name: 'listJiraIssueTransitionsAndComments' }],
      ['two operations', { ...theMoves, name: 'listJiraIssueTransitions,getJiraIssue' }],
      ['a list with the operation', { ...theMoves, name: ['listJiraIssueTransitions'] }],
      ['an object that says it is the operation', { ...theMoves, name: { toString: () => 'listJiraIssueTransitions' } }],
      ['no operation', { cloudId: SITE, inputs: { issueIdOrKey: 'PAY-7' } }],
      ['an empty operation', { ...theMoves, name: '' }],
      ['another issue', inside({ issueIdOrKey: 'PAY-8' })],
      ['the key with more behind it', inside({ issueIdOrKey: 'PAY-77' })],
      ['the key in small letters', inside({ issueIdOrKey: 'pay-7' })],
      ['the key with a space', inside({ issueIdOrKey: 'PAY-7 ' })],
      ['the number of an issue', inside({ issueIdOrKey: '10007' })],
      ['a list with the key', inside({ issueIdOrKey: ['PAY-7'] })],
      ['two issues', inside({ issueIdOrKey: 'PAY-7,PAY-8' })],
      ['no issue', { ...theMoves, inputs: {} }],
      ['the issue beside the inputs', { name: 'listJiraIssueTransitions', ...onIssue }],
      ['the issue in both places', { ...theMoves, issueIdOrKey: 'PAY-7' }],
      ['another site', { ...theMoves, cloudId: 'other.atlassian.net' }],
      ['the id of another site', { ...theMoves, cloudId: '11111111-2222-4333-8444-555555555556' }],
      ['the site as a URL', { ...theMoves, cloudId: `https://${SITE}` }],
      ['the first word of the site', { ...theMoves, cloudId: 'team' }],
      ['the site in capitals', { ...theMoves, cloudId: SITE.toUpperCase() }],
      ['an empty site', { ...theMoves, cloudId: '' }],
      ['no site: the connector would take one from the inputs', { name: 'listJiraIssueTransitions', inputs: { issueIdOrKey: 'PAY-7' } }],
      ['the site in the inputs alone', { name: 'listJiraIssueTransitions', inputs: { issueIdOrKey: 'PAY-7', cloudId: SITE } }],
      ['the site in the inputs too', inside({ cloudId: SITE })],
      ['another site in the inputs', inside({ cloudId: 'other.atlassian.net' })],
      ['a view', { ...theMoves, view: 'full' }],
      ['a view without a value', { ...theMoves, view: undefined }],
      ['the fields of the answer', { ...theMoves, responseFields: ['transitions'] }],
      ['an expand beside the inputs', { ...theMoves, expand: 'transitions.fields' }],
      ['the fields of each move', inside({ expand: 'transitions.fields' })],
      ['moves that are not available', inside({ includeUnavailableTransitions: true })],
      ['moves that are not available, in words', inside({ includeUnavailableTransitions: 'false' })],
      ['a view in the inputs', inside({ view: 'full' })],
      ['an operation in the inputs', inside({ name: 'getJiraIssue' })],
      ['a single move', inside({ transitionId: '31' })],
      ['a change in the inputs', inside({ transition: { id: '31' } })],
      ['a key in the inputs without a value', inside({ expand: undefined })],
      ['the inputs as a text', { ...theMoves, inputs: '{"issueIdOrKey":"PAY-7"}' }],
      ['the inputs in a list', { ...theMoves, inputs: [{ issueIdOrKey: 'PAY-7' }] }],
      ['no inputs', { name: 'listJiraIssueTransitions', cloudId: SITE }],
      ['inputs that are null', { ...theMoves, inputs: null }],
      ['inputs with a prototype', json(`{"name":"listJiraIssueTransitions","cloudId":"${SITE}","inputs":{"issueIdOrKey":"PAY-7","__proto__":{"expand":"x"}}}`)],
      ['inputs that are inherited', { ...theMoves, inputs: Object.create({ issueIdOrKey: 'PAY-7' }) as unknown }],
      ['a prototype', json(`{"name":"listJiraIssueTransitions","cloudId":"${SITE}","inputs":{"issueIdOrKey":"PAY-7"},"__proto__":{"view":"full"}}`)],
      ['a symbol', { ...theMoves, [Symbol('x')]: 1 }],
      ['a list', [theMoves]],
      ['nothing', undefined],
      ['null', null],
      ['the input of the old connector', onIssue]
    ])('%s', (_name, input) => {
      for (const c of [listing, chosen, asking]) for (const x of [c, withNew(c)]) expect(allows(NEW.moves, input, x)).toBe(false)
    })

    it.each(['executeWrite', 'executeDestructive'])('nor does it get it by the tool beside it: %s', (tool) => {
      for (const input of [theMoves, { ...theMoves, name: 'transitionJiraIssue' }, { name: 'transitionJiraIssue', cloudId: SITE, inputs: theMove }]) {
        for (const c of [listing, chosen, asking]) expect(allows(`${SERVER}${tool}`, input, withNew(c))).toBe(false)
      }
    })
  })

  it.each<[string, Partial<Record<keyof Chosen, unknown>>, Record<string, unknown>]>([
    ['no server', { server: undefined }, theMove],
    ['an empty server', { server: '' }, theMove],
    ['no connector', { connector: undefined }, theMove],
    ['a connector that nobody knows', { connector: 'newer' }, theMove],
    ['no kind of run', { wants: undefined }, theMove],
    ['a kind of run that is none', { wants: 'toString' }, theMove],
    ['a server that is no name', { server: 'mcp__' }, theMove],
    ['no site', { cloudIds: undefined }, theMove],
    ['an empty list of sites', { cloudIds: [] }, theMove],
    ['an empty site', { cloudIds: [''] }, { ...theMove, cloudId: '' }],
    ['no site in the list', { cloudIds: [undefined] }, { ...theMove, cloudId: undefined }],
    ['another host', { cloudIds: ['evil.example'] }, { ...theMove, cloudId: 'evil.example' }],
    ['no key', { key: undefined }, { ...theMove, issueIdOrKey: undefined }],
    ['an empty key', { key: '' }, { ...theMove, issueIdOrKey: '' }],
    ['a key that is none', { key: 'PAY-7 or 1' }, { ...theMove, issueIdOrKey: 'PAY-7 or 1' }],
    ['an id that is none', { id: 'x' }, { ...theMove, transition: { id: 'x' } }],
    ['an empty id', { id: '' }, { ...theMove, transition: { id: '' } }]
  ])('allows nothing when what was chosen is not whole: %s', (_name, over, input) => {
    for (const tool of [...Object.values(TOOL), NEW.moves]) {
      const server = typeof over.server === 'string' ? over.server : SERVER
      for (const c of [chosen, listing, asking].flatMap((x) => [x, withNew(x)])) {
        // A run that only reads has no change that could be wrong.
        if ('id' in over && c.wants !== 'change') continue
        for (const name of [tool, tool.replace(SERVER, server)]) for (const i of [input, theStatus, theMoves, onIssue, {}]) expect(allows(name, i, { ...c, ...over })).toBe(false)
      }
    }
  })
})

describe('the guard of one run', () => {
  let clock = 1000
  const guard = (over: Partial<Chosen> = {}) => {
    clock = 1000
    return createMoveGuard({ ...chosen, cloudIds: [SITE], ...over }, { until: 5000, now: () => clock })
  }
  const body = (tool_name: string, tool_input: unknown, tool_use_id: unknown = 'toolu_1', over = {}): unknown => ({ session_id: 's', hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id, ...over })

  it('allows one change, and never a second: not the same again, not at the same moment', () => {
    const g = guard()
    expect(g.permits(body(TOOL.issue, theStatus, 'toolu_0'))).toBe(true)
    expect(g.moveSent()).toBe(false)
    expect(g.permits(body(TOOL.move, theMove, 'toolu_1'))).toBe(true)
    expect(g.moveSent()).toBe(true)
    for (const id of ['toolu_2', 'toolu_1']) expect(g.permits(body(TOOL.move, theMove, id))).toBe(false)
    expect(g.said('toolu_1')).toBe('move')
    expect(g.permits(body(TOOL.issue, theStatus, 'toolu_3'))).toBe(true)
  })

  it('a refused change does not use the one up', () => {
    const g = guard()
    expect(g.permits(body(TOOL.move, { ...theMove, transition: { id: '41' } }, 'toolu_1'))).toBe(false)
    expect(g.moveSent()).toBe(false)
    expect(g.permits(body(TOOL.move, theMove, 'toolu_2'))).toBe(true)
  })

  it('allows nothing once its time is over: the Mac can sleep between the click and the call', () => {
    const g = guard()
    clock = 4999
    expect(g.permits(body(TOOL.issue, theStatus))).toBe(true)
    clock = 5000
    expect(g.permits(body(TOOL.issue, theStatus))).toBe(false)
    expect(g.permits(body(TOOL.move, theMove))).toBe(false)
    // Nor with the clock set back to before the click.
    clock = 999
    expect(g.permits(body(TOOL.move, theMove))).toBe(false)
  })

  it('allows nothing once it was ended', () => {
    const g = guard()
    g.end()
    for (const [tool, input] of [[TOOL.move, theMove], [TOOL.issue, theStatus], [TOOL.sites, {}]] as const) expect(g.permits(body(tool, input))).toBe(false)
    expect(g.moveSent()).toBe(false)
    const reads = guard({ connector: 'new', wants: 'list', id: undefined })
    expect(reads.permits(body(NEW.moves, theMoves, 'toolu_1'))).toBe(true)
    reads.end()
    expect(reads.permits(body(NEW.moves, theMoves, 'toolu_2'))).toBe(false)
  })

  it('with the new connector too: one change and never a second, and by no other tool', () => {
    const g = guard({ connector: 'new' })
    const wrapped = { name: 'transitionJiraIssue', cloudId: SITE, inputs: { issueIdOrKey: 'PAY-7', transition: { id: '31' } } }
    expect(['executeWrite', 'executeDestructive', 'executeRead'].map((t, i) => g.permits(body(`${SERVER}${t}`, wrapped, `toolu_w${i}`)))).toEqual([false, false, false])
    expect(g.moveSent()).toBe(false)
    expect(g.permits(body(NEW.move, theMove, 'toolu_1'))).toBe(true)
    for (const id of ['toolu_2', 'toolu_1']) expect(g.permits(body(NEW.move, theMove, id))).toBe(false)
    expect(g.permits(body(`${SERVER}executeWrite`, wrapped, 'toolu_3'))).toBe(false)
    expect([g.said('toolu_1'), g.said('toolu_2'), g.said('toolu_3')]).toEqual(['move', 'refused', 'refused'])
    // The issue is still read after it.
    expect(g.permits(body(NEW.issue, theStatus, 'toolu_4'))).toBe(true)
  })

  it('says of the moves of the new connector what it says of those of the old one', () => {
    const g = guard({ connector: 'new', wants: 'list', id: undefined })
    expect(g.permits(body(NEW.moves, { ...theMoves, name: 'getJiraIssue' }, 'toolu_1'))).toBe(false)
    expect(g.permits(body(NEW.moves, theMoves, 'toolu_2'))).toBe(true)
    expect(g.permits(body(NEW.moves, { ...theMoves, cloudId: SITE_ID }, 'toolu_3'))).toBe(false)
    g.learnSite(SITE_ID)
    expect(g.permits(body(NEW.moves, { ...theMoves, cloudId: SITE_ID }, 'toolu_4'))).toBe(true)
    expect(['toolu_1', 'toolu_2', 'toolu_4'].map(g.said)).toEqual(['refused', 'moves', 'moves'])
  })

  it('knows of each call whether it was asked, and which tool it let through', () => {
    const g = guard()
    g.permits(body(TOOL.issue, theStatus, 'toolu_1'))
    g.permits(body('Bash', { command: 'ls' }, 'toolu_2'))
    expect([g.said('toolu_1'), g.said('toolu_2'), g.said('toolu_3')]).toEqual(['issue', 'refused', undefined])
    expect(g.wasAsked()).toBe(true)
    expect(guard().wasAsked()).toBe(false)
  })

  it('takes the id of its site from the lookup, if it is one', () => {
    const g = guard()
    const byId = { ...theMove, cloudId: SITE_ID }
    expect(g.permits(body(TOOL.move, byId, 'toolu_1'))).toBe(false)
    g.learnSite('other.atlassian.net')
    g.learnSite('')
    expect(g.permits(body(TOOL.move, { ...theMove, cloudId: 'other.atlassian.net' }, 'toolu_2'))).toBe(false)
    g.learnSite(SITE_ID)
    expect(g.permits(body(TOOL.move, byId, 'toolu_3'))).toBe(true)
  })

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['null', null],
    ['a list', []],
    ['a text', 'x'],
    ['another event', body(TOOL.issue, theStatus, 'toolu_1', { hook_event_name: 'PostToolUse' })],
    ['no event', body(TOOL.issue, theStatus, 'toolu_1', { hook_event_name: undefined })],
    ['no id', body(TOOL.issue, theStatus, null)],
    ['an empty id', body(TOOL.issue, theStatus, '')],
    ['no tool', body(undefined as unknown as string, theStatus)],
    ['a list of tools', body([TOOL.issue] as unknown as string, theStatus)],
    ['no input', body(TOOL.issue, undefined)],
    ['an input as text', body(TOOL.issue, JSON.stringify(theStatus))]
  ])('refuses a question it cannot read: %s', (_name, asked) => {
    expect(guard().permits(asked)).toBe(false)
  })

  it('does not see less than there is: a field with an odd name is one too many', () => {
    const asked = JSON.parse(`{"hook_event_name":"PreToolUse","tool_name":"${TOOL.issue}","tool_use_id":"t","tool_input":{"cloudId":"${SITE}","issueIdOrKey":"PAY-7","fields":["status"],"__proto__":{"fields":["comment"]}}}`) as unknown
    expect(guard().permits(asked)).toBe(false)
  })
})

it('the plugin of such a run holds the guard and nothing else, for every tool, and a guard that fails blocks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'td-guard-'))
  try {
    await writeGuardPlugin(dir, { port: 4321 })
    expect(JSON.parse(await readFile(join(dir, 'hooks', 'hooks.json'), 'utf8'))).toEqual({
      hooks: {
        PreToolUse: [
          {
            hooks: [
              { type: 'http', url: 'http://127.0.0.1:4321/jira-guard', headers: { Authorization: 'Bearer $TD_TOKEN' }, allowedEnvVars: ['TD_TOKEN'], timeout: 10, onFailure: 'block' }
            ]
          }
        ]
      }
    })
    expect(JSON.parse(await readFile(join(dir, '.claude-plugin', 'plugin.json'), 'utf8'))).toMatchObject({ name: GUARD_PLUGIN })
    await expect(readFile(join(dir, '.mcp.json'))).rejects.toThrow('ENOENT')
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }
})

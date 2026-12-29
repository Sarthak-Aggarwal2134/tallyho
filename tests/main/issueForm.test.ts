// What Jira wants for a new issue, from answers in the form that the user's connector gave on 26 December 2026; all names invented.
import { describe, expect, it } from 'vitest'
import { fieldProblem, issueProblem, type JiraField, type JiraForm } from '@shared/newTicket'
import { readIssueAnswer } from '../../src/main/jira/issueAnswer'
import { accountIn, fieldsIn, formOf, typesIn } from '../../src/main/jira/issueForm'

const json = (o: unknown): string[] => [JSON.stringify(o)]
const page = (over: object) => ({ data: { total: 12, startAt: 0, maxResults: 50, ...over } })
const components = { fieldId: 'components', name: 'Components', required: true, schema: { type: 'array', items: 'component' }, allowedValues: [{ id: '100', name: 'Checkout' }, { id: '101', name: 'Basket' }] }
const version = { fieldId: 'customfield_10001', name: 'Found-In Version', required: true, schema: { type: 'option' }, allowedValues: [{ id: '200', value: '1.4.0' }] }
const TASK = { id: '3', name: 'Task' }

describe('the types of a project', () => {
  it('are those that an issue of its own can have', () => {
    const issueTypes = [
      { id: '3', name: 'Task', description: 'x', subtask: false },
      { id: '5', name: 'Sub-task', subtask: true },
      { id: '10000', name: 'Epic', subtask: false },
      { id: '10001', name: 'Vorhaben', hierarchyLevel: 1 },
      { id: 1, name: ' Bug\u202e ' },
      { name: 'No id' },
      null
    ]
    expect(typesIn(json(page({ issueTypes })))).toEqual({ list: [TASK, { id: '1', name: 'Bug' }] })
    // As Jira's own API has it, and beside a notice.
    expect(typesIn(['A notice.', ...json({ issueTypes, total: 7 })])?.list).toHaveLength(2)
  })

  it('there is another page only when this one was full', () => {
    expect(typesIn(json(page({ issueTypes: [], total: 51 })))?.next).toBe(50)
    expect(typesIn(json(page({ issueTypes: [], total: 50 })))?.next).toBeUndefined()
    expect(typesIn(['saved to a file', '{"data":{}}'])).toBeUndefined()
  })
})

describe('the fields of a type', () => {
  const form = (...fields: unknown[]): JiraForm => formOf(TASK, fieldsIn(json(page({ fields })))!.list, 1)

  it('are those that Jira wants, without what the app fills in or leaves to Jira', () => {
    const found = form({ fieldId: 'issuetype', required: true }, { fieldId: 'project', required: true }, { fieldId: 'summary', required: true }, { fieldId: 'reporter', name: 'Reporter', required: true, schema: { type: 'user' } }, components, version, { fieldId: 'duedate', name: 'Due', required: false, schema: { type: 'date' } })
    expect(found).toEqual({
      type: TASK,
      readAt: 1,
      unknown: [],
      fields: [
        { id: 'components', name: 'Components', kind: 'many', options: [{ id: '100', name: 'Checkout' }, { id: '101', name: 'Basket' }] },
        { id: 'customfield_10001', name: 'Found-In Version', kind: 'one', options: [{ id: '200', name: '1.4.0' }] }
      ]
    })
  })

  it.each<[string, object, Partial<JiraField> | undefined]>([
    ['priority', { schema: { type: 'priority' }, allowedValues: [{ id: '2', name: 'High' }] }, { kind: 'priority' }],
    ['number', { schema: { type: 'number' } }, { kind: 'number' }],
    ['date', { schema: { type: 'date' } }, { kind: 'date' }],
    ['one line', { schema: { type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textfield' } }, { kind: 'text' }],
    ['several lines', { schema: { type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textarea' } }, { kind: 'text', isLong: true }],
    ['one that Jira fills in', { hasDefaultValue: true, schema: { type: 'number' } }, { kind: 'number', hasDefault: true }],
    ['a user', { schema: { type: 'user' } }, undefined],
    ['a date with a time', { schema: { type: 'datetime' } }, undefined],
    ['one in another', { schema: { type: 'option-with-child' }, allowedValues: [{ id: '1', value: 'a' }] }, undefined],
    ['labels', { schema: { type: 'array', items: 'string' } }, undefined],
    ['a list without anything in it', { schema: { type: 'option' }, allowedValues: [] }, undefined],
    ['without a kind', {}, undefined]
  ])('%s', (_name, over, field) => {
    const found = form({ fieldId: 'customfield_1', name: 'X', required: true, ...over })
    if (field) expect([found.fields, found.unknown]).toEqual([[expect.objectContaining({ id: 'customfield_1', name: 'X', ...field })], []])
    else expect([found.fields, found.unknown]).toEqual([[], ['X']])
  })

  it('one that cannot be read is named, but for one that Jira fills in by itself', () => {
    expect(form({ required: true, name: 'Odd' }, 7).unknown).toEqual(['Odd', 'a field without a name'])
    expect(form({ fieldId: 'a', name: 'A', required: true, hasDefaultValue: true, schema: { type: 'user' } })).toMatchObject({ fields: [], unknown: [] })
  })

  it('what cannot be chosen any more is not offered, and a list with odd entries says that it is not whole', () => {
    const [field] = form({ ...components, allowedValues: [{ id: '1', name: 'Old', archived: true }, { id: '2', value: 'Off', disabled: true }, { id: '3' }, { id: '4', name: 'Good' }] }).fields
    expect(field).toMatchObject({ options: [{ id: '4', name: 'Good' }], isPart: true })
  })

  it('a description that Jira wants is asked for where it stands anyway', () => {
    expect(form({ fieldId: 'description', name: 'Description', required: true, schema: { type: 'string' } })).toMatchObject({ fields: [], unknown: [], needsDescription: true })
  })
})

it('the account is the one that the answer names, and no other', () => {
  expect(accountIn(json({ account_id: '712020:11111111-2222-4333-8444-555555555555', name: 'Robin' }))).toBe('712020:11111111-2222-4333-8444-555555555555')
  expect(accountIn(json({ data: { accountId: '5b10ac8d82e05b22cc7d4ef5' } }))).toBe('5b10ac8d82e05b22cc7d4ef5')
  expect(accountIn(json([{ accountId: '5b10ac8d82e05b22cc7d4ef5' }, { accountId: '5b10ac8d82e05b22cc7d4ef6' }]))).toBeUndefined()
  expect(accountIn(['Robin, account 5b10ac8d82e05b22cc7d4ef5'])).toBeUndefined()
})

describe('what is wrong with what was filled in', () => {
  const f = (over: Partial<JiraField>): JiraField => ({ id: 'x', name: 'X', kind: 'text', ...over })
  const options = [{ id: '1', name: 'a' }]
  it.each<[JiraField, string | string[] | undefined, boolean]>([
    [f({}), 'a', true],
    [f({}), ' ', false],
    [f({ hasDefault: true }), '', true],
    [f({ kind: 'many', options }), ['1'], true],
    [f({ kind: 'many', options }), ['1', '1'], false],
    [f({ kind: 'many', options }), ['2'], false],
    [f({ kind: 'many', options }), [], false],
    [f({ kind: 'one', options }), '1', true],
    [f({ kind: 'one', options }), 'a', false],
    [f({ kind: 'priority', options }), ['1'], false],
    [f({ kind: 'number' }), '1.5', true],
    [f({ kind: 'number' }), '1,5', false],
    [f({ kind: 'number' }), 'Infinity', false],
    [f({ kind: 'date' }), '2026-12-31', true],
    [f({ kind: 'date' }), '2026-02-31', false],
    [f({ kind: 'date' }), '31.12.2026', false],
    [f({ kind: 'date' }), '2026-13-01', false]
  ])('%j with %j', (field, value, isGood) => expect(fieldProblem(field, value) === undefined).toBe(isGood))

  it('says the first thing that is missing, and what the app cannot do', () => {
    const form: JiraForm = { type: TASK, fields: [f({ name: 'Components', kind: 'many', options })], unknown: [], readAt: 1 }
    const r = { title: 'A', description: '', values: { x: ['1'] } }
    expect(issueProblem(r, form, 'claude')).toBeUndefined()
    expect(issueProblem({ ...r, title: ' \u200b' }, form, 'claude')).toBe('Write a title first.')
    expect(issueProblem({ ...r, title: 'x'.repeat(256) }, form, 'claude')).toContain('255')
    expect(issueProblem({ ...r, description: 'x'.repeat(4001) }, form, 'claude')).toContain('4,000')
    expect(issueProblem({ ...r, description: 'x'.repeat(4001) }, form, 'api')).toBeUndefined()
    expect(issueProblem({ ...r, values: {} }, form, 'claude')).toBe('Components: Jira wants this.')
    expect(issueProblem(r, { ...form, needsDescription: true }, 'claude')).toBe('Description: Jira wants this.')
    expect(issueProblem(r, { ...form, unknown: ['Sprint team'] }, 'claude')).toBe('Jira also wants Sprint team, which the app cannot fill in.')
  })
})

describe('the answer to the call that creates', () => {
  const project = { site: 'example.atlassian.net', key: 'SHOP' }
  const read = (content: unknown, isError = false, known: string[] = ['SHOP-1']) => readIssueAnswer({ isError, content: typeof content === 'string' ? content : JSON.stringify(content) }, { project, known: new Set(known) })

  it('counts with one new key of the project that was asked for, wherever Jira has it', () => {
    expect(read({ data: { id: '10', key: 'SHOP-12', self: 'https://example.atlassian.net/rest/api/3/issue/10' } })).toEqual({ is: 'made', key: 'SHOP-12' })
    expect(read({ issue: { key: 'SHOP-12', fields: { project: { key: 'SHOP' } } }, warnings: ['x'] })).toEqual({ is: 'made', key: 'SHOP-12' })
  })

  it.each<[string, unknown, boolean]>([
    ['another project', { key: 'PAY-12' }, false],
    ['a ticket that was there before', { key: 'SHOP-1' }, false],
    ['two keys', [{ key: 'SHOP-12' }, { key: 'SHOP-13' }], false],
    ['words that name one', 'Created SHOP-12', false],
    ['a key in the text of the user', { description: 'as in SHOP-3' }, false],
    ['nothing', '', false],
    ['an error that nobody knows', 'Request timed out', true],
    ['an error beside the key', { key: 'SHOP-12', error: 'x' }, true],
    ['only the sprint failed', 'The issue was created but could not be added to the sprint. Do not create it again. repairHint: use editJiraIssue', true],
    ['a hint beside a new key in its words', { error: 'Sprint 7 is closed.', repairHint: 'SHOP-12 has no sprint: use editJiraIssue.' }, true],
    ["Jira's own error with a new key in its words", { errorMessages: [], errors: { sprint: 'SHOP-12 cannot be put into it.' } }, true],
    ['the same in another form', { repairHint: 'Do not create it again', error: 'sprint' }, true]
  ])('may have made it: %s', (_name, content, isError) => expect(read(content, isError)).toEqual({ is: 'unsure' }))

  it.each<[string, unknown, string]>([
    ["Jira's own error", { errorMessages: [], errors: { components: 'Components is required.' } }, 'Components is required.'],
    ['one with a hint how to repair it', { error: 'Field "priority" is wrong.', repairHint: 'Use one of: High, Low.' }, 'Field "priority" is wrong. Use one of: High, Low.'],
    ['an input that the tool does not take', 'MCP error -32602: Input validation error: summary', 'MCP error -32602: Input validation error: summary']
  ])('was refused: %s', (_name, content, said) => expect(read(content, true)).toEqual({ is: 'refused', said, ...(_name === 'one with a hint how to repair it' && { isHintAlone: true }) }))

  it('a key that was known, or that the user wrote himself, is no new one', () => {
    expect(read({ errorMessages: [], errors: { parent: 'SHOP-1 is closed.' } }, true)).toMatchObject({ is: 'refused' })
  })
})

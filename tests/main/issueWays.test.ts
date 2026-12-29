// A new issue with the user's token: what is asked of Jira's API, and what counts as made, refused or in doubt.
import { describe, expect, it } from 'vitest'
import { connectorInput, tokenWay, type IssueContent } from '../../src/main/jira/issueWays'

const c = { site: 'https://example.atlassian.net', email: 'robin@example.com', token: 'x' }
const project = { site: 'example.atlassian.net', key: 'SHOP' }
const content: IssueContent = {
  project,
  type: { id: '1', name: 'Bug' },
  title: 'Refund twice',
  text: 'One\ntwo\n\nthree',
  assignee: '5b10ac8d82e05b22cc7d4ef5',
  fields: [
    { field: { id: 'components', name: 'C', kind: 'many', options: [] }, value: ['100', '101'] },
    { field: { id: 'customfield_1', name: 'V', kind: 'one', options: [] }, value: '200' },
    { field: { id: 'priority', name: 'P', kind: 'priority', options: [{ id: '2', name: 'High' }] }, value: '2' },
    { field: { id: 'customfield_2', name: 'N', kind: 'number' }, value: '1.5' },
    { field: { id: 'customfield_3', name: 'L', kind: 'text', isLong: true }, value: 'x' },
    { field: { id: 'customfield_4', name: 'D', kind: 'date' }, value: '2026-12-31' }
  ]
}
const paragraph = (...text: string[]): object => ({ type: 'paragraph', content: text.flatMap((t, i) => [...(i > 0 ? [{ type: 'hardBreak' }] : []), { type: 'text', text: t }]) })
const reply = (status: number, body?: unknown): Response => new Response(body === undefined ? null : JSON.stringify(body), { status })

interface Asked { method: string; path: string; body?: unknown }
/** Answers by the path; whatever is not named gets no answer. */
function jira(answers: Record<string, () => Response>): { asked: Asked[]; way: ReturnType<typeof tokenWay> } {
  const asked: Asked[] = []
  const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url)
    asked.push({ method: init.method!, path: u.pathname + (u.search === '' ? '' : `?${u.searchParams.get('startAt') ?? u.searchParams.get('jql') ?? ''}`), ...(init.body !== undefined && { body: JSON.parse(init.body as string) as unknown }) })
    const answer = answers[u.pathname]
    if (!answer) throw new TypeError('fetch failed')
    return answer()
  }
  return { asked, way: tokenWay(c, fetchImpl as typeof fetch) }
}
const ISSUE = '/rest/api/3/issue'
const create = (answer?: () => Response, more: Record<string, () => Response> = {}) => {
  const { asked, way } = jira({ ...(answer && { [ISSUE]: answer }), ...more })
  return way.create(content, new Set(['SHOP-1'])).then((end) => ({ end, posts: asked.filter((a) => a.method === 'POST') }))
}

describe('the one request', () => {
  it('has the fields of the screen in the form of the API, and the text in paragraphs, letter for letter', async () => {
    const { end, posts } = await create(() => reply(201, { id: '10', key: 'SHOP-12' }), { [`${ISSUE}/SHOP-12`]: () => reply(200, { key: 'SHOP-12', fields: { status: { name: 'To Do' } } }) })
    expect(end).toEqual({ is: 'made', key: 'SHOP-12', status: 'To Do' })
    expect(posts).toEqual([
      {
        method: 'POST',
        path: ISSUE,
        body: {
          fields: {
            project: { key: 'SHOP' },
            issuetype: { id: '1' },
            summary: 'Refund twice',
            description: { type: 'doc', version: 1, content: [paragraph('One', 'two'), paragraph('three')] },
            assignee: { id: '5b10ac8d82e05b22cc7d4ef5' },
            components: [{ id: '100' }, { id: '101' }],
            customfield_1: { id: '200' },
            priority: { id: '2' },
            customfield_2: 1.5,
            customfield_3: { type: 'doc', version: 1, content: [paragraph('x')] },
            customfield_4: '2026-12-31'
          }
        }
      }
    ])
  })

  it.each<[string, (() => Response) | undefined, object]>([
    ['no answer', undefined, { is: 'unsure' }],
    ['an error of the server', () => reply(502, { errorMessages: ['x'] }), { is: 'unsure' }],
    ['a time that ran out', () => reply(408), { is: 'unsure' }],
    ['a yes without a key', () => reply(201, {}), { is: 'unsure' }],
    ['a yes without anything', () => reply(201), { is: 'unsure' }],
    ['a yes with the key of another project', () => reply(201, { key: 'PAY-1' }), { is: 'unsure' }],
    ['a field that is wrong', () => reply(400, { errorMessages: [], errors: { components: 'Components is required.' } }), { is: 'refused', said: 'Components is required.' }],
    ['no right to', () => reply(403), { is: 'refused' }],
    ['a token that is not taken', () => reply(401), { is: 'refused' }],
    ['too many requests', () => reply(429), { is: 'refused' }]
  ])('%s: it is never made a second time', async (_name, answer, end) => {
    const r = await create(answer)
    expect(r.end).toMatchObject(end)
    expect(r.posts).toHaveLength(1)
  })

  it('made, though its status could not be read', async () => {
    expect((await create(() => reply(201, { key: 'SHOP-12' }))).end).toEqual({ is: 'made', key: 'SHOP-12' })
  })
})

describe('what it reads', () => {
  it('goes on to the next page only when there is one', async () => {
    const base = '/rest/api/3/issue/createmeta/SHOP/issuetypes'
    let n = 0
    const { asked, way } = jira({
      [base]: () => reply(200, n++ === 0 ? { issueTypes: [{ id: '1', name: 'Bug' }], total: 51, startAt: 0, maxResults: 50 } : { issueTypes: [{ id: '2', name: 'Task' }], total: 51, startAt: 50, maxResults: 50 }),
      [`${base}/1`]: () => reply(200, { fields: [], total: 3, startAt: 0, maxResults: 50 })
    })
    expect(await way.types(project)).toEqual([{ id: '1', name: 'Bug' }, { id: '2', name: 'Task' }])
    expect(await way.fields(project, '1')).toEqual([])
    expect(asked.map((a) => a.path)).toEqual([`${base}?0`, `${base}?50`, `${base}/1?0`])
  })

  it('looks for the issue without a word of the user in the query', async () => {
    const { asked, way } = jira({ '/rest/api/3/search/jql': () => reply(200, { issues: [{ key: 'SHOP-12', fields: { summary: 'Refund twice', created: '2026-12-26T10:00:05.000+0000' } }], isLast: true }) })
    expect(await way.madeSince(project, 5)).toMatchObject([{ key: 'SHOP-12', title: 'Refund twice', url: 'https://example.atlassian.net/browse/SHOP-12' }])
    expect(asked[0]!.path).toBe('/rest/api/3/search/jql?project = "SHOP" AND creator = currentUser() AND created >= "-5m" ORDER BY created ASC')
  })
})

it('for the connector a priority goes by its name and the rest by its id, and nothing that is empty is sent', () => {
  expect(connectorInput(content)).toEqual({
    cloudId: 'example.atlassian.net',
    projectKey: 'SHOP',
    summary: 'Refund twice',
    issueType: 'Bug',
    description: 'One\ntwo\n\nthree',
    assignee: { id: '5b10ac8d82e05b22cc7d4ef5' },
    priority: 'High',
    fields: [
      { id: 'components', value: [{ id: '100' }, { id: '101' }] },
      { id: 'customfield_1', value: { id: '200' } },
      { id: 'customfield_2', value: 1.5 },
      { id: 'customfield_3', value: 'x' },
      { id: 'customfield_4', value: '2026-12-31' }
    ]
  })
  expect(connectorInput({ ...content, text: '', fields: [] })).not.toHaveProperty(['description'])
  expect(connectorInput({ ...content, text: '', fields: [] })).not.toHaveProperty(['fields'])
})

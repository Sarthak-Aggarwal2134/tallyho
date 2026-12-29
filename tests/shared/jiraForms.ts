// The form in which Atlassian's connector answers a check, as it was looked at on 29 December 2026 (docs/architecture/watcher.md). The
// words, the keys and the site are invented.
export interface Issue {
  key: string
  title: string
  status?: string
  category?: string
  priority?: string
  parent?: { key: string; title: string }
}
export const SITE_ID = '1a2b3c4d-0000-4000-8000-00000000abcd'
export const jiraRow = ({ key, title, status = 'In Review', category = 'In Progress', priority = 'P2', parent }: Issue): object => ({
  id: `100${key.replace(/\D/g, '')}`,
  key,
  fields: {
    summary: title,
    status: { name: status, statusCategory: { name: category } },
    priority: { name: priority },
    created: '2026-12-09T20:15-0800',
    updated: '2026-12-28T02:28-0800',
    ...(parent && { parent: { key: parent.key, fields: { summary: parent.title } } })
  }
})
/** One page. `next`: the token of the page behind it. */
export const jiraPage = (rows: readonly object[], next?: string): string =>
  JSON.stringify({ data: { ...(next !== undefined && { nextPageToken: next }), isLast: next === undefined, appliedContentFormat: 'markdown', issues: rows } })
/** What the lookup names, `n` sites: the first is that of SITE_ID. */
export const siteId = (i: number): string => (i === 0 ? SITE_ID : `1a2b3c4d-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`)
export const siteRow = (i: number, scopes: string[] = ['read:jira-work']): object => ({ id: siteId(i), url: `https://example${i === 0 ? '' : i}.atlassian.net`, name: `example${i === 0 ? '' : i}`, scopes })
/** The same as the connector says it since December 2026 (seen on the 29th): by products, and in a list of its own. */
export const siteNow = (i: number, products: readonly string[] = ['jira', 'confluence']): object => ({ cloudId: siteId(i), url: `https://example${i === 0 ? '' : i}.atlassian.net`, products: products.map((id) => ({ id, access: 'read-write' })) })
export const sitesNow = (...rows: readonly object[]): string => JSON.stringify({ data: { resources: rows } })
export const sites = sitesNow(siteNow(0))

import { describe, expect, it } from 'vitest'
import { epicUrl } from '@shared/epicTasks'
import type { Ticket } from '@shared/ticket'

const SITE = 'https://shop.atlassian.net'
const jira = (key: string, parent?: string, url = `${SITE}/browse/${key}`, over: Partial<Ticket> = {}): Ticket => ({ id: `${key} ${url}`, source: 'jira', key, title: key, url, ...(parent !== undefined && { parent: { key: parent } }), createdAt: 1, updatedAt: 1, done: false, ...over })

describe('where an epic is in Jira', () => {
  it('beside the tickets that name it, or where its own ticket is', () => {
    expect(epicUrl('SHOP-100', [jira('SHOP-1', 'SHOP-100')])).toBe(`${SITE}/browse/SHOP-100`)
    expect(epicUrl('SHOP-100', [jira('SHOP-100')])).toBe(`${SITE}/browse/SHOP-100`)
    // Its own ticket knows it best.
    expect(epicUrl('SHOP-100', [jira('SHOP-1', 'SHOP-100', 'https://other.atlassian.net/browse/SHOP-1'), jira('SHOP-100')])).toBe(`${SITE}/browse/SHOP-100`)
  })

  it('nobody knows when no ticket says it, or two name two sites, as the same key is another issue there', () => {
    expect(epicUrl('SHOP-100', [jira('SHOP-1', 'SHOP-7')])).toBeUndefined()
    expect(epicUrl('SHOP-100', [jira('SHOP-1', 'SHOP-100'), jira('SHOP-2', 'SHOP-100', 'https://other.atlassian.net/browse/SHOP-2')])).toBeUndefined()
  })

  it.each([
    ['an address that is not that of the ticket', jira('SHOP-1', 'SHOP-100', `${SITE}/browse/SHOP-9`)],
    ['none at all', jira('SHOP-1', 'SHOP-100', '')],
    ['not a safe one', jira('SHOP-1', 'SHOP-100', 'http://shop.atlassian.net/browse/SHOP-1')],
    ['a name before the host', jira('SHOP-1', 'SHOP-100', 'https://x@shop.atlassian.net/browse/SHOP-1')],
    ['a ticket from Slack', jira('SHOP-1', 'SHOP-100', undefined, { source: 'slack' })]
  ])('%s says nothing', (_name, t) => {
    expect(epicUrl('SHOP-100', [t])).toBeUndefined()
  })

  it('what is no key of an issue has no address', () => {
    for (const key of ['own-1', 'shop-100', 'SHOP-100/../x', '']) expect(epicUrl(key, [jira('SHOP-1', key)]), key).toBeUndefined()
  })
})

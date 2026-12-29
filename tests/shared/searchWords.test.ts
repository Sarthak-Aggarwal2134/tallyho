import { describe, expect, it } from 'vitest'
import { parseSearch, sourceSearch } from '@shared/searchWords'

describe('parseSearch', () => {
  it.each<[string, string[]]>([
    ['refund fails', ['refund', 'fails']],
    ['  refund\t fails ', ['refund', 'fails']],
    // A key, a channel, a question: only a space divides.
    ['PAY-412 #payments fail?', ['PAY-412', '#payments', 'fail?']],
    ['"checkout page" broke', ['checkout page', 'broke']],
    ['say "  the   export "', ['say', 'the export']],
    // While it is typed the second mark is not there yet.
    ['late "checkout pa', ['late', 'checkout pa']],
    ['foo"bar baz"', ['foo', 'bar baz']],
    ['\u201Ccheckout page\u201D', ['checkout page']],
    ['"" "  "', []],
    ['the the The', ['the', 'The']],
    // What shows nothing says nothing.
    ['re\u200Bfund\u202E fails', ['refund', 'fails']]
  ])('%j is the words %j', (typed, words) => {
    expect(parseSearch(typed)).toEqual({ words })
  })

  it.each<[string, ReturnType<typeof parseSearch>]>([
    ['slack: refund', { source: 'slack', words: ['refund'] }],
    ['slack:refund', { source: 'slack', words: ['refund'] }],
    ['Teams: refund', { source: 'teams', words: ['refund'] }],
    [' Jira:"checkout page"', { source: 'jira', words: ['checkout page'] }],
    ['manual:', { source: 'manual', words: [] }],
    ['jira: slack: late', { source: 'jira', words: ['slack:', 'late'] }],
    // Only at the beginning, and only these.
    ['late slack: refund', { words: ['late', 'slack:', 'refund'] }],
    ['myslack:refund', { words: ['myslack:refund'] }],
    ['"slack:" late', { words: ['slack:', 'late'] }],
    ['slack refund', { words: ['slack', 'refund'] }]
  ])('%j', (typed, parsed) => {
    expect(parseSearch(typed)).toEqual(parsed)
  })
})

describe('sourceSearch', () => {
  it('puts another filter in the place of the one that is typed, and leaves the words as they stand', () => {
    expect(sourceSearch('slack: the "checkout  page', 'jira')).toBe('jira: the "checkout  page')
    expect(sourceSearch('late', 'slack')).toBe('slack: late')
    expect(sourceSearch('jira:late ', undefined)).toBe('late ')
    expect(sourceSearch('late', undefined)).toBe('late')
  })
})

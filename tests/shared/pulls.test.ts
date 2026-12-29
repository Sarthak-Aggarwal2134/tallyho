import { describe, expect, it } from 'vitest'
import { isPullLink, parsePull, parsePullNumber, pullsIn, shortName } from '@shared/pulls'
import type { Ticket } from '@shared/ticket'

describe('the address of a pull request', () => {
  it('is written anew from its parts, also from one of its tabs', () => {
    const url = 'https://github.com/demo-shop/web.shop/pull/12'
    for (const raw of [url, `${url}/files`, `${url}/files#diff-1`, `${url}?w=1`, `  ${url}/  `, 'github.com/demo-shop/web.shop/pull/12', 'https://GitHub.com/demo-shop/web.shop/pull/12']) expect(parsePull(raw)?.url, raw).toBe(url)
    expect(parsePull('https://demo.ghe.com/a/b/pull/3')).toMatchObject({ host: 'demo.ghe.com', owner: 'a', repo: 'b', number: 3 })
  })

  it('can be on a server of its own, which stands in its name then: whether it counts, main asks gh', () => {
    const own = parsePull('GitHub.Example.com/web/shop/pull/12/files')!
    expect(own).toEqual({ host: 'github.example.com', owner: 'web', repo: 'shop', number: 12, url: 'https://github.example.com/web/shop/pull/12' })
    expect(shortName(own)).toBe('web/shop #12 on github.example.com')
    expect(shortName(parsePull('https://github.com/web/shop/pull/12')!)).toBe('web/shop #12')
    // Another host is another one, however it is written.
    expect(parsePull('https://github.com.evil.example/a/b/pull/1')?.host).toBe('github.com.evil.example')
    for (const raw of ['https://localhost/a/b/pull/1', 'https://-x.example/a/b/pull/1', 'https://[::1]/a/b/pull/1', 'https://github.example.com./a/b/pull/1', 'https://git_hub.example.com/a/b/pull/1']) expect(parsePull(raw), raw).toBeUndefined()
  })

  it('is nothing else, whatever it looks like', () => {
    for (const raw of [
      '', '-R evil/repo', '--web', '--repo=evil/x', '-', '12; rm -rf /', '$(id)', 'main', 'http://github.com/a/b/pull/1', 'https://github.com/a/b/issues/1', 'https://github.com/a/b/pull/', 'https://github.com/a/b/pull/0', 'https://github.com/a/b/pull/1x', 'https://github.com/a/b/pull/-1',
      'https://github.com/-a/b/pull/1', 'https://github.com/a/../pull/1', 'https://github.com/a/-b/pull/1', 'https://github.com/a%2Fb/c/pull/1', 'https://user:pass@github.com/a/b/pull/1', 'https://github.com:8443/a/b/pull/1', 'javascript:alert(1)//github.com/a/b/pull/1'
    ]) expect(parsePull(raw), raw).toBeUndefined()
  })

  it('can be a number alone, for the repo of the ticket', () => {
    expect(['12', '#12', ' 7 '].map(parsePullNumber)).toEqual([12, 12, 7])
    for (const raw of ['', '0', '-1', '--web', '1.5', '1e3', '12 34', '9999999999']) expect(parsePullNumber(raw), raw).toBeUndefined()
  })

  it('opens in the browser only as the app writes it', () => {
    expect(isPullLink('https://github.com/a/b/pull/1')).toBe(true)
    for (const url of ['https://github.com/a/b/pull/1?data=secret', 'https://github.com/a/b/pull/1/files', 'https://github.com/a/b']) expect(isPullLink(url), url).toBe(false)
  })
})

it('a ticket names those in its own words and in its conversation, each once', () => {
  const ticket = {
    id: 's', source: 'slack', key: 'SLACK-1', title: 'Can you look at https://github.com/demo/shop/pull/4?', description: 'and <https://github.com/demo/shop/pull/5|that one>, not https://github.com/demo/shop/issues/6', createdAt: 0, updatedAt: 0, done: false,
    slack: { channel: '#web', author: 'Demo', permalink: 'https://demo.slack.com/archives/C1/p1', threadTs: '1.0', messages: [{ ts: '1.0', author: 'Demo', text: 'https://github.com/demo/shop/pull/4/files (small) and https://github.com/demo/api/pull/9.' }] }
  } as unknown as Ticket
  expect(pullsIn(ticket).map((p) => p.url)).toEqual(['https://github.com/demo/shop/pull/4', 'https://github.com/demo/shop/pull/5', 'https://github.com/demo/api/pull/9'])
})

import { describe, expect, it, vi } from 'vitest'
import type { Ticket } from '@shared/ticket'
import { createOpenLink, createOpenPort, isOpenableLink, isOwnPage } from '../../src/main/openLink'
import { CHAT, GROUP, idOf, KINDS, linkTo } from '../shared/teams'

describe("a ticket's port in the browser", () => {
  const t = (over: Partial<Ticket>): Ticket => ({ id: 'a', source: 'manual', key: 'TD-1', title: 'x', createdAt: 1, updatedAt: 1, done: false, ...over })
  it('is opened by the number that is saved with the ticket, whatever the window says', async () => {
    const open = vi.fn(async () => undefined)
    const openPort = createOpenPort(open, async (id) => (id === 'a' ? t({ port: 41020 }) : undefined))
    await openPort('a')
    expect(open.mock.calls).toEqual([['http://localhost:41020/']])
    await expect(openPort('b')).rejects.toThrow('has no port')
    await expect(openPort('http://localhost:41020')).rejects.toThrow('has no port')
    await expect(createOpenPort(open, async () => t({}))('a')).rejects.toThrow('has no port')
    // A file that somebody has edited: the schema lets none of these through, and here none goes on either.
    for (const port of ['41020@evil.example', 80.5, -1] as unknown as number[]) await expect(createOpenPort(open, async () => t({ port }))('a')).rejects.toThrow('has no port')
    expect(open).toHaveBeenCalledTimes(1)
  })
  it('is no link that the window can open by itself', async () => {
    expect(isOpenableLink('http://localhost:41020/')).toBe(false)
    await expect(createOpenLink(async () => undefined)('http://localhost:41020/')).rejects.toThrow()
  })
})

describe('system.openLink (M10): only Jira and Slack web links, and messages in Teams', () => {
  it.each(['https://team.atlassian.net/browse/SHOP-1', 'https://acme.slack.com/archives/C01/p1700000000000100', 'https://a.b.atlassian.net/x?y=1#z'])(
    'opens %s',
    (url) => {
      expect(isOpenableLink(url)).toBe(true)
    }
  )

  it.each([
    'http://team.atlassian.net/browse/SHOP-1',
    'https://atlassian.net/browse/SHOP-1',
    'https://slack.com.evil.com/x',
    'https://team.atlassian.net.evil.com/',
    'https://evil.com/?next=https://x.slack.com',
    'https://x.slack.com@evil.com/',
    'https://user:pass@team.atlassian.net/',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'not a url',
    ''
  ])('refuses %s', (url) => {
    expect(isOpenableLink(url)).toBe(false)
  })

  describe('and of Teams the link of a message, in the one form that the app makes', () => {
    const TEAM = 'groupId=33333333-3333-4333-8333-333333333333&tenantId=44444444-4444-4444-8444-444444444444&'
    const ofTeam = linkTo('channel', 2).replace('?', `?${TEAM}`)
    const [chat, channel] = [linkTo('chat', 2), linkTo('channel', 2)]

    it.each([...KINDS.map((kind) => [`a ${kind}`, linkTo(kind, 2)] as const), ['a channel with its team', ofTeam] as const])('opens %s', async (_what, url) => {
      expect(isOpenableLink(url)).toBe(true)
      const openExternal = vi.fn(async () => undefined)
      await createOpenLink(openExternal)(url)
      expect(openExternal).toHaveBeenCalledWith(url)
    })

    it.each([
      ['another host that begins so', chat.replace('teams.microsoft.com', 'teams.microsoft.com.evil.com')],
      ['one that ends so', chat.replace('teams.microsoft.com', 'evil-teams.microsoft.com')],
      ['a host below it', chat.replace('teams.microsoft.com', 'x.teams.microsoft.com')],
      ['another one of Microsoft', chat.replace('teams.microsoft.com', 'login.microsoftonline.com')],
      ['one for private accounts', chat.replace('teams.microsoft.com', 'teams.live.com')],
      ['another port', chat.replace('teams.microsoft.com', 'teams.microsoft.com:8443')],
      ['no https', chat.replace('https:', 'http:')],
      ['a name before the host', chat.replace('https://', 'https://user:pass@')],
      ['only the host', 'https://teams.microsoft.com/'],
      ['a meeting to join', `https://teams.microsoft.com/l/meetup-join/${encodeURIComponent(GROUP)}/0?context=%7B%7D`],
      ['a call', 'https://teams.microsoft.com/l/call/0/0?users=eve@example.com'],
      ['a chat with a text that is ready to be sent', 'https://teams.microsoft.com/l/chat/0/0?users=eve@example.com&message=the%20budget'],
      ['an app to install', 'https://teams.microsoft.com/l/app/33333333-3333-4333-8333-333333333333'],
      ['one more field', `${channel}&message=the%20budget`],
      ['another word for its context', chat.replace('chat%22%7D', 'chat%22%2C%22x%22%3A1%7D')],
      ['no context', chat.split('?')[0]!],
      ['a fragment', `${chat}#x`],
      ['a team that is no id', ofTeam.replace('33333333-3333-4333-8333-333333333333', 'the%20budget')],
      ['a message that is no time', chat.replace(idOf(2), '1')],
      ['a place that is none', chat.replace(encodeURIComponent(CHAT), 'someone')],
      ['a path that goes up', chat.replace('/l/message/', '/l/message/../../x/')]
    ])('and not %s', (_what, url) => {
      expect(isOpenableLink(url), url).toBe(false)
    })
  })

  it('opens the parsed href, never the raw string', async () => {
    const raw = 'https://x.atlassian.net\\@evil.com/'
    const openExternal = vi.fn<(url: string) => Promise<void>>(async () => undefined)
    const open = createOpenLink(openExternal)
    await open(raw).catch(() => undefined)
    for (const call of openExternal.mock.calls) expect(call[0]).toBe(new URL(raw).href)
    expect(openExternal).not.toHaveBeenCalledWith(raw)
    // Normalisation is what gets opened for an allowed link too.
    const ok = vi.fn(async () => undefined)
    await createOpenLink(ok)('HTTPS://Team.Atlassian.NET')
    expect(ok).toHaveBeenCalledWith('https://team.atlassian.net/')
  })

  it('hands an allowed link to the system browser, and refuses the rest with a plain sentence', async () => {
    const openExternal = vi.fn(async () => undefined)
    const open = createOpenLink(openExternal)
    await open('https://team.atlassian.net/browse/SHOP-1')
    expect(openExternal).toHaveBeenCalledWith('https://team.atlassian.net/browse/SHOP-1')
    await expect(open('https://evil.com')).rejects.toThrow('Only links to Jira (atlassian.net), to Slack (slack.com), to a message in Microsoft Teams and to a pull request on GitHub open from here')
    expect(openExternal).toHaveBeenCalledTimes(1)
  })
})

describe('what the window itself may load', () => {
  const FILE = 'file:///Applications/Ticket%20Dashboard.app/Contents/Resources/app/index.html'
  const DEV = 'http://localhost:5173'

  it('its own page, and in a development run what the dev server has', () => {
    expect(isOwnPage(FILE, FILE, undefined)).toBe(true)
    for (const url of [DEV, `${DEV}/`, `${DEV}/index.html?t=1`]) expect(isOwnPage(url, DEV, DEV)).toBe(true)
  })

  it('also when Node and the browser write the path of its file in two ways', () => {
    expect(isOwnPage('file:///Users/robin/~apps/a%20b/index.html', 'file:///Users/robin/%7Eapps/a%20b/index.html', undefined)).toBe(true)
    for (const url of ['file:///Users/robin/~apps/a%20b/other.html', 'file:///Users/robin/~apps/a%20b/index.html?x', 'file:///%', 'https://robin/~apps/a%20b/index.html'])
      expect(isOwnPage(url, 'file:///Users/robin/%7Eapps/a%20b/index.html', undefined), url).toBe(false)
  })

  it.each([
    ['an address that only begins like the dev server', 'http://localhost:5173.evil.example/'],
    ['the dev server as a user name', 'http://localhost:5173@evil.example/'],
    ['a longer port', 'http://localhost:51730/'],
    ['another scheme', 'https://localhost:5173/'],
    ['a file', 'file:///etc/hosts'],
    ['a page', 'https://evil.example/'],
    ['no address at all', 'localhost']
  ])('but not %s', (_name, url) => {
    expect(isOwnPage(url, DEV, DEV)).toBe(false)
    expect(isOwnPage(url, FILE, undefined)).toBe(false)
  })

  it('nor another file, also when the dev server had no origin of its own', () => {
    expect(isOwnPage('file:///etc/hosts', FILE, undefined)).toBe(false)
    expect(isOwnPage('file:///etc/hosts', FILE, 'file:///x')).toBe(false)
  })
})

it('opens the bare address of a pull request on GitHub, and nothing else there', async () => {
  const openExternal = vi.fn().mockResolvedValue(undefined)
  const open = createOpenLink(openExternal)
  await open('https://github.com/demo/shop/pull/12')
  for (const url of ['https://github.com/demo/shop/pull/12?data=1', 'https://github.com/demo/shop', 'https://github.com.evil.example/demo/shop/pull/12']) await expect(open(url), url).rejects.toThrow('Only links')
  expect(openExternal.mock.calls).toEqual([['https://github.com/demo/shop/pull/12']])
})

it('opens one on another server only when gh is signed in there', async () => {
  const openExternal = vi.fn().mockResolvedValue(undefined)
  const isGitHub = vi.fn(async (host: string) => host === 'github.example.com')
  const open = createOpenLink(openExternal, async () => [], isGitHub)
  await open('https://github.example.com/demo/shop/pull/12')
  for (const url of ['https://github.example.com/demo/shop/pull/12?data=1', 'https://github.example.com/demo/shop', 'https://evil.example/demo/shop/pull/12']) await expect(open(url), url).rejects.toThrow('Only links')
  expect(openExternal.mock.calls).toEqual([['https://github.example.com/demo/shop/pull/12']])
  // Only what is a pull request by its form is asked for.
  expect(isGitHub.mock.calls.flat()).toEqual(['github.example.com', 'evil.example'])
})

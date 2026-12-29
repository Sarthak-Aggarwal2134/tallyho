// Pull requests: which address is one, where a ticket names one, and what the window shows of it. An address is taken apart here and put
// together anew: nothing else of what somebody typed, or of a message, ever reaches `gh`.
import type { DiffFile } from './diff'
import { slackThreads } from './slackConversation'
import type { Ticket } from './ticket'

export interface PullAddress {
  host: string
  owner: string
  repo: string
  number: number
  /** Written anew from the four. */
  url: string
}

const OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/
const REPO = /^[A-Za-z0-9._][A-Za-z0-9._-]{0,99}$/
const NUMBER = /^[1-9]\d{0,8}$/
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/
export const GITHUB = 'github.com'

/**
 * The pull request that an address leads to by its form, also from one of its tabs. Undefined for everything else. A company can have a
 * GitHub of its own under any name, so this says nothing about the host: main asks `gh` whether it is signed in there (ghHosts.ts) before
 * anything else is asked, and before such an address is opened.
 */
export function parsePull(raw: string): PullAddress | undefined {
  const text = raw.trim()
  const link = /^(?:https:)?\/\//i.test(text) ? text : /^[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(text) ? `https://${text}` : ''
  if (link === '' || !URL.canParse(link)) return undefined
  const u = new URL(link)
  const host = u.hostname.toLowerCase()
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.port !== '' || !HOST.test(host)) return undefined
  const [, owner = '', repo = '', kind, number = ''] = u.pathname.split('/')
  if (kind !== 'pull' || !OWNER.test(owner) || !REPO.test(repo) || repo === '.' || repo === '..' || !NUMBER.test(number)) return undefined
  return { host, owner, repo, number: Number(number), url: `https://${host}/${owner}/${repo}/pull/${number}` }
}
/** "12" or "#12": one of the ticket's own repo. */
export const parsePullNumber = (raw: string): number | undefined => {
  const n = raw.trim().replace(/^#/, '')
  return NUMBER.test(n) ? Number(n) : undefined
}
/** Exactly such an address, as the app writes it. */
export const isPullLink = (url: string): boolean => parsePull(url)?.url === url
/** With its server, when that is not github.com: nobody may take the one for the other. */
export const shortName = ({ host, owner, repo, number }: PullAddress): string => `${owner}/${repo} #${number}${host === GITHUB ? '' : ` on ${host}`}`

const LINK = /https:\/\/[^\s<>"'`|)\]]+/g
/** Those that the ticket names, in its own words or in its conversation, each once and in that order. */
export function pullsIn(t: Ticket): PullAddress[] {
  const messages = slackThreads(t).flatMap((x) => x.ticket.slack?.messages ?? []).map((m) => m.text)
  const found = [t.title, t.url ?? '', t.description ?? '', ...messages].flatMap((text) => text.match(LINK) ?? []).flatMap((l) => parsePull(l.replace(/[.,;:!?]+$/, '')) ?? [])
  return found.filter((p, i) => found.findIndex((x) => x.url === p.url) === i)
}

export interface Pull {
  /** Its address: by it the lines, comments and ticks are asked for. */
  on: string
  /** "acme/shop #12", or "acme/shop #12 on github.example.com". */
  name: string
  title: string
  /** What its author wrote about it. */
  body: string
  state: 'open' | 'draft' | 'closed' | 'merged'
  author: string
  /** The branch it goes into, and the one it is on. */
  base: string
  head: string
  /** The commit that was read. A review is for this one. */
  commit: string
  files: DiffFile[]
}
/** `none`: this ticket's branch has none. `waits`: nobody has pressed anything, and gh is not known to be signed in there. `reason` is shown as it is. */
export type PullResult = { ok: true; pull: Pull } | { ok: false; why: 'no-gh' | 'signed-out' | 'none' | 'waits' | 'other'; reason: string }

/** For Settings → About, where everything that the app connects to is listed. */
export const WHY_GITHUB =
  'Only when you look at a pull request in the Changes tab, and through your own gh: it reads the pull request, and sends a review when you press "Send" under it. A ticket that names a pull request and has no changes of its own reads that one when you open the tab, if your gh is signed in there. The same goes for a GitHub server of your company that your gh is signed in to.'

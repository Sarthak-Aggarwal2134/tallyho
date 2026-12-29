// Which messages of Slack an app wrote (docs/architecture/watcher.md). Slack says it above each hit of a search, and the app reads it
// there itself: no report can say it, and none can take it away. A message of a person must never count as one of an app, for nobody
// would hear of it: so whoever writes without that mark, now or in an earlier check, is a person, also where he used an app. When that
// is known only later, his mark is taken back everywhere (withAppMarks in slackTicket.ts, leftAside.ts).
import { parseSlackLink } from '@shared/slackLink'
import type { SlackMessage } from '@shared/ticket'
import { authorsIn, type FoundAuthor } from '../search/slackHits'
import type { InboxItemInput } from '../server/mcpTools'

export interface SlackApps {
  /** The texts that a search of Slack was answered with. */
  heard(texts: readonly string[]): void
  /** The id of the app that wrote that message; undefined when none did. `isMine`: a report says that the user did. */
  appOf(channelId: string, ts: string, isMine?: boolean): string | undefined
  /** Whether somebody with this id has written without the mark, and so is a person, whatever has the mark. */
  isPerson(id: string): boolean
  isUser(id: string): boolean
  /** All that the searches have found, each message once. `isApp`: as `appOf` says it by now. */
  found(): Array<FoundAuthor & { isApp: boolean }>
  /** What the next checks have to know of it. */
  toKeep(): KeptAuthors
}

/**
 * What outlasts a check. `people`: ids of those who have written without the mark. `marked`: the messages with it, as `D0…/170….000100/U0…`:
 * a thread is read whole days later, and that answer says nothing of apps.
 */
export interface KeptAuthors {
  people: string[]
  marked: string[]
}

/** `user`: who the user is, as far as a check has found it out. */
export function createSlackApps(o: { user(): string | undefined } & KeptAuthors): SlackApps {
  const found = new Map<string, FoundAuthor>()
  const seen = new Set<string>()
  const known = new Set(o.people)
  const keyOf = (channelId: string, ts: string): string => `${channelId}/${ts}`
  const before = new Map(o.marked.map((m) => [m.slice(0, m.lastIndexOf('/')), { isMarked: true, id: m.slice(m.lastIndexOf('/') + 1) }]))
  const isPerson = (id: string): boolean => seen.has(id) || known.has(id)
  const isApp = (m: { isMarked: boolean; id: string } | undefined): boolean => m !== undefined && m.isMarked && m.id !== o.user() && !isPerson(m.id)
  return {
    heard(texts) {
      for (const m of authorsIn(texts)) {
        if (!m.isMarked) seen.add(m.id)
        found.set(keyOf(m.channelId, m.ts), m)
      }
    },
    appOf(channelId, ts, isMine = false) {
      const m = found.get(keyOf(channelId, ts)) ?? before.get(keyOf(channelId, ts))
      // While nobody knows who the user is, his own message that he sent through an app looks like one of an app.
      return isApp(m) && !(isMine && o.user() === undefined) ? m?.id : undefined
    },
    isPerson,
    isUser: (id) => id === o.user(),
    found: () => [...found.values()].map((m) => ({ ...m, isApp: isApp(m) })),
    toKeep: () => ({
      people: [...seen].filter((id) => id !== o.user()),
      marked: [...found.values()].filter((m) => m.isMarked && m.id !== o.user()).map((m) => `${keyOf(m.channelId, m.ts)}/${m.id}`)
    })
  }
}

/** The report with a mark on each message that an app wrote. Such a one is nobody's answer, whatever the report says. The same object when there is none. */
export function withApps<T extends InboxItemInput>(item: T, apps: Pick<SlackApps, 'appOf'>): T {
  const link = parseSlackLink(item.permalink)
  if (!link) return item
  const byApp = (m: Pick<SlackMessage, 'ts' | 'mine'>): string | undefined => apps.appOf(link.channelId, m.ts, m.mine === true)
  const linked = byApp({ ts: link.messageTs, mine: item.messages?.some((m) => m.ts === link.messageTs && m.mine) === true })
  if (linked === undefined && !item.messages?.some(byApp)) return item
  const marked = (m: SlackMessage): SlackMessage => {
    const id = byApp(m)
    if (id === undefined) return m
    const its: SlackMessage = { ...m, byApp: id }
    delete its.mine
    return its
  }
  return { ...item, ...(item.messages && { messages: item.messages.map(marked) }), ...(linked !== undefined && { byApp: linked }) }
}

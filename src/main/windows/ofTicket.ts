// Whose something is that a call of a ticket's own window names: a file, a link, a conversation in Slack, a repo, a pull request. The page says
// what it wants, and here is looked up whether that belongs to its ticket (gate.ts).
import { realpath } from 'node:fs/promises'
import { isOpenableLink } from '@shared/openableLink'
import { partsOf } from '@shared/joined'
import { isPullLink } from '@shared/pulls'
import { slackRefs } from '@shared/sameWork'
import { slackLinks } from '@shared/slackConversation'
import { isMarkOf, isPlace, isPlaceIn, type ReplyPlace } from '@shared/slackReply'
import type { Ticket } from '@shared/ticket'
import type { WhoseIsIt } from './gate'

export interface OfTicketDeps {
  /** With those that are joined to it (`rowIn()` in joined/rowBook.ts): its window has their threads too. */
  ticket(id: string): Promise<Ticket | undefined>
  isOwnFile: Required<WhoseIsIt>['isOwnFile']
  /** The pull request that each ticket was given last (diffDesk.ts). */
  shownBy: ReadonlyMap<string, string>
}

const real = (path: string): Promise<string> => realpath(path).catch(() => path)
const asPlace = (what: unknown): ReplyPlace | undefined => {
  const p = what as Partial<ReplyPlace> | null | undefined
  return typeof p?.channelId === 'string' && (p.threadTs === undefined || typeof p.threadTs === 'string') && isPlace(p as ReplyPlace) ? (p as ReplyPlace) : undefined
}

export function createOfTicket({ ticket, isOwnFile, shownBy }: OfTicketDeps): Required<WhoseIsIt> {
  const own = (id: string): Promise<Ticket | undefined> => ticket(id).catch(() => undefined)
  return {
    isOwnFile,
    /** What opens for every ticket opens here too. Any other address only when it stands in a message of this one. */
    async isOwnLink(id, url) {
      if (typeof url !== 'string') return false
      if (isOpenableLink(url) || isPullLink(url)) return true
      const t = await own(id)
      return t !== undefined && slackLinks(t).includes(url)
    },
    async isOwnPlace(id, what) {
      const [t, place] = [await own(id), asPlace(what)]
      if (!t || !place) return false
      return partsOf(t).some((x) => slackRefs(x).some((ref) => isPlaceIn(ref, place, ref === x.slack ? x.ownThread : undefined)) || (x.replies ?? []).some((mark) => isMarkOf(mark, place)))
    },
    async isOwnRepo(id, repo) {
      const t = await own(id)
      return typeof repo === 'string' && t?.repoPath !== undefined && (await real(repo)) === (await real(t.repoPath))
    },
    isOwnPull: async (id, on) => typeof on === 'string' && shownBy.get(id) === on
  }
}

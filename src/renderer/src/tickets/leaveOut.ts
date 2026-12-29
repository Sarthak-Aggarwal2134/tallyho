// "Leave out messages from NAME": for what Slack does not call an app. It goes by the conversation's id, and Settings can take it back.
import { othersIn } from '@shared/joined'
import type { LeftOutChat } from '@shared/settings'
import { appOf, isDirectMessage } from '@shared/slackLink'
import { DIRECT_MESSAGE, nameOf, slackAbout, threadOf } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { cameByItself } from '../popout/front'
import { saveSettings } from '../settings/saveSettings'
import { useUi, type UiState } from '../store'

/** Of a direct message in Slack whose id is known: that id. */
function directMessageOf({ source, slack }: Ticket): string | undefined {
  if (source !== 'slack' || !slack || appOf(slack) !== 'slack') return undefined
  const channelId = threadOf(slack)?.channelId ?? slack.channelId
  return channelId !== undefined && isDirectMessage(channelId) ? channelId : undefined
}

const plain = (name: string): string => nameOf(name).trim().toLowerCase()

/**
 * The conversation that this ticket is about, when it can be left out: a direct message in which one author alone has written beside the
 * user, in every ticket of it, and with his name. Leaving out goes by the conversation, so with a second one, or in doubt about who wrote
 * there, somebody would be silenced whom nobody has named. `tickets`: all that there are.
 */
export function chatToLeaveOut(ticket: Ticket, tickets: readonly Ticket[]): LeftOutChat | undefined {
  const channelId = directMessageOf(ticket)
  if (channelId === undefined) return undefined
  const its = tickets.filter((t) => directMessageOf(t) === channelId)
  if (its.some((t) => t.slack!.leftOut?.length)) return undefined
  const authors = its.flatMap(({ slack }) => (slack!.messages?.length ? slack!.messages.filter((m) => !m.mine).map((m) => m.author) : [slack!.author]))
  const [name] = authors
  if (name === undefined || plain(name) === '' || authors.some((a) => plain(a) !== plain(name))) return undefined
  // The label is whose conversation it is, by what the search had shown: somebody else may just not have written yet.
  const where = slackAbout(ticket)?.where ?? ''
  const isOther = where !== DIRECT_MESSAGE && !plain(where).includes(plain(name)) && !plain(name).includes(plain(where))
  return isOther ? undefined : { channelId, name: nameOf(name).slice(0, 200) }
}

/** What goes to Done with it: every ticket of the conversation that nobody has begun, one in To do too. A start that is on its way, also in the ticket's own window, is a beginning, and so is a ticket that he has joined: "Mark done" is for all of these. */
export const ticketsOfChat = (chat: LeftOutChat, { tickets, running, startingSince }: Pick<UiState, 'tickets' | 'running' | 'startingSince'>): Ticket[] =>
  Object.values(tickets).filter((t) => !t.done && t.mergedInto === undefined && othersIn(t).length === 0 && t.sessionId === undefined && !running?.includes(t.id) && !(t.id in startingSince) && directMessageOf(t) === chat.channelId)

const listeners = new Set<(text: string, isError: boolean) => void>()
/** What came of it, for the window to say: the row is gone by then. */
export function onLeaveOutNews(cb: (text: string, isError: boolean) => void): () => void {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}
const tell = (text: string, isError = false): void => listeners.forEach((cb) => cb(text, isError))

/** Saves it first: a ticket that went to Done would come back with the next message else. One that was started has work in it, and stays. */
export async function leaveOut(chat: LeftOutChat): Promise<void> {
  if (cameByItself()) return
  const { settings } = useUi.getState()
  const named = ticketsOfChat(chat, useUi.getState()).map((t) => t.id)
  const others = (settings?.leftOutChats ?? []).filter((c) => c.channelId !== chat.channelId)
  try {
    await saveSettings({ leftOutChats: [...others, chat] }, { optimistic: false })
  } catch (err) {
    return tell(`Messages from ${chat.name} are not left out: ${errorMessage(err)}`, true)
  }
  tell(`Messages from ${chat.name} are left out from now on. Settings, Watcher has the list.`)
  // Those that the menu has named, unless one has begun while that was saved. It is no "Mark done" of the user's, and touches no folder.
  for (const { id, key } of ticketsOfChat(chat, useUi.getState()).filter((t) => named.includes(t.id))) {
    try {
      useUi.getState().upsertTicket(await getApi().tickets.markDone(id, true))
    } catch (err) {
      tell(`${key} did not go to Done: ${errorMessage(err)}`, true)
    }
  }
}

/** Of a row that is there for a tag of a Slack group alone: it goes to "Other mentions", until somebody mentions the user in its thread. */
export async function notForMe(id: string): Promise<void> {
  if (cameByItself()) return
  try {
    useUi.getState().upsertTicket(await getApi().tickets.notForMe(id))
  } catch (err) {
    tell(`It stays in "To your Slack groups": ${errorMessage(err)}`, true)
  }
}

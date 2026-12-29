// The one way the window opens a web page (M10), in the system browser: a ticket's Jira issue, its thread in Slack or Teams, or a
// link that stands in a saved message. And what listens on a ticket's own port, for which the window names the ticket and no address.
import { isOpenableLink } from '@shared/openableLink'
import { GITHUB, isPullLink, parsePull } from '@shared/pulls'
import { slackLinks } from '@shared/slackConversation'
import type { Ticket } from '@shared/ticket'

export { isOpenableLink }

function parse(raw: string): URL | null {
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

/** Node writes some characters of a path as %7E and the like, and the browser writes them as they are. */
const decoded = (url: string): string | symbol => {
  try {
    return decodeURIComponent(url)
  } catch {
    return Symbol('no address')
  }
}

/** Whether the window itself may load this address: the app's own page, or in a development run any of the dev server's. */
export function isOwnPage(url: string, appUrl: string, devUrl: string | undefined): boolean {
  if (url === appUrl || (appUrl.startsWith('file:') && decoded(url) === decoded(appUrl))) return true
  const dev = devUrl === undefined ? null : parse(devUrl)
  // A file's origin is the text "null", which equals that of any other file.
  return dev !== null && dev.origin !== 'null' && parse(url)?.origin === dev.origin
}

export const LINK_REFUSED = 'Only links to Jira (atlassian.net), to Slack (slack.com), to a message in Microsoft Teams and to a pull request on GitHub open from here, and the links in a saved message'

/** The page that a server of this ticket shows: on this Mac, at the port that is saved with the ticket. */
export function createOpenPort(openExternal: (url: string) => Promise<void>, ticket: (id: string) => Promise<Ticket | undefined>): (ticketId: string) => Promise<void> {
  return async (ticketId) => {
    const port = (await ticket(ticketId))?.port
    if (port === undefined || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('This ticket has no port yet: it gets one when it is started.')
    await openExternal(`http://localhost:${port}/`)
  }
}

/**
 * Any other address only when it stands in a saved message, character for character as `slackLinks` reads it there: an
 * address that the page makes up could carry data out. `tickets` is what is stored now, never what the page says. `isGitHub`: whether a
 * host that is not github.com is a GitHub too, by the user's `gh`.
 */
export function createOpenLink(openExternal: (url: string) => Promise<void>, tickets: () => Promise<Ticket[]> = async () => [], isGitHub: (host: string) => Promise<boolean> = async () => false): (url: string) => Promise<void> {
  const isPull = async (url: string): Promise<boolean> => {
    const host = isPullLink(url) ? parsePull(url)!.host : undefined
    return host === GITHUB || (host !== undefined && (await isGitHub(host)))
  }
  return async (url) => {
    // Of GitHub only the bare address of a pull request: nothing can stand in it but whose it is, and its number.
    if (!isOpenableLink(url) && !(await tickets()).some((t) => slackLinks(t).includes(url)) && !(await isPull(url))) throw new Error(LINK_REFUSED)
    // The parsed form is what was checked, so it is what opens (never the raw string).
    await openExternal(new URL(url).href)
  }
}

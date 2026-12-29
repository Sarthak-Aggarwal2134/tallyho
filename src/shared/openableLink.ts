import { isTeamsLink } from './slackLink'

const ALLOWED_HOSTS = ['.atlassian.net', '.slack.com']

/** https only, with no user name or password in it: on a subdomain of atlassian.net or slack.com, or the link of a message in Teams. */
export function isOpenableLink(raw: string): boolean {
  if (!URL.canParse(raw)) return false
  const u = new URL(raw)
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '') return false
  const host = u.hostname.toLowerCase()
  return ALLOWED_HOSTS.some((suffix) => host.endsWith(suffix) && host.length > suffix.length) || isTeamsLink(u.href)
}

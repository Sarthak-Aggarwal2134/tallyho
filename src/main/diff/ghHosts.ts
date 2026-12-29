// Which hosts are GitHub: github.com, and those that the user's `gh` is signed in to, as a company can have a server of its own under any
// name. An address can come from anybody's message, so nothing but this is asked about its host before gh has said that it knows it.
import * as z from 'zod'
import { notSignedIn, problemOf, type Gh, type GhProblem } from './gh'

export interface GhHosts {
  /** True when gh is signed in there. Else why not, or why nobody can say. */
  isSignedIn(host: string): Promise<true | GhProblem>
}

/** Of each account: whether it is the one in use, and whether its sign-in works. Nothing else is looked at, and no token is asked for. */
const statusSchema = z.object({ hosts: z.record(z.string(), z.array(z.object({ state: z.string(), active: z.boolean(), error: z.string().optional() }))) })
const TIMEOUT_MS = 20_000

export function createGhHosts(gh: Gh): GhHosts {
  /** Those that it has said yes to, for as long as the app runs. A no is asked again: the user can sign in at any time. */
  const known = new Set<string>()
  return {
    async isSignedIn(host) {
      if (known.has(host)) return true
      // About a host that it does not know gh answers by itself, and reaches nobody.
      const end = await gh(['auth', 'status', '--hostname', host, '--json', 'hosts'], { timeoutMs: TIMEOUT_MS })
      if (/unknown flag/i.test(end.stderr) && end.code !== 0) return { why: 'other', reason: 'This gh is too old to say where it is signed in. Update gh ("brew upgrade gh"), and try again.' }
      if (end.code !== 0) return problemOf(end, host)
      let accounts: z.output<typeof statusSchema>['hosts'][string]
      try {
        accounts = statusSchema.parse(JSON.parse(end.stdout)).hosts[host] ?? []
      } catch {
        return { why: 'other', reason: 'gh gave an answer that the app cannot read. Update gh, and try again.' }
      }
      const its = accounts.find((a) => a.active)
      if (its?.state === 'success') {
        known.add(host)
        return true
      }
      const why = its && problemOf({ code: 1, stdout: '', stderr: its.state === 'timeout' ? 'error connecting' : (its.error ?? '') }, host)
      return why?.isKnown ? { why: why.why, reason: why.reason } : notSignedIn(host)
    }
  }
}

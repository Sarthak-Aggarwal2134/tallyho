// The optional direct Jira connection: credential state, the poll every watcher interval, Sync now and ticket descriptions.
// When a token is saved this replaces the watcher's Jira step (the watcher's check then skips Jira).
import { clampIdleThreshold, clampInterval, type Settings } from '@shared/settings'
import type { JiraCredentials, JiraStatus } from '@shared/jira'
import type { JiraSyncInput } from '../server/mcpTools'
import { UnreadableFileError } from '../store/ticketStore'
import type { Presence } from '../watcher/presence'
import { fetchAssignedTimes, fetchDescription, JiraError, searchIssues, whoAmI, whoAmIAccount, type JiraIssueRef } from './jiraCloud'
import type { JiraIssue } from './jiraMoves'

const MIN = 60_000
/** While the user is away, look again this often (as the watcher does). */
const RECHECK_MS = MIN

export interface JiraService {
  status(): Promise<JiraStatus>
  save(c: JiraCredentials): Promise<void>
  clear(): Promise<void>
  test(): Promise<{ ok: boolean; message: string }>
  /** Reads Jira now, whether or not the user is active. Never rejects. */
  syncNow(): Promise<{ ok: boolean; message: string }>
  /** True when a token is saved: the watcher then leaves Jira to this service. */
  enabled(): Promise<boolean>
  /** The saved token with its site and email, for main alone. */
  credentials(): Promise<JiraCredentials | null>
  /** The issue's description as plain text, or null when there is no token for its site, no description or Jira could not be read. */
  describe(issue: JiraIssue): Promise<string | null>
  /** Starts the poll (it waits for the user to be online and active, like the watcher). */
  start(): void
  stop(): void
  onStatus(cb: (s: JiraStatus) => void): () => void
}

export interface JiraServiceDeps {
  storage: {
    load(): Promise<JiraCredentials | null>
    save(c: JiraCredentials): Promise<void>
    clear(): Promise<void>
  }
  settings(): Promise<Settings>
  presence: Presence
  /** Writes a list to the store: the same path as the watcher's sync_jira. */
  apply(input: JiraSyncInput): Promise<string>
  now(): number
  setTimer(fn: () => void, ms: number): () => void
  fetchImpl?: typeof fetch
}

/** Only messages written for the user are shown; anything else could carry a detail of the request. */
const messageOf = (e: unknown): string => (e instanceof JiraError || e instanceof UnreadableFileError ? e.message : "Couldn't read Jira")

/** What this run learned with one set of credentials. New ones start with nothing. */
interface Learned {
  /** Who the token belongs to; missing until Jira was asked. */
  account?: { accountId?: string }
  /**
   * By key: the issue's `updated` when its history was read, and when it was last assigned to the user, if it ever was.
   * `refused`: Jira did not give that history, and "Sync now" asks for it again.
   */
  assigned: Map<string, { updated: string | undefined; at: string | undefined; refused?: true }>
}

export function createJiraService(d: JiraServiceDeps): JiraService {
  const listeners = new Set<(s: JiraStatus) => void>()
  /** undefined: not read yet. The token is decrypted once per run, not on every poll. */
  let creds: JiraCredentials | null | undefined
  let lastSyncAt: number | undefined
  /** Of the sync at `lastSyncAt`. */
  let unreadable = 0
  let error: string | undefined
  let started = false
  let cancelTimer: (() => void) | undefined
  let offResume: (() => void) | undefined
  let inFlight: Promise<{ ok: boolean; message: string }> | undefined
  /** Bumped when credentials change or the poll stops, so a late result of an old sync is dropped. */
  let generation = 0
  let learned: Learned = { assigned: new Map() }

  async function current(): Promise<JiraCredentials | null> {
    if (creds === undefined) creds = await d.storage.load()
    return creds
  }

  async function status(): Promise<JiraStatus> {
    const c = await current()
    if (!c) return { configured: false }
    return { configured: true, site: c.site, email: c.email, ...(lastSyncAt !== undefined && { lastSyncAt }), ...(unreadable > 0 && { unreadable }), ...(error !== undefined && { error }) }
  }

  async function emit(): Promise<void> {
    const s = await status()
    for (const cb of [...listeners]) {
      try {
        cb(s)
      } catch {
        // a broken listener must not stop the sync
      }
    }
  }

  function schedule(ms: number): void {
    cancelTimer?.()
    cancelTimer = d.setTimer(() => {
      cancelTimer = undefined
      void tick()
    }, ms)
  }

  async function intervalMs(): Promise<number> {
    return clampInterval((await d.settings()).watcherIntervalMin) * MIN
  }

  async function tick(): Promise<void> {
    if (!started) return
    try {
      const settings = await d.settings()
      const every = clampInterval(settings.watcherIntervalMin) * MIN
      if (!(await current())) return schedule(every)
      // The same presence gating as the watcher: 'unknown' is not proof the user is here.
      const here =
        d.presence.isOnline() && d.presence.idleState(clampIdleThreshold(settings.idleThresholdMin) * 60) === 'active'
      if (!here) return schedule(RECHECK_MS)
      await sync()
      if (started) schedule(every)
    } catch {
      if (started) schedule(RECHECK_MS)
    }
  }

  /** A caller joins a read already under way, unless `fresh`: new credentials must not reuse a read made with the old ones. */
  function sync(fresh = false): Promise<{ ok: boolean; message: string }> {
    if (inFlight && !fresh) return inFlight
    const after = inFlight?.catch(() => undefined) ?? Promise.resolve()
    const mine: Promise<{ ok: boolean; message: string }> = after.then(run).finally(() => {
      if (inFlight === mine) inFlight = undefined
    })
    inFlight = mine
    return mine
  }

  /**
   * Learns when the issues were assigned to the user: one request for those that are new or changed since the last sync,
   * none when nothing did. Never rejects: without an answer the tickets show when they were created. It is asked again at the
   * next sync, but after a refusal only once an issue changed, or with "Sync now".
   */
  async function learnAssigned(c: JiraCredentials, known: Learned, issues: JiraIssueRef[]): Promise<void> {
    const ask = issues.filter((i) => known.assigned.get(i.key)?.updated !== i.updated)
    if (ask.length === 0) return
    try {
      known.account ??= await whoAmIAccount(c, d.fetchImpl)
      const { accountId } = known.account
      if (accountId === undefined) return
      const times = await fetchAssignedTimes(c, ask, accountId, d.fetchImpl)
      for (const { key, updated } of ask) known.assigned.set(key, { updated, at: times.get(key) })
    } catch (e) {
      // The sync itself worked: this is no error to show. What was known of a ticket stays.
      if (!(e instanceof JiraError && e.lasting)) return
      for (const { key, updated } of ask) known.assigned.set(key, { updated, at: known.assigned.get(key)?.at, refused: true })
    }
  }

  /** The user may have been given the permission meanwhile. A time that is known stays. */
  function forgetRefusals(): void {
    for (const [key, { at, refused }] of learned.assigned) if (refused) learned.assigned.set(key, { updated: undefined, at })
  }

  async function run(): Promise<{ ok: boolean; message: string }> {
    const gen = generation
    // Kept through the whole sync: one made with the old credentials must not teach the new ones.
    const known = learned
    const c = await current()
    if (!c) return { ok: false, message: 'No Jira token saved' }
    try {
      const { jiraJql } = await d.settings()
      const { tickets, issues, unread, complete } = await searchIssues(c, jiraJql, d.fetchImpl)
      if (gen !== generation) return { ok: false, message: 'Jira settings changed' }
      await learnAssigned(c, known, issues)
      if (gen !== generation) return { ok: false, message: 'Jira settings changed' }
      const withTimes = tickets.map((t) => {
        const assigned = known.assigned.get(t.key)?.at
        return assigned === undefined ? t : { ...t, assigned }
      })
      const synced = await d.apply({ tickets: withTimes, complete })
      const message = unread === 0 ? synced : `${synced} ${unread} ${unread === 1 ? 'issue' : 'issues'} could not be read.`
      lastSyncAt = d.now()
      unreadable = unread
      error = undefined
      void emit()
      return { ok: true, message }
    } catch (e) {
      if (gen !== generation) return { ok: false, message: 'Jira settings changed' }
      error = messageOf(e)
      void emit()
      return { ok: false, message: error }
    }
  }

  /** Back from sleep or the lock screen: read now if a poll was due while away. */
  function onResume(): void {
    void (async () => {
      if (!started || !(await current())) return
      if (lastSyncAt === undefined || d.now() - lastSyncAt >= (await intervalMs())) {
        cancelTimer?.()
        cancelTimer = undefined
        await tick()
      }
    })().catch(() => undefined)
  }

  return {
    status,
    enabled: async () => (await current()) !== null,
    credentials: current,

    async save(c) {
      await d.storage.save(c)
      generation++
      learned = { assigned: new Map() }
      creds = c
      lastSyncAt = undefined
      unreadable = 0
      error = undefined
      await emit()
      // First read right away, in the background; its outcome shows in the status.
      void sync(true)
    },

    async clear() {
      await d.storage.clear()
      generation++
      learned = { assigned: new Map() }
      creds = null
      lastSyncAt = undefined
      unreadable = 0
      error = undefined
      await emit()
    },

    async test() {
      const c = await current()
      if (!c) return { ok: false, message: 'Save a token first' }
      try {
        return { ok: true, message: `Connected as ${await whoAmI(c, d.fetchImpl)}` }
      } catch (e) {
        return { ok: false, message: messageOf(e) }
      }
    },

    syncNow() {
      forgetRefusals()
      return sync()
    },

    async describe({ site, key }) {
      const c = await current()
      if (!c || new URL(c.site).hostname !== site) return null
      try {
        return (await fetchDescription(c, key, d.fetchImpl)) || null
      } catch {
        return null
      }
    },

    start() {
      if (started) return
      started = true
      offResume ??= d.presence.onResume(onResume)
      void tick()
    },

    stop() {
      started = false
      generation++
      cancelTimer?.()
      cancelTimer = undefined
      offResume?.()
      offResume = undefined
    },

    onStatus(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    }
  }
}

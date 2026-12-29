// Folders in random worlds, against what must stay true in each: rings of parents, a key that is there twice, keys from Slack that look like an
// epic's, choices for folders that are gone, and a conversation that stands in two folders.
import { describe, expect, it } from 'vitest'
import { chatOf, withFolder, type OwnFolder } from '@shared/folders'
import type { TicketStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { blocksOf, folderOf, headingsOf, inFolders, staysInSight, standingOf, type FolderRow } from '../../src/renderer/src/tickets/folders'
import { membersOf, pageOf, pageWords } from '../../src/renderer/src/tickets/pageTickets'
import { moveOptions } from '../../src/renderer/src/tickets/moveOptions'
import { groupTickets, newestFirst } from '../../src/renderer/src/tickets/searchTickets'
import { asks, mine, MINUTE, SENT, slackLink, slackTicket } from '../shared/slackTickets'

function rng(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const CHANNELS = ['C0AAAA001', 'C0BBBB002', 'D0CCCC003']
const STATUS: TicketStatus[] = ['not-started', 'working', 'helpers-running', 'needs-you', 'your-turn', 'ended']

/** `tame`: one ticket for each key, and parents that lead upwards, as Jira has them. */
function world(seed: number, tame = false) {
  const r = rng(seed)
  const taken = new Set<string>()
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(r() * list.length)]!
  const keys = Array.from({ length: 2 + Math.floor(r() * 6) }, (_, i) => `SHOP-${i + 1}`)
  const own: OwnFolder[] = Array.from({ length: Math.floor(r() * 4) }, (_, i) => ({ id: `own-${i}`, name: `F${i}`, madeAt: SENT + Math.floor(r() * 50) * MINUTE, conversations: CHANNELS.filter(() => r() < 0.3).map((id) => ({ app: 'slack' as const, id, name: '#x' })) }))
  const wishes = [...own.map((f) => f.id), 'own-gone', '', 'shared/7:x', ...keys, 'SHOP-900']
  const tickets: Ticket[] = []
  const n = 1 + Math.floor(r() * 9)
  for (let i = 0; i < n; i++) {
    const over: Partial<Ticket> = { ...(r() < 0.45 && { inFolder: pick(wishes) }), done: r() < 0.25 }
    const at = SENT + Math.floor(r() * 40) * MINUTE
    if (r() < 0.4) {
      const c = pick(CHANNELS)
      tickets.push(slackTicket([asks('Jane Doe', `m${i}`, at), ...(r() < 0.5 ? [mine('ok', at + MINUTE)] : [])], { channel: '#x', channelId: c, permalink: slackLink(at, c) }, { id: `t${i}`, key: r() < 0.3 ? pick(keys) : `SLACK-${i}`, sourceTime: { at, kind: 'sent' }, ...over }))
    } else {
      const key = pick(keys)
      if (tame && taken.has(key)) continue
      taken.add(key)
      const above = tame ? keys.slice(keys.indexOf(key) + 1) : keys
      tickets.push({ id: `t${i}`, source: r() < 0.3 ? 'manual' : 'jira', key: r() < 0.1 ? key.toLowerCase() : key, title: `T${i}`, ...(above.length > 0 && r() < 0.6 && { parent: { key: pick(above), ...(r() < 0.6 && { title: 'P' }) } }), sourceTime: { at, kind: 'assigned' }, createdAt: 1, updatedAt: at, ...over, done: over.done! })
    }
  }
  const status = Object.fromEntries(tickets.filter(() => r() < 0.5).map((t) => [t.id, pick(STATUS)]))
  return { r, own, tickets, status, shown: tickets.filter(() => r() < 0.75) }
}
const recordOf = (list: readonly Ticket[]): Record<string, Ticket> => Object.fromEntries(list.map((t) => [t.id, t]))
const ids = (rows: FolderRow[]): string[] => rows.map((x) => x.ticket.id)
const SEEDS = 2_000

describe('random worlds', () => {
  it('each ticket of the list stands once, and none that needs me is out of sight', () => {
    for (let seed = 0; seed < SEEDS; seed++) {
      const { own, tickets, status, shown } = world(seed)
      const all = recordOf(tickets)
      for (const list of [tickets, shown]) {
        const { folders, rest } = inFolders(newestFirst(list), all, status, own)
        const placed = [...folders.flatMap((f) => [...ids(f.rows), ...f.done.map((t) => t.id)]), ...rest.map((t) => t.id)]
        expect(placed.toSorted(), `seed ${seed}`).toEqual(list.map((t) => t.id).toSorted())
        const inSight = new Set([...folders.flatMap((f) => ids(f.inSight)), ...rest.map((t) => t.id)])
        for (const t of list) if (staysInSight(t, status[t.id])) expect(inSight.has(t.id), `seed ${seed} ${t.id} needs me`).toBe(true)
        for (const f of folders) for (const s of [f.rows, f.inSight]) expect(new Set(ids(s)).size, `seed ${seed}`).toBe(s.length)
        // Every own folder is there but for one that a filter empties; never twice.
        expect(new Set(folders.map((f) => f.key)).size, `seed ${seed}`).toBe(folders.length)
        if (list === tickets) for (const f of own) expect(folders.some((x) => x.key === f.id), `seed ${seed} ${f.id}`).toBe(true)
        const groups = groupTickets(rest, status)
        const headings = headingsOf(folders, groups, {})
        expect(headings.size, `seed ${seed}`).toBe(list.length)
        const drawn = blocksOf(folders, {}).flatMap((b) => b.rows)
        expect(new Set(drawn).size).toBe(drawn.length)
        if (list === tickets) for (const t of tickets) {
          const f = folderOf(all, t.id, own)
          expect(headings.get(t.id)?.startsWith('folder:') ? headings.get(t.id)!.slice(7) : undefined, `seed ${seed} ${t.id}`).toBe(f)
        }
      }
    }
  })

  it('the page of a folder has the tickets that the list has in it, and the same ones need me, also under a filter', () => {
    let filtered = 0
    for (let seed = 0; seed < SEEDS; seed++) {
      const { own, tickets, status, shown } = world(seed)
      const all = recordOf(tickets)
      const page = (key: string) => pageOf(membersOf(all, own, key), all, status, own, key)
      const { folders, rest } = inFolders(newestFirst(tickets), all, status, own)
      for (const f of folders) {
        const at = `seed ${seed} ${f.key}`
        const p = page(f.key)!
        expect({ title: p.folder.title, isOwn: p.folder.isOwn }, at).toEqual({ title: f.title, isOwn: f.isOwn })
        const open = [...p.needs, ...p.others].map((t) => t.id)
        expect(open.toSorted(), at).toEqual(ids(f.rows).toSorted())
        expect(new Set(open).size, at).toBe(open.length)
        expect(p.folder.done.map((t) => t.id), at).toEqual(f.done.map((t) => t.id))
        expect(p.needs.map((t) => t.id).toSorted(), at).toEqual(ids(f.inSight).toSorted())
        // Each ticket is counted once in the line on top, whatever it is.
        const counted = [...pageWords(p, status).matchAll(/\d+/g)].reduce((n, [d]) => n + Number(d), 0)
        expect(counted, at).toBe(f.rows.length + f.done.length)
      }
      // What a filter leaves in a folder of the list is on its page, and needs me there too.
      for (const f of inFolders(newestFirst(shown), all, status, own).folders) {
        const p = page(f.key)!
        const onPage = new Set([...p.needs, ...p.others, ...p.folder.done].map((t) => t.id))
        const needs = new Set(p.needs.map((t) => t.id))
        for (const id of [...ids(f.rows), ...f.done.map((t) => t.id)]) expect(onPage.has(id), `seed ${seed} ${f.key} ${id}`).toBe(true)
        for (const id of ids(f.rows)) expect(needs.has(id), `seed ${seed} ${f.key} ${id}`).toBe(ids(f.inSight).includes(id))
        filtered++
      }
      // An epic with nothing but done tickets has no folder in the list. Whoever has its page open then still sees them, and nothing else is on it.
      const { places } = standingOf(all, own)
      for (const t of rest) {
        const key = places.get(t.id)?.folder
        if (key === undefined) continue
        const p = page(key)!
        expect([p.needs, p.others], `seed ${seed} ${key}`).toEqual([[], []])
        expect(p.folder.done.map((x) => x.id), `seed ${seed} ${key}`).toContain(t.id)
      }
      expect(page('own-gone'), `seed ${seed}`).toBeUndefined()
    }
    expect(filtered).toBeGreaterThan(1_000)
  })

  it('my choice first, then the conversation; a deleted folder that is back has all it had', () => {
    for (let seed = 0; seed < SEEDS; seed++) {
      const { own, tickets, r } = world(seed)
      const { places } = standingOf(recordOf(tickets), own)
      for (const t of tickets) {
        const its = own.find((f) => f.id === t.inFolder)
        if (its) expect(places.get(t.id), `seed ${seed} ${t.id}`).toMatchObject({ folder: its.id, by: 'choice' })
        const chat = chatOf(t)
        const byChat = chat && own.find((f) => f.conversations.some((c) => c.id === chat.id))
        if (byChat && places.get(t.id)?.by !== 'choice') expect(places.get(t.id), `seed ${seed} ${t.id}`).toMatchObject({ folder: byChat.id, by: 'conversation' })
      }
      if (own.length === 0) continue
      const gone = own[Math.floor(r() * own.length)]!
      const without = standingOf(recordOf(tickets), own.filter((f) => f !== gone))
      expect([...without.places.values()].some((p) => p.folder === gone.id)).toBe(false)
      expect([...standingOf(recordOf(tickets), [...own]).places]).toEqual([...places])
    }
  })

  it.each([['as Jira has them', true], ['with rings and a key twice', false]])('what the dialog offers is where the ticket stands afterwards, which is elsewhere than before, and "Take out" takes it out: %s', (_name, tame) => {
    const wrong: string[] = []
    for (let seed = 0; seed < SEEDS; seed++) {
      const { own, tickets, status } = world(seed, tame)
      const all = recordOf(tickets)
      for (const t of tickets) {
        const before = standingOf(all, own).places.get(t.id)
        for (const o of moveOptions(t, { tickets: all, own, typed: '', all: false })) {
          if (!o.goes || o.goes.all) continue
          const to = o.goes.to
          const next = tickets.map((x) => (x.id === t.id ? withFolder(x, to && 'folder' in to ? to.folder : undefined) : x))
          const at = standingOf(recordOf(next), own).places.get(t.id)
          const tell = (what: string): void => void wrong.push(`seed ${seed}: ${t.id} ${what}, from ${before?.folder} to ${at?.folder} | ${tickets.map((x) => [x.id, x.source, x.key, x.parent?.key, x.inFolder, x.done && 'done'].filter(Boolean).join(' ')).join('; ')}`)
          if (at?.folder === before?.folder) tell(`"${o.label}" changes nothing`)
          if (to && 'folder' in to && at?.folder !== to.folder) tell(`does not go into ${to.folder}`)
          if (to === null && at?.by === 'choice') tell('is not taken out')
          if (to && 'folder' in to) {
            const { folders, rest } = inFolders(newestFirst(next), recordOf(next), status, own)
            const f = folders.find((x) => x.key === to.folder)
            const isThere = f && (ids(f.rows).includes(t.id) || f.done.some((x) => x.id === t.id))
            if (!isThere && !(t.done && rest.some((x) => x.id === t.id))) tell(`is not drawn in ${to.folder}`)
          }
        }
      }
    }
    expect(wrong.toSorted((a, b) => a.length - b.length).slice(0, 12), `${wrong.length} wrong`).toEqual([])
  })
})

// Random hours in front of the sidebar: whatever comes in whatever order, no question and no dot is ever lost, none stays for what was
// answered or is done, no glow is cut off, and nothing goes on for ever.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AlertKind, Notice } from '@shared/alerts'
import type { TdEvent } from '@shared/events'
import { withFolder, type OwnFolder } from '@shared/folders'
import type { TdApi } from '@shared/ipc'
import { slackRefs, threadIdOf } from '@shared/sameWork'
import { isWaiting, waitingAsks } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { joinTodo, withTag } from '@shared/todo'
import { coversPage, GLOW_MS, listenForNotices, markSeen, noticeStore, receive } from '../../src/renderer/src/notices/noticeStore'
import { selectOpenTicket, selectStatus, useUi } from '../../src/renderer/src/store'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { asks, mine, MINUTE, SENT, slackLink, slackTicket, withThreads } from '../shared/slackTickets'

const HEIGHT = 300
const prompt = (at: number): TdEvent => ({ kind: 'prompt', at, sessionId: 's', text: 'go', fromHelper: false })
const question = (at: number): TdEvent => ({ kind: 'permission-request', at, sessionId: 's', tool: 'Bash' })
/** The call that it was about is over. */
const answer = (at: number): TdEvent => ({ kind: 'tool-end', at, sessionId: 's', toolUseId: 't', tool: 'Bash', ok: true })

let scrolled = 0
let offs: Array<() => void> = []
/** Rows of 50 px and headings of 30 px, in a list that is scrolled. */
function rects(this: Element): DOMRect {
  if (this.classList.contains('ticket-groups')) return new DOMRect(0, 0, 232, HEIGHT)
  const items = [...document.querySelectorAll('[data-row-id], [data-group-id]')]
  const height = (el: Element): number => (el.hasAttribute('data-row-id') ? 50 : 30)
  const at = items.indexOf(this)
  return at < 0 ? new DOMRect() : new DOMRect(0, items.slice(0, at).reduce((sum, el) => sum + height(el), -scrolled), 232, height(this))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.setSystemTime(1_800_000_000_000)
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
  scrolled = 0
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(rects)
})
afterEach(() => {
  offs.forEach((off) => off())
  offs = []
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** How often the days in folders came to what they are there for. */
const reached = { needsInClosed: 0, newsOutOfSight: 0, needsInClosedOwn: 0, deletedWhileGlowing: 0, movedWithKeyboard: 0, emptyOwn: 0 }
const epicOf = (id: string): Pick<Ticket, 'parent'> => {
  const key = ({ t4: 'SHOP-1', t5: 'SHOP-1', t6: 't4', t9: 'APP-1', t10: 'APP-1', t11: 't12', t13: 't12' } as Record<string, string>)[id]?.toUpperCase()
  return key === undefined ? {} : { parent: { key, title: `Epic ${key}` } }
}

describe('the sidebar through a random day', () => {
  const seeds = Array.from({ length: Number(process.env['SEEDS'] ?? 24) }, (_, n) => n + 1)
  it.each(seeds.flatMap((n) => [[n, 'by status'], [n, 'in folders']] as const))('seed %i, %s', (seed, view) => {
    const inFolders = view === 'in folders'
    let x = seed * 7919
    const rnd = (n: number): number => ((x = (x * 48271) % 2147483647), x % n)
    const ids = Array.from({ length: 14 }, (_, n) => `t${n}`)
    const tickets = ids.map((id, n): Ticket => {
      if (n < 4) return slackTicket([asks('Jane Doe', id), ...(n % 2 ? [mine('done', SENT + MINUTE)] : [])], {}, { id, key: id, ...(n === 2 && { sessionId: 's' }) })
      const t: Ticket = { id, source: n < 9 ? 'jira' : 'manual', key: id, title: id, createdAt: n, updatedAt: n, done: false, ...(n % 2 && { sessionId: 's' }) }
      // In folders: two epics, one of them the user's own ticket, a subtask in each, and some without any.
      if (inFolders) Object.assign(t, epicOf(id))
      // Some with a Slack thread, which waits or not.
      return n < 8 ? withThreads(t, [asks('Ann Poe', id), ...(n > 5 ? [mine('done', SENT + MINUTE)] : [])]) : t
    })
    useUi.getState().setTickets(tickets)
    useUi.getState().setListView(inFolders ? 'folders' : 'status')
    useUi.getState().setRunning(ids)
    render(<TicketList onNew={() => undefined} />)
    // What the window hears from its own store; main's part is played below.
    offs.push(listenForNotices({ system: { onNotices: () => () => undefined } } as unknown as TdApi))

    let visible = true
    vi.spyOn(document, 'hasFocus').mockImplementation(() => visible)
    /** Takes the dialog away that lies over the page. */
    let uncover: (() => void) | undefined
    offs.push(() => uncover?.())
    /** The open ticket can be seen. */
    const seesOpen = (): boolean => visible && uncover === undefined
    /** Tickets that went into another one, and into which. */
    const homes = new Map<string, string>()
    const homeOf = (id: string): string => (homes.has(id) ? homeOf(homes.get(id)!) : id)
    /** Tickets told of since they were last on screen, and what the latest that counts was. By the test's own memory. */
    const news = new Map<string, AlertKind>()
    const asksNow = (id: string): boolean => selectStatus(useUi.getState(), id) === 'needs-you'
    /** Main has written the ticket. One without a session that was answered, or is done, has no news of a message any more. */
    const write = (t: Ticket): void => {
      const was = useUi.getState().tickets[t.id]!
      act(() => useUi.getState().upsertTicket(t))
      if (t.sessionId !== undefined || !((t.done && !was.done) || (isWaiting(was) && !isWaiting(t)))) return
      if (news.get(t.id) === 'new') news.delete(t.id)
      if (glance?.id === t.id && glance.kind === 'new') glance = undefined
    }
    /** The folders of the user's own, and those that were deleted. */
    let own: OwnFolder[] = []
    const deleted: OwnFolder[] = []
    let made = 0
    const setOwn = (next: OwnFolder[]): void => {
      own = next
      act(() => useUi.getState().setOwnFolders(next))
    }
    /** The ticket with another message in its thread `n`: each is later than all before it. */
    let minute = 0
    const withMessage = (t: Ticket, n: number, message: (at: number) => SlackMessage): Ticket => {
      const add = (ref: SlackRef): SlackRef => ({ ...ref, messages: [...(ref.messages ?? []), message(SENT + (1000 + ++minute) * MINUTE)] })
      return t.slack && n === 0 ? { ...t, slack: add(t.slack) } : { ...t, linked: t.linked!.map((ref, i) => (i === n - (t.slack ? 1 : 0) ? add(ref) : ref)) }
    }
    /** The news that came on screen last, on the ticket that was open. For half a second it was only glanced at. */
    let glance: { id: string; kind: AlertKind; at: number } | undefined
    const seen_ = (): void => {
      const id = open()
      const kind = id === null ? undefined : news.get(id)
      if (id === null || kind === undefined) return
      glance = { id, kind, at: Date.now() }
      news.delete(id)
    }
    /** The person looks at it no more: another ticket is chosen, the window is behind, or a dialog lies over it. */
    const left = (id: string | null, isCovered = false): void => {
      if (id === null || (id === open() && !isCovered) || glance?.id !== id || Date.now() - glance.at >= 500 || news.has(id)) return
      news.set(id, glance.kind === 'needs-you' && !asksNow(id) ? 'new' : glance.kind)
      glance = undefined
    }
    /** What Dashboard does for the ticket it shows. */
    const opened = (): void => {
      const id = open()
      if (id === null) return
      act(() => markSeen(id))
      if (!(id in noticeStore.getState().held)) news.delete(id)
    }
    /** Every line that was ever said. */
    const spoken = new Map<number, string>()
    offs.push(noticeStore.subscribe((s) => s.said.forEach((line) => spoken.set(line.id, line.text))))
    const open = (): string | null => selectOpenTicket(useUi.getState())
    const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
    const seen = (el: Element | null): boolean => {
      const r = el?.getBoundingClientRect()
      if (!r) return false
      // Of a row its first line, where its dot is; of a heading its middle.
      const y = r.height === 50 ? r.top + 17 : (r.top + r.bottom) / 2
      return y >= 0 && y <= HEIGHT
    }
    const row = (id: string): Element | null => document.querySelector(`[data-row-id="${id}"]`)

    const check = (step: string): void => {
      const s = noticeStore.getState()
      const all = Object.values(useUi.getState().tickets)
      const isNarrowed = useUi.getState().sourceFilter !== 'all'
      for (const t of inFolders ? all : []) {
        // Each stands in one place at most, and one that needs the user in exactly one, whatever is closed.
        const drawn = document.querySelectorAll(`[data-row-id="${t.id}"]`).length
        expect(drawn, `${step}: ${t.id} is there once`).toBeLessThanOrEqual(1)
        if (isNarrowed || t.done || !(isWaiting(t) || asksNow(t.id))) continue
        expect(drawn, `${step}: ${t.id} needs the user and is in sight`).toBe(1)
        const folder = row(t.id)?.closest('.is-folder')
        if (folder && folder.querySelector('.group-toggle')?.getAttribute('aria-expanded') === 'false') {
          reached.needsInClosed++
          if (own.some((f) => folder.querySelector(`[data-group-id="folder:${f.id}"]`))) reached.needsInClosedOwn++
        }
      }
      // What I have put somewhere stands there, for as long as there is such a folder, and each of mine has its heading.
      for (const t of inFolders ? all : []) if (own.some((f) => f.id === t.inFolder) && row(t.id)) expect(row(t.id)!.closest('.is-folder')?.querySelector('[data-group-id]')?.getAttribute('data-group-id'), `${step}: where ${t.id} stands`).toBe(`folder:${t.inFolder}`)
      for (const f of inFolders && !isNarrowed ? own : []) {
        const heading = document.querySelectorAll(`[data-group-id="folder:${f.id}"]`)
        expect(heading, `${step}: ${f.id} is there once`).toHaveLength(1)
        if (heading[0]!.textContent.includes('Empty')) reached.emptyOwn++
      }
      for (const id of news.keys()) if (inFolders && !row(id)) reached.newsOutOfSight++
      expect(new Set(Object.keys(s.unread)), `${step}: what has a dot`).toEqual(new Set(news.keys()))
      for (const [id, told] of news) {
        // Somewhere it can be seen: on its row, at its group's heading, or at the top.
        const heading = row(id)?.closest('.ticket-section')?.querySelector('.group-label') ?? null
        const places = [seen(row(id)) && row(id), seen(heading) && heading, document.querySelector('.side-title'), ...document.querySelectorAll('.group-label')].filter((el): el is Element => el instanceof Element)
        expect(places.some((el) => el.querySelector('.unread-dot')), `${step}: ${id} has a dot in sight`).toBe(true)
        if (!row(id)) continue
        expect(row(id)?.querySelector('.unread-dot')?.classList.contains('is-needs-you'), `${step}: the colour of the dot of ${id}`).toBe(told === 'needs-you')
      }
      if (news.size === 0) expect(document.querySelectorAll('.unread-dot'), `${step}: no dot without news`).toHaveLength(0)
    }

    for (let n = 0; n < 120; n++) {
      // Rarely by chance: a folder is deleted while its heading glows, as after news of a ticket in it that cannot be seen.
      const lit = own.find((f) => noticeStore.getState().groupGlow[`folder:${f.id}`] !== undefined)
      const kind = lit && rnd(3) === 0 ? 17 : rnd(18)
      const id = homeOf(ids[rnd(ids.length)]!)
      let step = `step ${n}`
      const { handedOver, crowds: before } = noticeStore.getState()
      const playing = Object.fromEntries(Object.entries(noticeStore.getState().glowing).filter(([t]) => !(t in handedOver)))
      const heads = { ...noticeStore.getState().groupGlow }
      if (kind < 5) {
        // Main tells of one to six tickets.
        const what = (['needs-you', 'finished', 'new'] as const)[rnd(3)]!
        // Nobody asks in one that is done: its session was stopped.
        const told = [...new Set(rnd(4) === 0 ? ids.slice(rnd(6), 6 + rnd(8)).map(homeOf) : [id])].filter((t) => what !== 'needs-you' || !useUi.getState().tickets[t]!.done)
        step += ` ${what} ${told.join(',')}${visible ? '' : ' unseen'}`
        const lastLine = Math.max(0, ...spoken.keys())
        // A message that asks is in its thread before main tells of it, and opens a ticket that was done.
        const threads = new Map<string, Pick<Notice, 'thread'>>()
        if (what === 'new')
          for (const t of told) {
            const now = useUi.getState().tickets[t]!
            const refs = slackRefs(now)
            if (refs.length === 0) continue
            const which = rnd(refs.length)
            threads.set(t, { thread: threadIdOf(refs[which]!)! })
            write({ ...withMessage(now, which, (at) => asks('Ann Poe', `again ${n}`, at)), done: false })
            expect(isWaiting(useUi.getState().tickets[t]!), `${step}: ${t} waits`).toBe(true)
          }
        act(() => {
          if (what === 'needs-you') for (const t of told) useUi.getState().setEvents(t, [prompt(n), question(n + 0.5)])
          receive(told.map((ticketId): Notice => ({ ticketId, kind: what as AlertKind, ...threads.get(ticketId) })), { visible, selectedId: open(), now: Date.now() })
        })
        for (const t of told) if (news.get(t) !== 'needs-you' || !asksNow(t)) news.set(t, what)
        if (seesOpen()) seen_()
        const shown = told.filter((t) => uncover === undefined || t !== open())
        if (visible && shown.length > 0) {
          // In sight by the end of what played before it.
          const wanted = what === 'needs-you'
          let lit = false
          const at = noticeStore.getState()
          for (let ms = 0; ms < 2 * GLOW_MS && !lit; ms += 100) {
            const openGlows = open() !== null && told.includes(open()!) && noticeStore.getState().glowing[open()!] !== undefined
            lit = openGlows || [...document.querySelectorAll('.is-glowing')].some((el) => el.classList.contains('is-needs-you') === wanted && (el.matches('.side-title') || seen(el)))
            if (!lit) pass(100)
          }
          // A crowd that goes on has had its glow.
          if (!at.crowds[what] || !before[what]) expect(lit, `${step}: something in sight glows for it`).toBe(true)
        }
        if (visible && what === 'needs-you') {
          const s = noticeStore.getState()
          for (const t of shown) {
            const alone = !s.crowds['needs-you']
            if (alone) {
              expect([...spoken].filter(([line]) => line > lastLine).map(([, text]) => text), `${step}: it is said`).toContain(`${t} needs you`)
            }
          }
          if (s.crowds['needs-you']) {
            pass(1000)
            const lines = [...spoken.values()].filter((text) => text.endsWith('tickets need you'))
            expect(lines.length, `${step}: the questions are said together`).toBeGreaterThan(0)
          }
        }
      } else if (kind === 5) {
        const ms = [50, 400, GLOW_MS, 6000, 61_000][rnd(5)]!
        step += ` ${ms} ms pass`
        pass(ms)
      } else if (kind === 6 && uncover === undefined) {
        // Opened, or Settings in front.
        const view = rnd(3) === 0 ? 'settings' : 'dashboard'
        step += ` ${view} ${id}`
        const was = open()
        act(() => {
          useUi.getState().setView(view)
          useUi.getState().select(id)
        })
        left(was)
        opened()
      } else if (kind === 7) {
        scrolled = rnd(500)
        step += ` scrolled to ${scrolled}`
        act(() => void document.querySelector('.ticket-groups')?.dispatchEvent(new Event('scroll')))
      } else if (kind === 8) {
        const pill = document.querySelectorAll('.filter-pill')[rnd(4)]!
        step += ` filter ${pill.textContent}`
        fireEvent.click(pill)
        if (rnd(3) === 0) document.querySelectorAll('.group-toggle').forEach((b) => fireEvent.click(b))
        // One folder is opened or closed by itself.
        const folds = document.querySelectorAll('.folder-label .group-toggle')
        if (folds.length > 0) fireEvent.click(folds[rnd(folds.length)]!)
      } else if (kind === 10) {
        // One from Slack goes into another ticket, or a new one comes.
        const list = Object.values(useUi.getState().tickets)
        const from = list.filter((t) => t.source === 'slack' && t.sessionId === undefined)[rnd(3)]
        const into = list.filter((t) => t.id !== from?.id)[rnd(list.length - 1)]
        if (!from || !into) {
          const at = SENT + (n + 1) * MINUTE
          const channelId = `C0NEW${n}000`
          step += ` new ticket s${n}`
          ids.push(`s${n}`)
          act(() => useUi.getState().upsertTicket(slackTicket([asks('Eva Orr', `s${n}`, at)], { channelId, permalink: slackLink(at, channelId) }, { id: `s${n}`, key: `s${n}` })))
        } else {
          step += ` ${from.id} into ${into.id}`
          const wasOpen = open()
          const [had, since] = [noticeStore.getState().glowing[into.id], noticeStore.getState().glowing[from.id]]
          act(() => {
            useUi.getState().upsertTicket(withTag({ ...into, linked: [...(into.linked ?? []), ...slackRefs(from)] }, joinTodo(into.todo, from.todo)))
            useUi.getState().upsertTicket({ ...from, mergedInto: into.id })
          })
          expect(Object.keys(useUi.getState().merged), `${step}: it is merged`).toContain(from.id)
          homes.set(from.id, into.id)
          const home = useUi.getState().tickets[into.id]!
          // One where all is answered takes no news in.
          const takes = !home.done && (home.sessionId !== undefined || isWaiting(home))
          const told = takes ? news.get(from.id) : undefined
          const isNewOnScreen = open() === into.id && wasOpen !== from.id && told !== undefined
          if (told !== undefined && !news.has(into.id)) news.set(into.id, told === 'needs-you' ? 'new' : told)
          news.delete(from.id)
          delete playing[from.id]
          if (since !== undefined && had === undefined && !isNewOnScreen && takes) playing[into.id] = since
          if (glance?.id === from.id) glance = takes ? { ...glance, id: into.id } : undefined
          if (isNewOnScreen && seesOpen()) {
            seen_()
            expect(noticeStore.getState().glowing[into.id], `${step}: it glows there`).toBeDefined()
          }
          // The person comes along: Dashboard marks the one that is on screen now.
          if (wasOpen === from.id) opened()
        }
      } else if (kind === 13 || kind === 14) {
        // The user answered in Slack: one of the threads that wait, or all of them.
        const list = Object.values(useUi.getState().tickets).filter(isWaiting)
        const t = list[rnd(list.length || 1)]
        if (t) {
          const open = slackRefs(t).flatMap((ref, i) => (waitingAsks(ref).length > 0 ? [i] : []))
          const which = kind === 13 ? open : [open[rnd(open.length)]!]
          step += ` ${which.length} of ${open.length} answered in ${t.id}`
          write(which.reduce((next, i) => withMessage(next, i, (at) => mine('done', at)), t))
          expect(isWaiting(useUi.getState().tickets[t.id]!), `${step}: whether it still waits`).toBe(which.length < open.length)
        }
      } else if (kind === 15) {
        const t = useUi.getState().tickets[id]!
        step += ` ${id} ${t.done ? 'open again' : 'done'}`
        write({ ...t, done: !t.done })
      } else if (kind === 16) {
        // Moved by hand: into a folder of my own, an epic, one that is gone, or out again. Often with the keyboard on its row.
        const t = useUi.getState().tickets[id]!
        const to = [...own.map((f) => f.id), 'APP-1', 'own-gone', undefined][rnd(own.length + 3)]
        const main = rnd(3) > 0 ? row(id)?.querySelector<HTMLElement>('.ticket-main') : null
        if (main) act(() => main.focus())
        step += ` ${id} to ${to ?? 'where it belongs'}`
        act(() => useUi.getState().upsertTicket(withFolder(t, to)))
        if (main) {
          reached.movedWithKeyboard++
          expect(document.querySelector('.ticket-groups')?.contains(document.activeElement), `${step}: the keyboard stays in the list`).toBe(true)
        }
      } else if (kind === 17) {
        // A folder is made, deleted, or back again, or the channel of the first tickets goes into one.
        const [what, one] = lit ? [1, lit] : [rnd(4), own[rnd(own.length || 1)]]
        if (what === 0 || !one) {
          step += ` folder own-${++made}`
          setOwn([...own, { id: `own-${made}`, name: `Folder ${made}`, madeAt: Date.now(), conversations: [] }])
        } else if (what === 1) {
          step += ` ${one.id} deleted`
          if (noticeStore.getState().groupGlow[`folder:${one.id}`] !== undefined) reached.deletedWhileGlowing++
          deleted.push(one)
          setOwn(own.filter((f) => f !== one))
        } else if (what === 2) {
          const back = deleted.pop()
          step += ` ${back?.id ?? 'nothing'} is back`
          if (back) setOwn([...own, { ...back, conversations: back.conversations.filter(() => !own.some((f) => f.conversations.length > 0)) }])
        } else {
          step += ` the channel goes into ${one.id}`
          setOwn(own.map((f) => ({ ...f, conversations: f === one ? [{ app: 'slack', id: 'C0123ABCD', name: '#payments' }] : [] })))
        }
      } else if (kind === 12) {
        // Put in To do, or taken out: without a session its row goes there, in the middle of a glow as well.
        const t = useUi.getState().tickets[id]!
        step += ` ${id} ${t.todo ? 'out of' : 'into'} To do`
        act(() => useUi.getState().upsertTicket(withTag(t, t.todo ? undefined : { at: Date.now() })))
      } else if (kind === 11) {
        step += uncover ? ' the dialog goes' : ' a dialog opens'
        if (!uncover) left(open(), true)
        act(() => {
          const gone = uncover
          uncover = gone ? undefined : coversPage()
          gone?.()
        })
        // What waited under it is on screen now.
        if (seesOpen()) seen_()
      } else if (kind === 9) {
        visible = !visible
        step += visible ? ' back in front' : ' behind'
        if (!visible) {
          left(open(), true)
          act(() => void window.dispatchEvent(new Event('blur')))
        } else {
          act(() => receive([], { visible, selectedId: open(), now: Date.now() }))
          // The open ticket is looked at again, whether something of it glows or its question is over.
          if (seesOpen()) seen_()
        }
      }
      // Now and then a question is answered.
      if (rnd(6) === 0) act(() => useUi.getState().appendEvents([[id, answer(n + 0.8)]]))
      // One that is over is plain news.
      for (const [t, told] of news) if (told === 'needs-you' && !asksNow(t)) news.set(t, 'new')
      pass(rnd(700))
      // What played goes on for all of its time, wherever it is shown.
      const s = noticeStore.getState()
      for (const [t, since] of Object.entries(playing)) if (Date.now() - since < GLOW_MS) expect(s.glowing[t], `${step}: the glow of ${t} goes on`).toBe(since)
      // A heading's also, but for one that cannot be seen: what comes to it then goes to the top.
      for (const [key, since] of Object.entries(heads)) {
        if (Date.now() - since < GLOW_MS && (key === 'all' || seen(document.querySelector(`[data-group-id="${key}"]`)))) expect(s.groupGlow[key], `${step}: the glow of ${key} goes on`).toBe(since)
      }
      check(step)
    }
    // And then it is quiet: nothing glows, waits, or is still to be said.
    act(() => uncover?.())
    uncover = undefined
    act(() => receive([], { visible: true, selectedId: open(), now: Date.now() }))
    pass(70_000)
    const s = noticeStore.getState()
    expect([s.glowing, s.groupGlow, s.next, s.handedOver, s.held, s.crowds, s.said]).toEqual([{}, {}, {}, {}, {}, {}, []])
  })

  it('the days in folders came to what they are for: needs in a closed folder, and news out of sight', () => {
    expect(reached.needsInClosed).toBeGreaterThan(seeds.length)
    expect(reached.newsOutOfSight).toBeGreaterThan(seeds.length)
  })

  it('and to what folders of my own are for: a need in a closed one, a deletion while its heading glows, a move with the keyboard on the row', () => {
    expect(reached.needsInClosedOwn).toBeGreaterThan(seeds.length)
    expect(reached.movedWithKeyboard).toBeGreaterThan(seeds.length)
    expect(reached.emptyOwn).toBeGreaterThan(seeds.length)
    expect(reached.deletedWhileGlowing).toBeGreaterThan(0)
  })
})

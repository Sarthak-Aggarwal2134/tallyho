// "What people get" of the preview: refunds for printed gift cards, made up, and nothing is asked. `?people=` names a state (DEMO_PEOPLE).
import { inOrder, type Layer, type PeopleApi, type PeopleReading, type PeopleRow, type PeopleState, type Surface } from '@shared/people'

const read = (says: string, file?: string, line?: number, more: object = {}): Layer => ({ is: 'read', says, ...(file !== undefined && { place: { file, ...(line !== undefined && { line }) } }), ...more })
const no = (lies?: 'another repo' | 'another service' | 'a library' | 'not found'): Layer => ({ is: 'not read', ...(lies && { lies }) })
const onDemo = (says: string): Layer => read(says, 'demo/refund-page.tsx', 41, { surface: 'Refund test page' })

const SURFACES: Surface[] = [
  { name: 'Refund test page', kind: 'page', whose: 'tests', files: ['demo/refund-page.tsx'], saysSo: 'it stands in the folder demo', isSaid: true },
  { name: 'Refund service', kind: 'interface', whose: 'product', files: ['src/refunds/refund.ts'] },
  { name: 'Refund mail', kind: 'message', whose: 'product', files: ['src/mails/refund.ts'] }
]

function rowsAt(readAt: number): PeopleRow[] {
  const row = (id: number, situation: string, into: string, out: string, kept: Layer, sent: Layer, shown: Layer, more: Partial<PeopleRow> = {}): PeopleRow => ({ id, readAt, situation, example: { in: into, out }, kept, sent, shown, terms: [], quoted: [], ...more })
  const service = 'src/refunds/refund.ts'
  const find = 'src/refunds/findCard.ts'
  return [
    row(1, 'A refund is asked for that is higher than what was paid with the card', 'refund 55.00 € for a card that paid 40.00 €', 'refund of 55.00 €, done', read('the card now has a balance of −15.00 €', 'src/cards/store.ts', 88), read('the refund goes through, over 55.00 €', service, 31), no('another repo'), { why: 'the new code looks for the card by its printed number, and no longer compares the amount', since: 'this change', isOfChange: true }),
    row(2, 'The same refund is sent twice, as the first answer was slow', 'refund 40.00 €, and the same again after 3 seconds', 'the first refund again', read('one refund of 40.00 €', 'src/cards/store.ts', 61), read('the first refund again', service, 24), onDemo('two refunds'), { why: 'the page adds a line for each answer, and does not look whether it is the same refund', since: 'before it', isOfChange: true }),
    row(3, 'A printed card is refunded whose number was typed with spaces', '6035 1182 7001 for a card saved as 603511827001', '“card not found”', read('nothing, the refund is refused before it is saved', find, 12), read('the refusal “card not found”', find, 12), no('another repo'), { why: 'the number is looked for just as it was typed', since: 'this change', isOfChange: true, quoted: [{ words: 'card not found', isThere: true }], terms: [{ word: 'printed number', means: 'the one on the back of the card' }] }),
    row(4, 'A digital card is refunded, as before', 'refund 12.00 € for card GC-8842', 'refund of 12.00 €, done', read('one refund of 12.00 €', 'src/cards/store.ts', 61), read('the refund of 12.00 €', service, 31), read('a mail with the amount and the card', 'src/mails/refund.ts', 19, { surface: 'Refund mail' }), { why: 'a digital number is still looked for first', since: 'before it' }),
    row(5, 'A card is refunded that was used up and thrown away', 'refund 8.00 € for a card with 0.00 €', 'refund of 8.00 €, done', read('the card has 8.00 € again', 'src/cards/store.ts', 90), read('the refund of 8.00 €', service, 31), no('not found'), { why: 'nobody asks whether the customer still has the card' }),
    row(6, 'Two shops refund the same card at the same moment', '20.00 € and 5.00 €, both at 16:20', 'both are done', read('the second balance alone: the first refund is lost', 'src/cards/store.ts', 88), read('both refunds go through', service, 31), no('another repo'), { why: 'each reads the balance first and writes it at the end' }),
    row(7, 'A refund is asked for while the card service does not answer', 'refund 40.00 € during an outage', '“try again later”', no('another service'), read('the refusal “try again later”, after 10 seconds', service, 44), no('another repo'), { quoted: [{ words: 'try again later', isThere: false }] }),
    row(8, 'A list of 30 refunds is sent in which one number is wrong', '30 refunds, the 12th for card 0000', '“card not found”', read('the first 11 refunds', 'src/refunds/many.ts', 17), read('one refusal for the whole list', 'src/refunds/many.ts', 22), no('another repo'), { since: 'before it' }),
    row(9, 'A customer looks at a refund of a printed card on the page', 'refund R-2201', 'a line without a card', no(), no(), onDemo('the refund, without the number of the card')),
    row(10, 'A refund of exactly what was paid is asked for', 'refund 40.00 € for a card that paid 40.00 €', 'refund of 40.00 €, done', read('the card has 40.00 € again', 'src/cards/store.ts', 88), read('the refund of 40.00 €', service, 31), no('another repo')),
    row(11, 'A refund over nothing is asked for', 'refund 0.00 €', '“amount must be positive”', read('nothing', service, 12), read('the refusal “amount must be positive”', service, 12), no('another repo'), { quoted: [{ words: 'amount must be positive', isThere: true }] }),
    row(12, 'A refund is asked for in another currency than the card has', 'refund 40.00 $ for a card in €', 'refund of 40.00, done', read('40.00 more on the card, in €', 'src/cards/store.ts', 88), read('the refund of 40.00, without a currency', service, 31), no('another repo'), { why: 'only the number is handed on' })
  ]
}

function without<T extends object, K extends keyof T>(its: T, key: K): Omit<T, K> {
  const rest = { ...its }
  delete rest[key]
  return rest
}

const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]

export const DEMO_PEOPLE = ['none', 'running', 'list', 'question', 'old', 'untouched', 'again', 'same', 'marks', 'nothing', 'failed', 'failedagain', 'cannot', 'takenback', 'unreadable', 'gaps', 'earlier', 'long'] as const
export type DemoPeople = (typeof DEMO_PEOPLE)[number]
export const isDemoPeople = (v: string | null): v is DemoPeople => DEMO_PEOPLE.some((d) => d === v)

export function createDemoPeople(o: { people: DemoPeople | undefined; now(): number; speed: number; isStory(ticketId: string): boolean }): PeopleApi {
  const subs = new Set<(ticketId: string, state: PeopleState) => void>()
  const states = new Map<string, PeopleState>()
  const runs = new Map<string, Array<ReturnType<typeof setTimeout>>>()
  const minutes = (n: number): number => o.now() - n * 60_000
  const list = (readAt = minutes(25), over: Partial<PeopleReading> = {}): PeopleReading => {
    const surfaces = over.surfaces ?? SURFACES
    return { readAt, surfaces, unclear: 0, noRoom: [], leftOut: [], ...over, rows: inOrder(over.rows ?? rowsAt(readAt), surfaces) }
  }
  const withRow = (its: PeopleReading, id: number, change: Partial<PeopleRow>): PeopleReading => ({ ...its, rows: its.rows.map((r) => (r.id === id ? { ...r, ...change } : r)) })
  const looked = (): PeopleReading => {
    const at = minutes(6)
    const { kept, sent, shown } = list().rows.find((r) => r.id === 1)!
    return withRow(list(minutes(25), { look: { at, rows: 1, missed: 0 } }), 1, { readAt: at, toldAt: minutes(17), example: { in: 'refund 55.00 € for a card that paid 40.00 €', out: '“more than was paid”' }, then: { kept, sent, shown }, sent: read('the refusal “more than was paid”', 'src/refunds/refund.ts', 34), kept: read('nothing changes on the card', 'src/refunds/refund.ts', 34), why: 'the amount is compared with what was paid before anything is saved' })
  }
  const first = (): PeopleState => {
    const all = list()
    switch (o.people) {
      case 'none':
        return { now: null }
      case 'running':
        return { now: null, run: { startedAt: o.now() - 47_000, doing: 'Reads refund.ts' } }
      case 'question':
        return { now: list(undefined, { surfaces: SURFACES.map((s) => ({ ...without(s, 'isSaid'), whose: s.kind === 'page' ? 'unknown' : s.whose })) }), isOld: false }
      case 'old':
        return { now: withRow(all, 1, { toldAt: minutes(17) }), isOld: true, again: { touched: [1, 3], ask: [1, 3], before: ALL } }
      case 'untouched':
        return { now: all, isOld: true, again: { touched: [], ask: [], before: ALL } }
      case 'again':
        return { now: looked(), isOld: true, again: { touched: [], ask: [], before: ALL.slice(1) } }
      case 'same':
        return { now: withRow(list(undefined, { look: { at: minutes(6), rows: 2, missed: 1 } }), 1, { readAt: minutes(6), toldAt: minutes(17), isSame: true }), isOld: true, again: { touched: [3], ask: [3], before: ALL.slice(1) } }
      case 'marks':
        return { now: withRow(withRow(withRow(all, 1, { mark: { is: 'not so', at: minutes(3) } }), 2, { mark: { is: 'right', at: minutes(3) } }), 3, { mark: { is: 'not clear', at: minutes(2) } }), isOld: false }
      case 'nothing':
        return { now: list(undefined, { rows: [], surfaces: [], nothing: 'Only the name of a step inside the refund is another one, and nobody outside is told of it.' }), isOld: false }
      case 'failed':
        return { now: null, failure: 'Claude gave no answer that the app could use: it was not in the right form. Nothing of it is shown or kept.' }
      case 'failedagain':
        return { now: all, isOld: true, again: { touched: [1], ask: [1], before: ALL }, failure: 'Your Claude limit is reached: try again once it has renewed.' }
      case 'cannot':
        return { now: null, cannot: 'Too large to follow in one go: 57 changed files of code.' }
      case 'takenback':
        return { now: all, isOld: true, isTakenBack: true, cannot: 'The change that Claude read is not there any more, and nothing else is changed on this ticket.' }
      case 'unreadable':
        return { now: null, isUnreadable: true }
      case 'gaps':
        return { now: list(undefined, { noRoom: ['src/refunds/rules.generated.ts', 'tests/refunds/all.test.ts'], leftOut: ['docs/refunds.md', 'package-lock.json'], unclear: 1 }) }
      case 'earlier':
        return { now: list(minutes(4), { rows: rowsAt(minutes(4)).slice(3, 9) }), isOld: false, earlier: withRow(all, 1, { mark: { is: 'not so', at: minutes(12) } }) }
      case 'long':
        return { now: withRow(all, 1, { situation: `${all.rows[0]!.situation}, `.repeat(4), example: { in: 'R-'.repeat(60), out: 'x' }, sent: read(`${'the refund goes through, over 55.00 €, '.repeat(9)}`, `src/${'a-very-long-folder/'.repeat(5)}refund.ts`, 12_345) }), isOld: false }
      default:
        return { now: all, isOld: false }
    }
  }
  const stateOf = (id: string): PeopleState => states.get(id) ?? (o.isStory(id) ? first() : { now: null })
  const tell = (id: string, next: PeopleState): PeopleState => {
    states.set(id, next)
    for (const cb of subs) cb(id, next)
    return next
  }
  function run(id: string, again: number | undefined, done: () => PeopleState): PeopleState {
    const was = stateOf(id)
    const at = o.now()
    const doing = (what: string): void => void tell(id, { now: was.now, ...(was.earlier && { earlier: was.earlier }), run: { startedAt: at, doing: what, ...(again !== undefined && { again }) } })
    doing('Begins')
    runs.set(id, ['Searches for refund', 'Reads refund.ts', 'Reads store.ts'].map((what, i) => setTimeout(() => doing(what), ((i + 1) * 1500) / o.speed)).concat(setTimeout(() => void tell(id, done()), 7000 / o.speed)))
    return stateOf(id)
  }
  const end = (id: string): void => runs.get(id)?.forEach(clearTimeout)
  const change = (id: string, of: (now: PeopleReading) => PeopleReading): PeopleState => {
    const was = stateOf(id)
    return was.now ? tell(id, { ...was, now: of(was.now) }) : was
  }
  return {
    read: async (id) => {
      const its = stateOf(id)
      states.set(id, its)
      return its
    },
    follow: async (id) => {
      const before = stateOf(id).now
      return run(id, undefined, () => ({ now: list(o.now()), isOld: false, ...(before && before.rows.length > 0 && { earlier: before }) }))
    },
    again: async (id, _list, isAll) => {
      const was = stateOf(id)
      if (isAll) return run(id, was.now?.rows.length ?? 0, () => ({ now: { ...looked(), look: { at: o.now(), rows: ALL.length, missed: 0 }, rows: looked().rows.map((r) => ({ ...r, readAt: o.now(), ...(r.id !== 1 && { isSame: true as const }) })) }, isOld: false }))
      return run(id, was.again?.ask.length ?? 0, () => ({ now: looked(), isOld: true, again: { touched: [], ask: [], before: ALL.slice(1) } }))
    },
    stop: async (id) => {
      end(id)
      tell(id, { ...without(stateOf(id), 'run'), failure: 'Stopped. Nothing of it is kept.' })
    },
    mark: async (id, at, mark) =>
      change(id, (now) => ({
        ...now,
        rows: now.rows.map((r) => {
          if (r.id !== at.row) return r
          return mark === null ? without(r, 'mark') : { ...r, mark: { is: mark, at: o.now() } }
        })
      })),
    whose: async (id, _list, name, whose) =>
      change(id, (now) => {
        const surfaces = now.surfaces.map((s): Surface => {
          if (s.name !== name) return s
          return whose === null ? { ...without(s, 'isSaid'), whose: 'unknown' } : { ...s, whose, isSaid: true }
        })
        return { ...now, surfaces, rows: inOrder(now.rows, surfaces) }
      }),
    toClaude: async (id, at) => {
      change(id, (now) => withRow(now, at.row, { toldAt: o.now() }))
      return { ok: true }
    },
    onChanged(cb) {
      subs.add(cb)
      return () => subs.delete(cb)
    }
  }
}

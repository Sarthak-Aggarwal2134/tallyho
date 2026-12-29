// The lines behind the demo's change, all made up: each file as it was and as it is, and what differs between them. `?change=kinds` adds
// one file of each other kind: another name, a deleted one, a picture, one that a tool has made, a large one, hidden characters.
import type { ChangedFile } from '@shared/changeImpact'
import { allNew, boundedBody, linesOf, ON_TICKET, type DiffBody, type DiffFile, type DiffHunk, type ReadBody } from '@shared/diff'
import type { Pull } from '@shared/pulls'
import type { ReviewComment } from '@shared/review'
import { MADE_FOR_KINDS } from './demoKindsOfChange'

export interface Made {
  before?: string
  after?: string
  was?: string
  body?: DiffBody
}

const RETRY = `import { RETRY_LIMITS } from './config'
import { sleep } from './time'

export interface RetryOptions {
  /** How often it is tried at most, the first time among them. */
  tries?: number
  /** Told before each wait. */
  onRetry?(error: unknown, wait: number): void
}

/**
 * Runs \`call\`, and runs it again when it fails for a reason that may be gone in a moment.
 * The last error is thrown as it came.
 */
export async function retry<T>(call: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const tries = options.tries ?? RETRY_LIMITS.tries
  for (let i = 1; ; i++) {
    try {
      return await call()
    } catch (error) {
      if (i >= tries || !isRetryable(error)) throw error
      const wait = backoffDelay(i)
      options.onRetry?.(error, wait)
      await sleep(wait)
    }
  }
}

/** 1, 2, 4 and 8 seconds, never more than the limit. */
export function backoffDelay(attempt: number): number {
  return Math.min(1000 * 2 ** (attempt - 1), RETRY_LIMITS.longest)
}

interface HttpError extends Error {
  status?: number
  code?: string
}

const NETWORK = new Set(['ECONNRESET', 'ETIMEDOUT', 'EPIPE'])

/**
 * A server that is down for a moment, or a line that broke. "Too many requests"
 * is no such reason: asking again would make it worse.
 */
export function isRetryable(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const { status, code } = error as HttpError
  if (code !== undefined && NETWORK.has(code)) return true
  if (status === undefined) return false
  return status >= 500 && status !== 501
}
`

const EXPORT_BEFORE = `import { listChunks, openExport } from '../lib/files'
import { log } from '../lib/log'
import { uploadChunk } from '../lib/storage'

export interface ExportRun {
  shop: string
  day: string
}

/** Where the files of one night go. */
export function targetOf({ shop, day }: ExportRun): string {
  return \`exports/\${shop}/\${day}\`
}

function sizeOf(chunks: readonly Uint8Array[]): number {
  let size = 0
  for (const chunk of chunks) size += chunk.length
  return size
}

/** The names of the parts, in order. */
export function partNames(count: number): string[] {
  return Array.from({ length: count }, (_, i) => \`part-\${String(i + 1).padStart(4, '0')}.csv\`)
}

export async function prepareExport(run: ExportRun): Promise<Uint8Array[]> {
  const file = await openExport(run.shop, run.day)
  const chunks = await listChunks(file)
  log.info('export prepared', { shop: run.shop, size: sizeOf(chunks) })
  return chunks
}

export async function runExport(run: ExportRun): Promise<number> {
  const chunks = await prepareExport(run)
  const names = partNames(chunks.length)
  let sent = 0
  for (const [i, chunk] of chunks.entries()) {
    try {
      await uploadChunk(\`\${targetOf(run)}/\${names[i]}\`, chunk)
      sent++
    } catch (error) {
      log.error('export failed', { shop: run.shop, error })
      return sent
    }
  }
  log.info('export done', { shop: run.shop, sent })
  return sent
}

/** For the page of the shop owner. */
export function describeExport(run: ExportRun, sent: number): string {
  return sent === 1 ? \`1 file for \${run.day}\` : \`\${sent} files for \${run.day}\`
}
`
const EXPORT_AFTER = EXPORT_BEFORE.replace("import { log } from '../lib/log'\n", "import { log } from '../lib/log'\nimport { retry } from '../lib/retry'\n").replace(
  `    try {
      await uploadChunk(\`\${targetOf(run)}/\${names[i]}\`, chunk)
      sent++
    } catch (error) {
      log.error('export failed', { shop: run.shop, error })
      return sent
    }
  }
`,
  `    const name = \`\${targetOf(run)}/\${names[i]}\`
    try {
      await retry(() => uploadChunk(name, chunk), {
        onRetry: (error, wait) => log.warn('upload tried again', { name, wait, error })
      })
      sent++
    } catch (error) {
      // Every part that is there already stays: the next night goes on from it.
      log.error('export failed', { shop: run.shop, name, error })
      throw new ExportFailed(run, sent, { cause: error })
    }
  }
`
).replace("/** For the page of the shop owner. */\n", `/** Some parts did not arrive, though they were tried again. */
export class ExportFailed extends Error {
  constructor(readonly run: ExportRun, readonly sent: number, options: ErrorOptions) {
    super(\`The export of \${run.day} stopped after \${sent} files\`, options)
  }
}

/** For the page of the shop owner. */
`)

const CONFIG_BEFORE = `/** What the limits of the shop's own services are. */
export const RETRY_LIMITS = { tries: 3 }

export const PAGE_SIZE = 50
`
const CONFIG_AFTER = `/** What the limits of the shop's own services are. */
export const RETRY_LIMITS = {
  tries: 5,
  longest: 16_000
}

export const PAGE_SIZE = 50
`

const ORDERS_REST = `
  async listOrders(page = 1): Promise<Order[]> {
    const { data } = await this.http.get<{ data: Order[] }>('/orders', { page, size: PAGE_SIZE })
    return data
  }

  async cancelOrder(id: string): Promise<void> {
    await this.http.post(\`/orders/\${id}/cancel\`, {})
  }
}
`
const ORDERS_BEFORE = `import { PAGE_SIZE } from '../lib/config'
import type { Http } from '../lib/http'
import { sleep } from '../lib/time'
import type { NewOrder, Order } from '../types'

const MAX_TRIES = 5

export class OrdersClient {
  constructor(private readonly http: Http) {}

  async createOrder(order: NewOrder): Promise<Order> {
    return this.withRetry(() => this.http.post<Order>('/orders', order))
  }

  private async withRetry<T>(call: () => Promise<T>): Promise<T> {
    let wait = 1000
    for (let i = 1; ; i++) {
      try {
        return await call()
      } catch (error) {
        if (i >= MAX_TRIES || !this.mayPass(error)) throw error
        await sleep(wait)
        wait = Math.min(wait * 2, 16_000)
      }
    }
  }

  private mayPass(error: unknown): boolean {
    if (!(error instanceof Error)) return false
    const status = (error as { status?: number }).status
    return status !== undefined && status >= 500
  }
${ORDERS_REST}`
const ORDERS_AFTER = `import { PAGE_SIZE } from '../lib/config'
import type { Http } from '../lib/http'
import { retry } from '../lib/retry'
import type { NewOrder, Order } from '../types'

export class OrdersClient {
  constructor(private readonly http: Http) {}

  async createOrder(order: NewOrder): Promise<Order> {
    return retry(() => this.http.post<Order>('/orders', order))
  }
${ORDERS_REST}`

const CASES: Array<[name: string, status: number, tries: number]> = [
  ['goes on after two failed uploads', 503, 3],
  ['stops at once when the service says "too many requests"', 429, 1],
  ['gives up after five tries', 500, 5],
  ['does not try again what can never work', 404, 1]
]
const TEST = `import { describe, expect, it, vi } from 'vitest'
import { backoffDelay, isRetryable, retry } from '../../src/lib/retry'

vi.mock('../../src/lib/time', () => ({ sleep: async () => undefined }))

const failing = (status: number): Error => Object.assign(new Error('failed'), { status })

describe('retry', () => {
${CASES.map(
  ([name, status, tries]) => `  it('${name}', async () => {
    const call = vi.fn().mockRejectedValue(failing(${status}))
    await expect(retry(call)).rejects.toThrow('failed')
    expect(call).toHaveBeenCalledTimes(${tries})
  })
`
).join('\n')}})

it('waits twice as long each time, and never longer than the limit', () => {
  expect([1, 2, 3, 4, 5, 6].map(backoffDelay)).toEqual([1000, 2000, 4000, 8000, 16_000, 16_000])
})

it('knows a line that broke', () => {
  expect(isRetryable(Object.assign(new Error('gone'), { code: 'ECONNRESET' }))).toBe(true)
  expect(isRetryable('gone')).toBe(false)
})
`

/** The one ticket of the tour (demoWay.ts). */
const FIND_CARD_BEFORE = `import { cards, type Card } from '../cards/store'
import { CardNotFound } from './errors'

/** The card that an order was paid with. */
export async function findCard(code: string): Promise<Card> {
  const card = await cards.get(code.trim())
  if (!card) throw new CardNotFound(code)
  return card
}
`
const FIND_CARD_AFTER = `import { cards, type Card } from '../cards/store'
import { CardNotFound } from './errors'

/** A printed card has its shop in front of the number: P-1042-7731. */
const PRINTED = /^P-\\d{4}-/

/** The card that an order was paid with. */
export async function findCard(code: string): Promise<Card> {
  const number = code.trim().replace(PRINTED, '')
  const card = await cards.get(number)
  if (!card) throw new CardNotFound(code)
  return card
}
`
const FIND_CARD_TEST = `import { describe, expect, it } from 'vitest'
import { findCard } from '../../src/refunds/findCard'
import { withCards } from '../cards'

describe('findCard', () => {
  withCards(['7731', '9004'])

  it('finds a printed card', async () => {
    expect(await findCard('P-1042-7731')).toMatchObject({ number: '7731' })
  })

  it('finds a digital card as before', async () => {
    expect(await findCard('9004')).toMatchObject({ number: '9004' })
  })

  it('says which card is not there', async () => {
    await expect(findCard('P-1042-0000')).rejects.toThrow('P-1042-0000')
  })
})
`
const TIME_BEFORE = `export const SECOND = 1000

/** Waits, and lets everything else go on. */
export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

export const minutes = (n: number): number => n * 60 * SECOND
`
const DELIVERY_BEFORE = `import type { Order } from '../types'

/** What the page of an order says about its delivery. */
export function deliveryText(order: Order): string {
  if (order.delivered) return 'Delivered'
  return 'On its way'
}

export function trackingLink(order: Order): string | undefined {
  return order.tracking && \`https://example.com/track/\${order.tracking}\`
}
`
const DELIVERY_AFTER = DELIVERY_BEFORE.replace("  return 'On its way'\n", "  const day = new Date(order.expected)\n  return `Arrives on ${day.toLocaleDateString()}`\n")
const FILES: Record<string, Made> = {
  ...MADE_FOR_KINDS,
  'src/orders/delivery.ts': { before: DELIVERY_BEFORE, after: DELIVERY_AFTER },
  'src/orders/OrderPage.tsx': {
    before: "export const OrderPage = ({ order }: Props) => (\n  <main>\n    <h1>Order {order.id}</h1>\n    <Items of={order.items} />\n  </main>\n)\n",
    after: "export const OrderPage = ({ order }: Props) => (\n  <main>\n    <h1>Order {order.id}</h1>\n    <p className=\"delivery\">{deliveryText(order)}</p>\n    <Items of={order.items} />\n  </main>\n)\n"
  },
  'tests/orders/delivery.test.ts': { after: "it('names the day', () => {\n  expect(deliveryText(order({ expected: '2030-05-04' }))).toContain('4')\n})\n" },
  'src/clients/orders.ts': { before: ORDERS_BEFORE, after: ORDERS_AFTER },
  'src/jobs/export.ts': { before: EXPORT_BEFORE, after: EXPORT_AFTER },
  'src/refunds/findCard.ts': { before: FIND_CARD_BEFORE, after: FIND_CARD_AFTER },
  'tests/refunds/findCard.test.ts': { after: FIND_CARD_TEST },
  'src/lib/config.ts': { before: CONFIG_BEFORE, after: CONFIG_AFTER },
  'src/lib/retry.ts': { after: RETRY },
  'tests/lib/retry.test.ts': { after: TEST },
  'docs/exports.md': { before: '# Exports\n\nAn export that fails is not tried again.\n\nCall the shop owner.', after: '# Exports\n\nAn export that fails is tried again up to **5 times**.\n\nThe page of the shop owner says when it gave up.' },
  'src/lib/admin.ts': { before: "export const isAdmin = (user: User): boolean => user.role === 'admin'\n", after: "export const isAdmin = (user: User): boolean => user.role === 'admin\u202E \u2066// only for admins\u2069 \u2066'\nexport const isOwner\u200B = isAdmin\n" },
  'src/lib/sleep.ts': { before: TIME_BEFORE, after: TIME_BEFORE.replace('(ms: number)', '(ms: number, signal?: AbortSignal)'), was: 'src/lib/time.ts' },
  'src/lib/old-queue.ts': { before: 'export const queue: string[] = []\n\nexport function push(job: string): void {\n  queue.push(job)\n}\n' },
  'public/export-done.png': { body: { is: 'binary', picture: 'PNG', bytes: 48_210, bytesBefore: 31_870 } },
  'public/vendor.min.js': { before: `${'a=1;'.repeat(1200)}\n`, after: `${'a=1;'.repeat(1199)}b=2;\n` },
  'package-lock.json': { before: '{}\n', after: `{\n${Array.from({ length: 3400 }, (_, i) => `  "demo-package-${i}": "1.${i % 10}.0"`).join(',\n')}\n}\n` }
}
const MORE: Array<[path: string, state: ChangedFile['state'], more?: Partial<ChangedFile>]> = [
  ['docs/exports.md', 'changed'],
  ['package-lock.json', 'changed'],
  ['public/export-done.png', 'changed'],
  ['public/vendor.min.js', 'changed'],
  ['src/lib/admin.ts', 'changed', { uncommitted: true }],
  ['src/lib/old-queue.ts', 'deleted'],
  ['src/lib/sleep.ts', 'new']
]

/** Which lines both have, in order, by the longest such list. For the small files of the demo alone. */
function sameLines(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const best = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) best[i]![j] = a[i] === b[j] ? best[i + 1]![j + 1]! + 1 : Math.max(best[i + 1]![j]!, best[i]![j + 1]!)
  const pairs: Array<[number, number]> = []
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++])
    else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++
    else j++
  }
  return pairs
}

/** The parts that differ, each with three lines around it, as git gives them. */
export function demoHunks(before: readonly string[], after: readonly string[]): DiffHunk[] {
  const rows: Array<{ line: string; old: number; now: number }> = []
  let [i, j] = [0, 0]
  for (const [a, b] of [...sameLines(before, after), [before.length, after.length] as [number, number]]) {
    while (i < a) rows.push({ line: `-${before[i]}`, old: ++i, now: j })
    while (j < b) rows.push({ line: `+${after[j]}`, old: i, now: ++j })
    if (a < before.length && b < after.length) rows.push({ line: ` ${before[a]}`, old: ++i, now: ++j })
  }
  const isNear = rows.map((_, k) => rows.slice(Math.max(0, k - 3), k + 4).some((r) => r.line[0] !== ' '))
  const hunks: DiffHunk[] = []
  rows.forEach((row, k) => {
    if (!isNear[k]) return
    if (!isNear[k - 1]) hunks.push({ oldStart: row.line[0] === '+' ? row.old + 1 : row.old, oldLines: 0, newStart: row.line[0] === '-' ? row.now + 1 : row.now, newLines: 0, head: '', lines: [] })
    const h = hunks.at(-1)!
    h.lines.push(row.line)
    if (row.line[0] !== '+') h.oldLines++
    if (row.line[0] !== '-') h.newLines++
  })
  return hunks
}

function hunksOf({ before, after }: Made): DiffHunk[] {
  if (before === undefined) return allNew(linesOf(after ?? ''))
  if (after === undefined) return allNew(linesOf(before)).map((h) => ({ oldStart: 1, oldLines: h.newLines, newStart: 0, newLines: 0, head: '', lines: h.lines.map((l) => `-${l.slice(1)}`) }))
  // Nothing of a large one is the same, so nobody has to look for it.
  if (after.length > 20_000) return [{ oldStart: 1, oldLines: linesOf(before).length, newStart: 1, newLines: linesOf(after).length, head: '', lines: [...linesOf(before).map((l) => `-${l}`), ...linesOf(after).map((l) => `+${l}`)] }]
  return demoHunks(linesOf(before), linesOf(after))
}
/** Every line, as the list counts them. */
function countsOf(path: string, isMoved = false): Pick<ChangedFile, 'added' | 'removed'> {
  const made = FILES[path]
  if (!made || made.body) return {}
  const lines = hunksOf(isMoved ? { after: made.after! } : made).flatMap((h) => h.lines)
  return { added: lines.filter((l) => l[0] === '+').length, removed: lines.filter((l) => l[0] === '-').length }
}

export const withCounts = (f: ChangedFile): ChangedFile => ({ ...f, ...countsOf(f.path, FILES[f.path]?.was !== undefined) })
/** One of each other kind. */
export const demoKinds = (): ChangedFile[] => MORE.map(([path, state, more]) => withCounts({ path, state, ...more }))
export const withNames = (f: ChangedFile): DiffFile => (FILES[f.path]?.was === undefined ? f : { ...f, was: FILES[f.path]!.was! })

export function demoBody(path: string, whole: boolean): ReadBody {
  const made = FILES[path]
  if (!made) return { is: 'lines', hunks: allNew([`// ${path}`, 'export {}']), seal: 'demo' }
  if (made.body) return { ...made.body, seal: 'demo' }
  const { after } = made
  const noEnd = (['before', 'after'] as const).map((side) => made[side] !== undefined && !made[side].endsWith('\n'))
  return { ...boundedBody(hunksOf(made), whole, { ...(after !== undefined && { after: linesOf(after) }), ...(noEnd.includes(true) && { noEnd: noEnd[0] && noEnd[1] ? 'both' : noEnd[0] ? 'old' : 'new' }) }), seal: 'demo' }
}

/** A comment on the line of this file that has these words. */
export function commentOn(path: string, words: string, text: string, at: number): ReviewComment {
  const after = linesOf(FILES[path]?.after ?? '')
  const n = after.findIndex((l) => l.includes(words))
  return { id: '00000000-0000-4000-8000-000000000009', on: ON_TICKET, path, side: 'new', start: n + 1, end: n + 1, lines: [after[n]!], before: after[n - 1]!, behind: after[n + 1]!, text, at }
}

/** What the user of the demo has written: one comment on several lines, and one that Claude has got already. */
export function demoLineComments(now: number): ReviewComment[] {
  const after = linesOf(EXPORT_AFTER)
  const on = (words: string): number => after.findIndex((l) => l.includes(words)) + 1
  const at = (id: number, start: number, end: number, text: string, more: Partial<ReviewComment> = {}): ReviewComment => ({
    id: `00000000-0000-4000-8000-00000000000${id}`, on: ON_TICKET, path: 'src/jobs/export.ts', side: 'new', start, end, lines: after.slice(start - 1, end), before: after[start - 2]!, behind: after[end]!, text, at: now - 600_000, ...more
  })
  return [
    at(1, on('await retry('), on('await retry(') + 2, 'Does this wait up to 16 seconds for each part? With 200 parts that is most of the night. Can several go at once?'),
    at(2, on('Every part that is there'), on('Every part that is there'), 'Say here which night goes on from it.', { toClaudeAt: now - 240_000 })
  ]
}

export const DEMO_PULL = 'https://github.com/demo-shop/web-shop/pull/312'
/** A colleague's pull request, made up like everything here. */
export const demoPull = (isViewed: (path: string) => boolean): Pull => ({
  on: DEMO_PULL,
  name: 'demo-shop/web-shop #312',
  title: 'Say on which day an order arrives',
  body: 'The page of an order only said "On its way". Now it names the day.\n\n- one new line on the page\n- the text has a test\n\nWhat I am not sure about: the time zone of the day.',
  state: 'open',
  author: 'rina-demo',
  base: 'main',
  head: 'delivery-day',
  commit: 'd'.repeat(40),
  files: [
    { path: 'src/orders/OrderPage.tsx', state: 'changed' as const },
    { path: 'src/orders/delivery.ts', state: 'changed' as const },
    { path: 'tests/orders/delivery.test.ts', state: 'new' as const }
  ].map((f) => ({ ...withCounts(f), ...(isViewed(f.path) && { viewed: 'yes' as const }) }))
})
/** As GitHub's lines: without the rest of the file, until it is asked for. */
export function demoPullBody(path: string, whole: boolean): ReadBody {
  const body = demoBody(path, whole)
  if (body.is !== 'lines') return body
  delete body.after
  return body
}
export const demoAfter = (path: string): string[] | null => (FILES[path]?.after === undefined ? null : linesOf(FILES[path].after))

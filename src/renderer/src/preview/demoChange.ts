// What the ticket of the demo's story changed, and what that affects: the files, a small code graph around them, and Claude's words.
// `?change=` on the preview page gives other cases: a number of changed files, also with a number of files that rely on them
// ("40x1000"), "nograph" (no language that the app knows), "making" (the code is read for the first time), "unlooked" (Claude has not checked what is affected), "nostory" (nor told the story),
// "same" (nothing works differently), "kinds" (one file of each kind, for the Changes tab: demoLines.ts), "long" (as many steps as there can be, with long words, and a text with markup in it).
import { changeImpact, type ChangedFile } from '@shared/changeImpact'
import type { ChangedRange, CodeGraph } from '@shared/codeGraph'
import type { ChangeResult } from '@shared/ipc'
import { MAX_SIDE_STEPS, type AffectedPlace, type ChangeStory, type FileChange, type StoryStep, type TicketSummary } from '@shared/summary'
import { demoKinds, withCounts } from './demoLines'
import { EXAMPLE_FILE, EXAMPLE_STORY } from '../dashboard/change/exampleStory'

const SIZE = /^(\d{1,4})(?:x(\d{1,5}))?$/
export const isDemoChange = (s: string | null): s is string => s !== null && (SIZE.test(s) || ['nograph', 'making', 'unlooked', 'nostory', 'same', 'long', 'kinds'].includes(s))

const DEMO_FILES: ChangedFile[] = [
  { path: 'src/clients/orders.ts', state: 'changed' },
  { path: 'src/jobs/export.ts', state: 'changed' },
  { path: 'src/lib/config.ts', state: 'changed', uncommitted: true },
  { path: 'src/lib/retry.ts', state: 'new' },
  { path: 'tests/lib/retry.test.ts', state: 'new', uncommitted: true, untracked: true }
]
const filesOf = (scene: string | undefined): ChangedFile[] => [...DEMO_FILES.map(withCounts), ...(scene === 'kinds' ? demoKinds() : [])].sort((a, b) => (a.path < b.path ? -1 : 1))

/** The lines behind them, as the graph knows them. */
export const DEMO_CHANGED: ChangedRange[] = [
  { file: 'src/lib/retry.ts', start: 1, end: 28 },
  { file: 'src/lib/retry.ts', start: 48, end: 52 },
  { file: 'src/jobs/export.ts', start: 42, end: 55 },
  { file: 'src/clients/orders.ts', start: 16, end: 20 },
  { file: 'src/lib/config.ts', start: 2, end: 5 }
]

export const DEMO_FILE_WORDS: FileChange[] = [
  { file: 'src/lib/retry.ts', what: 'New helper that tries a call up to 5 times, and waits 1 to 16 seconds in between.', why: 'One hiccup of the storage should not lose a night of data.', sideEffects: 'It stops at once when a service says "too many requests".' },
  { file: 'src/jobs/export.ts', what: 'The upload of each part goes through the new helper.', why: 'This is the call that failed at night.', sideEffects: 'An export that fails for good says so after up to 30 seconds.' },
  { file: 'src/clients/orders.ts', what: 'Uses the shared helper, and its own older copy is gone.' }
]

export const DEMO_AFFECTED: AffectedPlace[] = [
  {
    place: 'Nightly export',
    effect: 'changes',
    what: 'A failed upload is tried again, up to 5 times, so one short outage no longer costs the whole night.',
    from: 'src/jobs/export.ts',
    file: 'src/jobs/schedule.ts',
    line: 8,
    evidence: 'The test "goes on after two failed uploads" in tests/jobs/export.test.ts passes.'
  },
  {
    place: 'Export button for shop owners',
    effect: 'changes',
    what: 'When the storage is down, the page waits up to 30 seconds before it says that the export failed.',
    from: 'src/jobs/export.ts',
    file: 'src/api/exports.ts',
    line: 20,
    evidence: 'src/api/exports.ts waits for the job, and has no time limit of its own.'
  },
  {
    place: 'Payment webhooks',
    effect: 'unclear',
    what: 'They share the rule for what is tried again. Whether the payment provider ever answers "too many requests" cannot be seen from here.',
    from: 'src/lib/retry.ts',
    file: 'src/webhooks/payments.ts',
    line: 10,
    evidence: 'Read the handler. No test covers that answer.'
  },
  {
    place: 'Checkout',
    effect: 'safe',
    what: 'Orders were tried again before, just as often and with the same pauses.',
    from: 'src/clients/orders.ts',
    file: 'src/api/checkout.ts',
    line: 9,
    evidence: 'Compared both helpers line by line, and all 22 checkout tests pass.'
  },
  { place: 'Exports from before', effect: 'safe', what: 'No stored file and no table changes, so nothing has to run again.', evidence: 'Searched for migrations and for the names of the tables.' }
]

/** As many steps as Claude's tool lets through, on each side. */
const LONG_SIDES = (['both', 'before', 'after'] as const).flatMap((side) => Array<StoryStep['side']>(MAX_SIDE_STEPS[side]).fill(side))
const LONG_KINDS: StoryStep['kind'][] = ['start', 'service', 'data', 'person', 'check', 'wait', 'again', 'message', 'stop', 'lost', 'done', 'other']
const LONG_STORY: ChangeStory = {
  headline: 'Die Datenschutzgrundverordnungsprüfung wartet jetzt, bis der Zahlungsdienstleister <b>wirklich</b> geantwortet hat',
  scenes: [
    {
      when: 'Der Zahlungsdienstleister antwortet nicht',
      steps: LONG_SIDES.map((side, i): StoryStep => ({ side, kind: LONG_KINDS[i % LONG_KINDS.length]!, text: i % 2 ? 'Geschwindigkeitsbegrenzung wird überprüft und gespeichert' : `<i>Schritt ${i + 1}</i> läuft`, ...(i > 9 && { file: EXAMPLE_FILE }) }))
    },
    { when: 'Alles auf einmal', steps: LONG_SIDES.filter((side) => side !== 'before').map((side, i): StoryStep => ({ side, kind: LONG_KINDS[i]!, text: `Schritt ${i + 1} von zehn`, ...(i === 9 && { outcome: 'bad' }) })) }
  ]
}

/** A small made-up code graph around the story of SHOP-214: a new retry helper and what depends on it. */
export function demoCodeGraph(): CodeGraph {
  const nodes: CodeGraph['nodes'] = []
  const edges: CodeGraph['edges'] = []
  const fn = (id: string, file: string, line: number, label = `${id}()`): void => void nodes.push({ id, label, file, line })
  const call = (source: string, target: string, relation = 'calls'): void => void edges.push({ source, target, relation })
  fn('retry', 'src/lib/retry.ts', 1)
  fn('backoffDelay', 'src/lib/retry.ts', 30)
  fn('isRetryable', 'src/lib/retry.ts', 48)
  fn('uploadChunk', 'src/lib/storage.ts', 12)
  fn('runExport', 'src/jobs/export.ts', 40)
  fn('nightlyExport', 'src/jobs/schedule.ts', 8)
  fn('exportOnDemand', 'src/api/exports.ts', 20)
  fn('OrdersClient', 'src/clients/orders.ts', 8, 'OrdersClient')
  fn('createOrder', 'src/clients/orders.ts', 15, '.createOrder()')
  fn('listOrders', 'src/clients/orders.ts', 40, '.listOrders()')
  fn('syncOrders', 'src/jobs/orders-sync.ts', 6)
  fn('checkoutRoute', 'src/api/checkout.ts', 9)
  fn('config', 'src/lib/config.ts', 1, 'RETRY_LIMITS')
  fn('sleep', 'src/lib/time.ts', 4)
  call('OrdersClient', 'createOrder', 'method')
  call('OrdersClient', 'listOrders', 'method')
  call('runExport', 'retry')
  call('createOrder', 'retry')
  call('nightlyExport', 'runExport')
  call('exportOnDemand', 'runExport')
  call('syncOrders', 'createOrder')
  call('checkoutRoute', 'createOrder')
  call('runExport', 'uploadChunk')
  call('retry', 'backoffDelay')
  call('retry', 'isRetryable')
  call('retry', 'config', 'uses')
  call('backoffDelay', 'sleep')
  // Many ask the same question: most of them fold into one bubble of Every function, and into two folders of Story.
  const asks: Array<[file: string, names: string[]]> = [
    ['src/webhooks/payments.ts', ['paymentReceived', 'paymentFailed', 'paymentDisputed']],
    ['src/webhooks/refunds.ts', ['refundCreated', 'refundFailed', 'refundAsked']],
    ['src/webhooks/shipping.ts', ['parcelSent', 'parcelLost', 'parcelBack']],
    ['src/webhooks/stock.ts', ['stockLow', 'stockBack']],
    ['src/mail/newsletter.ts', ['sendNewsletter']],
    ['src/mail/receipts.ts', ['sendReceipt', 'sendAgain']]
  ]
  const use = (name: string, file: string, line: number, uses: string, relation?: string): void => {
    fn(name, file, line)
    call(name, uses, relation)
  }
  for (const [file, names] of asks) names.forEach((name, i) => use(name, file, 10 + 14 * i, 'isRetryable'))
  // These use the client for its list alone.
  for (const [name, file] of [['ordersPage', 'src/admin/orders-page.ts'], ['monthlyReport', 'src/admin/report.ts']] as const) {
    use(name, file, 12, 'OrdersClient', 'uses')
    call(name, 'listOrders')
  }
  const others: Array<[name: string, file: string, uses: string]> = [
    ['exportTests', 'tests/jobs/export.test.ts', 'runExport'],
    ['ordersTests', 'tests/clients/orders.test.ts', 'createOrder'],
    ['webhookTests', 'tests/webhooks/webhooks.test.ts', 'isRetryable'],
    // One step further.
    ['startJobs', 'src/server/jobs.ts', 'nightlyExport'],
    ['routes', 'src/server/routes.ts', 'checkoutRoute'],
    ['events', 'src/server/events.ts', 'paymentReceived'],
    ['cli', 'src/cli/run.ts', 'syncOrders']
  ]
  for (const [name, file, uses] of others) use(name, file, 5, uses)
  return { nodes, edges, builtAtCommit: '3f9c2ab71d0e5a64', source: { dir: '/demo/web-shop', path: '/demo/web-shop', stamp: 'demo' } }
}

const FOLDERS = ['src/api', 'src/jobs', 'src/mail', 'src/webhooks', 'src/admin/pages', 'src/admin/reports', 'packages/checkout/src', 'packages/search/src', 'lib', 'src/clients']
const NAMES = ['orders', 'prices', 'stock', 'refunds', 'parcels', 'coupons', 'reviews', 'invoices', 'returns', 'gifts', 'baskets', 'taxes']
const made = (i: number, ending = '.ts'): string => `${FOLDERS[i % FOLDERS.length]}/${NAMES[Math.floor(i / FOLDERS.length) % NAMES.length]}${i >= FOLDERS.length * NAMES.length ? `-${Math.floor(i / (FOLDERS.length * NAMES.length)) + 1}` : ''}${ending}`

/** So many changed files, and so many that rely on them, every tenth of those a test. */
function sized(changed: number, using: number): { files: ChangedFile[]; code: CodeGraph; ranges: ChangedRange[] } {
  const files = Array.from({ length: changed }, (_, i): ChangedFile => ({ path: made(i), state: i % 9 === 4 ? 'new' : i % 13 === 7 ? 'deleted' : 'changed', added: (i * 7) % 60, removed: (i * 5) % 40 }))
  const users = Array.from({ length: using }, (_, i) => (i % 10 === 9 ? made(changed + i, '.test.ts') : made(changed + i)))
  const nodes = [...files.map((f) => f.path), ...users].map((file, i) => ({ id: `n${i}`, label: `${NAMES[i % NAMES.length]}${i}()`, file, line: 1 }))
  const edges = changed === 0 ? [] : users.map((_, i) => ({ source: `n${changed + i}`, target: `n${i % changed}`, relation: 'calls' }))
  return { files, code: { ...demoCodeGraph(), nodes, edges }, ranges: files.map((f) => ({ file: f.path, start: 1, end: 1 })) }
}

export function demoChange(scene: string | undefined, repo: string): ChangeResult {
  const size = SIZE.exec(scene ?? '')
  const { files, code, ranges } = size ? sized(Number(size[1]), Number(size[2] ?? 12)) : { files: filesOf(scene), code: demoCodeGraph(), ranges: DEMO_CHANGED }
  const impact = changeImpact(code, ranges, files.map((f) => f.path))
  return {
    kind: 'ok',
    files,
    ...(files.length === 0 && { sameAs: 'main' }),
    repo,
    graph: scene === 'nograph' ? { kind: 'none' } : scene === 'making' ? { kind: 'making' } : { kind: 'ok', impact }
  }
}

/** What Claude says in that case. */
export function demoWords(scene: string | undefined): Pick<TicketSummary, 'changes' | 'affected' | 'story'> {
  const size = SIZE.exec(scene ?? '')
  if (!size) {
    const story = scene === 'long' ? LONG_STORY : scene === 'same' ? { headline: 'The same code, in fewer files', scenes: [] } : EXAMPLE_STORY
    return { changes: DEMO_FILE_WORDS, ...(scene !== 'unlooked' && { affected: DEMO_AFFECTED }), ...(scene !== 'unlooked' && scene !== 'nostory' && { story }) }
  }
  const { files } = sized(Number(size[1]), 0)
  if (files.length === 0) return { affected: [] }
  const places = files.length > 100 ? 40 : Math.min(5, files.length)
  return {
    story: EXAMPLE_STORY,
    changes: files.slice(0, files.length > 100 ? 50 : 3).map((f, i) => ({ file: f.path, what: DEMO_FILE_WORDS[i % 3]!.what })),
    affected: Array.from({ length: places }, (_, i) => ({ ...DEMO_AFFECTED[i % 4]!, place: `${DEMO_AFFECTED[i % 4]!.place}${i > 3 ? ` ${Math.floor(i / 4) + 1}` : ''}`, from: files[i % files.length]!.path, file: undefined, line: undefined }))
  }
}

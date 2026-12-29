// Two boards of the preview that tell of no service: a release of servers, and a page on a phone. All made up, each with the files that it is about, as the page
// asks git for them.
import type { Board, BoardNeighbour, BoardValue } from '@shared/board'
import type { ChangedFile } from '@shared/changeImpact'
import type { Made } from './demoLines'

const DEPLOY = 'deploy/checkout/deployment.yaml'
const TABLE = 'src/orders/OrderTable.tsx'
const NARROW = 'src/lib/useNarrow.ts'
const TABLE_TEST = 'tests/orders/OrderTable.test.tsx'

const DEPLOY_BEFORE = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: checkout
spec:
  replicas: 4
  strategy:
    rollingUpdate:
      maxSurge: 1
      maxUnavailable: 2
  selector:
    matchLabels: { app: checkout }
  template:
    metadata:
      labels: { app: checkout }
    spec:
      terminationGracePeriodSeconds: 0
      containers:
        - name: checkout
          image: registry.example.com/checkout:stable
          ports:
            - containerPort: 8080
`
const DEPLOY_AFTER = DEPLOY_BEFORE.replace('maxUnavailable: 2', 'maxUnavailable: 0')
  .replace('      terminationGracePeriodSeconds: 0\n', '      # Longer than the slowest payment of the last month.\n      terminationGracePeriodSeconds: 60\n')
  .replace('checkout:stable\n', "checkout:stable\n          lifecycle:\n            preStop:\n              exec:\n                # So long the load balancer needs to hear of it.\n                command: ['sleep', '8']\n")

const TABLE_BEFORE = `import type { Order } from '../types'

const HEADS = ['Number', 'Date', 'Items', 'Price', 'Paid', 'Sent', 'Track', 'Invoice']

export function OrderTable({ orders }: { orders: Order[] }) {
  return (
    <table className="orders">
      <thead>
        <tr>{HEADS.map((h) => <th key={h}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {orders.map((o) => <OrderRow key={o.id} order={o} />)}
      </tbody>
    </table>
  )
}

function OrderRow({ order }: { order: Order }) {
  return <tr>{valuesOf(order).map((v, i) => <td key={HEADS[i]}>{v}</td>)}</tr>
}
`
const TABLE_AFTER = `import { useNarrow } from '../lib/useNarrow'
${TABLE_BEFORE.replace('  return (\n    <table', '  if (useNarrow(600)) return <ul className="order-cards">{orders.map((o) => <OrderCard key={o.id} order={o} />)}</ul>\n  return (\n    <table')}
/** Each value with its name, as the heads are far away on a phone. */
function OrderCard({ order }: { order: Order }) {
  return (
    <li>
      <dl>
        {valuesOf(order).map((v, i) => <div key={HEADS[i]}><dt>{HEADS[i]}</dt><dd>{v}</dd></div>)}
      </dl>
    </li>
  )
}
`
export const MADE_FOR_KINDS: Record<string, Made> = {
  [DEPLOY]: { before: DEPLOY_BEFORE, after: DEPLOY_AFTER },
  'docs/releases.md': { before: '# Releases\n\nOnly between 22:00 and 05:00.\n', after: '# Releases\n\nAt any hour. A release takes a minute longer than before.\n' },
  [TABLE]: { before: TABLE_BEFORE, after: TABLE_AFTER },
  'src/orders/orders.css': { before: '.orders {\n  min-width: 960px;\n}\n', after: '.orders {\n  min-width: 960px;\n}\n.order-cards li {\n  padding: 12px 0;\n  border-bottom: 1px solid var(--line);\n}\n' },
  [NARROW]: {
    after:
      "import { useSyncExternalStore } from 'react'\n\n/** Whether the page is narrower than this, now and after each turn of a phone. */\nexport function useNarrow(width: number): boolean {\n  const query = window.matchMedia(`(max-width: ${width}px)`)\n  return useSyncExternalStore(\n    (told) => (query.addEventListener('change', told), () => query.removeEventListener('change', told)),\n    () => query.matches\n  )\n}\n"
  },
  [TABLE_TEST]: { after: "it('has all eight values on a phone', () => {\n  show(390)\n  expect(screen.getAllByRole('definition')).toHaveLength(8)\n})\n\nit('stays a table on a wide page', () => {\n  show(1200)\n  expect(screen.getByRole('table')).toBeTruthy()\n})\n" }
}
const FILES: Record<string, Array<[path: string, state: ChangedFile['state']]>> = {
  infrastructure: [[DEPLOY, 'changed'], ['docs/releases.md', 'changed']],
  screen: [[NARROW, 'new'], [TABLE, 'changed'], ['src/orders/orders.css', 'changed'], [TABLE_TEST, 'new']]
}
/** The change that a board of this name tells of, where it is not that of the export. */
export const filesOfBoard = (board: string | undefined): ChangedFile[] | undefined => FILES[board ?? '']?.map(([path, state]) => ({ path, state }))

const was = (name: string, before: string, now: string, fails = false): BoardValue => ({ name, before, now, ...(fails && { fails: true }) })
const same = (name: string, value: string): BoardValue => ({ name, before: value, now: value })
const neighbour = (over: Partial<BoardNeighbour> & Pick<BoardNeighbour, 'name' | 'kind'>): BoardNeighbour => ({ in: [], out: [], wrong: [], ...over })

export const INFRASTRUCTURE: Board = {
  headline: 'A release no longer cuts off a payment',
  services: [
    {
      name: 'Checkout rollout',
      does: 'Puts a new version on the four checkout servers',
      kind: 'program',
      file: DEPLOY,
      before: [{ text: 'Ends an old one at once, with whatever it is doing', mark: 'fails' }],
      now: [{ text: 'Starts a new server', file: DEPLOY, line: 9 }, { text: 'Takes an old one out of the line', mark: 'new', file: DEPLOY, line: 26 }, { text: 'Waits until its payments are done, 60 seconds at most', mark: 'new', file: DEPLOY, line: 18 }],
      facts: [was('Servers away at once', '2 of 4', 'none'), was('Time to finish', '0 s', '60 s', true), was('Pause before the end', 'none', '8 s'), same('Servers', '4')],
      calledBy: [neighbour({ name: 'Pipeline', kind: 'clock', out: [was('took', '1 min', '2 min')] })],
      calls: [neighbour({ name: 'Load balancer', kind: 'program', out: [was('new orders', 'until the end', 'none', true)] })],
      story: {
        start: { text: 'A release at noon replaces the four checkout servers. One of them is busy with:', chips: [{ text: '38 open payments', real: 'POST /pay' }], note: 'A payment takes 3 seconds, and up to 40 when a bank asks back.' },
        before: { who: 'Checkout rollout', text: 'Ends the old server at once', key: 'at once', note: 'The cluster ends a server as soon as a new one runs. Nothing told it that one can be busy.', real: 'Killing container checkout', drops: [0] },
        now: { who: 'Checkout rollout', text: 'Waits until its payments are done', key: 'until its payments are done', note: 'It gets no new orders after 8 seconds, and has 60 to finish those that it has.', file: DEPLOY, line: 18, keeps: [0] },
        columns: [
          { who: 'The buyer', before: { text: '“Payment failed”', note: 'The card may be charged all the same. Some paid twice.', real: '502 Bad Gateway', is: 'bad' }, now: { text: 'The order is confirmed', note: 'Nobody notices that there was a release.', real: '201 Created', is: 'good' } },
          { who: 'Whoever releases', verb: 'gets', before: { text: '38 errors in a minute', note: 'So releases waited for the night, and urgent fixes with them.', is: 'bad' }, now: { text: 'A release at any hour', note: 'It takes a minute longer, as each server ends by itself.', real: '4 of 4 updated', is: 'good' } }
        ],
        size: { text: '4 releases in May cost 151 payments.', key: '151 payments', from: 'the list in the ticket' },
        risk: { text: 'A payment that takes longer than 60 seconds is still cut off:', example: 'a bank that asks back by phone', test: 'none' },
        other: { when: 'a server hangs', text: 'It is ended after 60 seconds, and the release goes on.' },
        stays: 'How many servers there are, and what they cost.',
        know: { text: 'The load balancer looks every 5 seconds. A pause that is shorter loses orders again.', by: 'code' },
        whyHere: 'The cluster takes its time to end a server from here',
        explains: [
          { file: DEPLOY, line: 18, text: 'so long a server may go on after it was told to end.' },
          { file: DEPLOY, line: 26, text: 'the pause in which the load balancer hears of it.' },
          { file: DEPLOY, line: 10, text: 'no server goes before a new one has taken its place.' }
        ],
        tests: []
      }
    }
  ],
  cases: [
    { when: 'A release while somebody pays', before: 'The payment fails', now: 'It ends well', was: 'bad', is: 'good', often: '151', test: 'none' },
    { when: 'A payment takes longer than 60 seconds', before: 'It fails', now: 'It still fails', isRisk: true, test: 'none' },
    { when: 'A release while nobody pays', before: 'Nobody notices' }
  ],
  oftenIn: 'in May'
}

export const SCREEN: Board = {
  headline: 'The orders can be read on a phone',
  services: [
    {
      name: 'Order page',
      does: 'Lists the orders of a shop',
      kind: 'service',
      file: TABLE,
      before: [{ text: 'Cuts off what is wider than the page', mark: 'fails' }],
      now: [{ text: 'Looks how wide the page is', mark: 'new', file: TABLE, line: 7 }, { text: 'Draws a table, or a card for each order', mark: 'new', file: TABLE, line: 25 }],
      facts: [],
      calledBy: [neighbour({ name: 'Phone', kind: 'person', in: [same('width', '390')], out: [was('values', '3 of 8', '8 of 8', true), was('scrollX', '570', '0', true)] })],
      calls: [neighbour({ name: 'Orders', kind: 'store', in: [], out: [same('orders', '25')] })],
      story: {
        start: { text: 'Somebody opens the orders on a phone, 390 points wide:', chips: [{ text: 'Order 10482, 8 values', real: 'OrderTable' }], note: 'Every third visit to this page is from a phone.' },
        before: { who: 'Order page', text: 'Shows a table and cuts off five columns', key: 'cuts off five columns', note: 'The table is 960 points wide everywhere, and the page hides what does not fit.', real: 'min-width: 960px' },
        now: { who: 'Order page', text: 'Shows each order as a card', key: 'as a card', note: 'Under 600 points the same values stand one below the other, each with its name.', file: TABLE, line: 25 },
        columns: [
          { who: 'The shop owner', before: { text: 'Number, date and items', note: 'Price and state are outside of the page, and nothing says that there is more.', is: 'bad' }, now: { text: 'All eight values', keeps: [0], note: 'Also “Track” and “Invoice”, which only a computer had until now.', is: 'good' } },
          { who: 'A screen reader', verb: 'reads', before: { text: '“129, yes, no”', note: 'Without the heads nobody knows what is paid and what is sent.', real: '<td>', is: 'bad' }, now: { text: '“Price 129, Paid yes”', note: 'Each value has its name beside it.', real: '<dt>Price</dt>', is: 'good' } }
        ],
        risk: { text: 'With 200 orders the page is as long as 60 screens, as nothing folds:', example: 'a shop in December', test: 'none' },
        other: { when: 'the phone is turned', text: 'Over 600 points it is the table again, at the same order.' },
        stays: 'The table on a computer, what can be sorted, and the links.',
        whyHere: 'Both forms take the same values, so none can be forgotten in one of them',
        explains: [
          { file: TABLE, line: 7, text: 'asks for the width, and goes the other way when it is narrow.' },
          { file: TABLE, line: 25, text: 'one order as a list of names and values.' },
          { file: NARROW, line: 4, text: 'hears of it when a phone is turned.' }
        ],
        tests: [
          { says: 'All eight values are there on a phone', file: TABLE_TEST, line: 1 },
          { says: 'A wide page has the table', file: TABLE_TEST, line: 6 }
        ],
        path: {
          steps: [
            { name: 'OrderTable', file: TABLE, line: 6, to: 18, isChanged: true, before: 'ran', now: 'ran', was: 'Always a table.', is: 'Looks at the width first.' },
            { name: 'useNarrow', file: NARROW, line: 4, to: 10, isChanged: true, before: 'absent', now: 'ran', says: 'Knows whether the page is narrower than 600 points.' },
            { name: 'OrderCard', file: TABLE, line: 25, to: 33, isChanged: true, before: 'absent', now: 'ran', says: 'Draws one order as a list.' },
            { name: 'OrderRow', file: TABLE, line: 20, to: 22, before: 'ran', now: 'skipped', says: 'Draws one order as a line of the table, on a wide page alone.' }
          ],
          tested: { from: 0, to: 2, says: 'The width of the page is a stand-in.' }
        }
      }
    }
  ],
  cases: [
    { when: 'A phone, held upright', before: 'Three of eight values', now: 'All eight', was: 'bad', is: 'good', test: { file: TABLE_TEST, line: 1 } },
    { when: 'A shop with 200 orders on a phone', now: 'A very long page', isRisk: true, test: 'none' },
    { when: 'A computer', before: 'A table', test: { file: TABLE_TEST, line: 6 } }
  ]
}

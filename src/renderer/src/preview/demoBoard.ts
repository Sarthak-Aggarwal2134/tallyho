// The service board of the demo's story. `?board=` on the preview page gives the other cases: "none" (not drawn yet), "drawing" (the first one is on its
// way), "again" (an old one, and another on its way), "old", "takenback" (its change is not there any more), "unsure" (nobody can tell whether the code has changed), "failed", "failedagain" (an old one
// is there), "nothing" (nobody would notice the change), "cannot", "unreadable", "error" (main gives no answer), "two" (two services, with a line that is
// new and one that is gone), "alone" (no neighbour), "usual" (as large as a real one: a caller, six steps, three that it calls), "full" (as many of
// everything as the form lets through, in words of a usual length), "strict" (more than that, for the measure of the picture: five values each way,
// names of 40 characters without a space, steps of 90), "new" (the story of something that was not there), "faster" (of something that only takes less
// time), "most" (a story with every limit reached), "before-stories" (a board of before there were any), "worst" (as much as the form lets through, with each word as long as it may be, and Arabic).
import { BOARD_CHARS, BOARD_LIMITS, STORY_CHARS, STORY_LIMITS, type Board, type BoardStory, type BoardApi, type BoardNeighbour, type BoardService, type BoardState, type BoardValue } from '@shared/board'
import { EXAMPLE_BOARD } from '../dashboard/board/exampleBoard'
import { exampleStep } from '../dashboard/board/exampleSteps'
import { INFRASTRUCTURE, SCREEN } from './demoKindsOfChange'
import { REAL_LENGTHS } from './demoLengths'

export const DEMO_BOARDS = ['none', 'drawing', 'again', 'old', 'takenback', 'unsure', 'failed', 'failedagain', 'nothing', 'cannot', 'unreadable', 'error', 'two', 'alone', 'usual', 'full', 'strict', 'worst', 'new', 'faster', 'infrastructure', 'screen', 'lengths', 'most', 'before-stories']

const same = (name: string, type: string, value: string): BoardValue => ({ name, type, before: value, now: value })

/** As Claude draws one alone: long names, a line that is new as a whole, a value that goes, one without an example. */
const TWO: Board = {
  headline: 'Closing a shop runs its own clean-up first, and nobody can order there meanwhile',
  services: [
    {
      name: 'Shop closing',
      does: "Takes a shop's pages away when somebody presses Close",
      situation: 'the clean-up script fails',
      kind: 'service',
      file: 'src/shops/close.ts',
      line: 20,
      before: [],
      now: [
        { text: 'Marks the shop as being closed, and refuses a second Close of it', mark: 'new', file: 'src/shops/close.ts', line: 77 },
        { text: 'Refuses while an order is being paid there', file: 'src/shops/close.ts', line: 79 },
        { text: 'Checks that no open order would be lost', file: 'src/shops/close.ts', line: 53 },
        { text: 'Runs the clean-up script of the shop; when it fails, the shop stays open', mark: 'new', file: 'src/shops/close.ts', line: 59 },
        { text: 'Looks again for orders, as the script can take minutes', mark: 'new', file: 'src/shops/close.ts', line: 87 },
        { text: 'Takes the pages away, and notes that on the shop', file: 'src/shops/close.ts', line: 89 }
      ],
      facts: [{ name: 'Runs', before: 'when somebody confirms Close', now: 'when somebody confirms Close' }, { name: 'Pages kept', before: 'for a day', now: 'for a week' }, { name: 'Time limit', now: '10 minutes for the script' }, { name: 'Output kept', now: 'the last 2,000 characters, when it fails' }],
      calledBy: [
        {
          name: 'Owner in Settings',
          does: 'Presses Close beside a shop and confirms it',
          kind: 'person',
          how: 'shops.close(shop, said, withoutScript)',
          howBefore: 'shops.close(shop, said)',
          in: [same('shop', 'text', 'tea-and-more'), { name: 'Open orders the owner knows of', type: 'one word, maybe' }, { name: 'withoutScript', type: 'yes or nothing', now: 'true' }],
          out: [{ name: 'ok', type: 'yes or no', before: 'true', now: 'false' }, { name: 'reason', type: 'text', now: 'your clean-up script failed' }, { name: 'printed', type: 'text', now: 'no such table' }],
          sample: 'test',
          wrong: ['When the script fails, nothing is closed, and the page says why.'],
          file: 'src/pages/Settings.tsx',
          line: 287
        },
        {
          name: 'Order service',
          does: 'Takes the orders of all shops',
          kind: 'service',
          mark: 'new',
          how: 'mustNotBeClosing(shop)',
          in: [{ name: 'shop', type: 'text', now: 'tea-and-more' }],
          out: [{ name: 'Error', type: 'text', now: 'is being closed. Wait until that is over, then try again.' }],
          sample: 'test',
          wrong: [],
          file: 'src/orders/take.ts',
          line: 110
        }
      ],
      calls: [
        {
          name: 'Clean-up script',
          does: 'The script that the shop names for tidying up',
          kind: 'program',
          mark: 'new',
          how: 'runScript(folder, command, undefined, portOf(…))',
          in: [{ name: 'command', type: 'shell command', now: 'echo "no such table"; exit 3' }, { name: 'folder', type: 'folder', now: 'shops/tea-and-more' }, { name: 'port', type: 'variable', now: 'WEB_PORT=41020' }],
          out: [{ name: 'ok', type: 'yes or no', now: 'false' }, { name: 'output', type: 'text', now: 'no such table' }],
          sample: 'made-up',
          wrong: ['When it fails, the shop stays, and it runs again at the next Close.', 'After 10 minutes it is ended, and that counts as a failure.'],
          file: 'src/shops/close.ts',
          line: 59
        },
        { name: 'Shops and settings', does: 'Keeps the shops and what each has chosen', kind: 'store', how: 'store.read(), store.update(…)', in: [same('closed', 'yes or nothing', 'true')], out: [{ name: 'cleanupScript', type: 'shell command', now: 'echo "no such table"; exit 3' }, same('owner', 'text', '')], sample: 'test', wrong: [], file: 'src/shops/close.ts', line: 86 },
        { name: 'Old page cache', does: 'Kept a copy of each page', kind: 'file', mark: 'gone', how: 'cache.drop(shop)', in: [{ name: 'shop', type: 'text', before: 'tea-and-more' }], out: [], sample: 'code', wrong: [] }
      ]
    },
    {
      name: 'Order service',
      does: 'Takes the orders of all shops',
      situation: 'the shop is just being closed',
      kind: 'service',
      before: [{ text: 'Takes the order, though its pages go away a moment later', mark: 'fails' }],
      now: [{ text: 'Finds the shop', file: 'src/orders/take.ts', line: 107 }, { text: 'Refuses while the shop is being closed', mark: 'new', file: 'src/orders/take.ts', line: 110 }],
      facts: [],
      calledBy: [{ name: 'Customer', kind: 'person', in: [same('order', 'Order', '2 cups')], out: [{ name: 'answer', type: 'text', before: 'thank you', now: 'this shop is closing', fails: true }], wrong: [] }],
      calls: []
    }
  ],
  cases: [
    { when: 'The shop has a clean-up script, and it works', before: 'The shop goes, and the script is never run', now: 'The script runs, then the shop goes' },
    { when: 'The clean-up script fails', before: 'The shop goes, and the script is never run', now: 'The shop stays, and the page says that the script failed' },
    { when: 'The shop has no clean-up script', before: 'The shop goes' }
  ],
  watch: 'After a failed script the page offers no way yet to close the shop without it.'
}

const changed = (name: string, type: string, before: string, value: string): BoardValue => ({ name, type, before, now: value })
const added = (name: string, type: string, value: string): BoardValue => ({ name, type, now: value })

/** What a real board has: long, with one side much higher than the other. */
const USUAL: Board = {
  headline: 'The carrier may send a delay notice, and the box still gets its label',
  services: [
    {
      name: 'Label printer',
      does: 'Prints the address label for a box as soon as a packer has closed it at a desk',
      situation: 'the carrier sends the label and a delay notice',
      kind: 'service',
      file: 'src/labels/printLabel.ts',
      line: 20,
      before: [{ text: 'Stops at a delay notice as if it were an error, and prints nothing', mark: 'fails' }],
      now: [
        { text: 'Wakes up when a packer closes a box that has no label on it yet', file: 'src/labels/printLabel.ts', line: 24 },
        { text: 'Sends weight and address to the carrier, and waits for the answer', file: 'src/labels/printLabel.ts', line: 37 },
        { text: 'Puts a delay notice aside, so that only the label itself is left', mark: 'new', file: 'src/labels/printLabel.ts', line: 52 },
        { text: 'Writes into the shop log which notice it put aside', mark: 'new', file: 'src/labels/printLabel.ts', line: 58 },
        { text: 'Prints the label at the desk where the box stands', file: 'src/labels/printLabel.ts', line: 66 },
        { text: 'Adds one to the labels that were made today', file: 'src/labels/printLabel.ts', line: 71 }
      ],
      facts: [same('Runs', 'text', 'once for each box that is closed'), same('Questions to the carrier', 'number', '3 for each box at most'), same('Paper', 'number', 'one sheet for each box'), same('Has to end', 'time', 'before the van leaves at five')],
      calledBy: [
        {
          name: 'Packing desk',
          does: 'Here a packer closes the box, takes the label and sticks it on the top',
          kind: 'service',
          how: 'labels.printFor(closedBox, { desk, printer, copies })',
          in: [same('closedBox', 'text', 'Two cups, 1 kg'), same('desk', 'text', 'Desk 4')],
          out: [added('label', 'text', 'Harbour Road 5, by van'), same('copies_per_label', 'number', '1')],
          sample: 'test',
          wrong: ['After three tries the packer writes the label by hand.'],
          file: 'src/desk/closeBox.ts',
          line: 88
        }
      ],
      calls: [
        { name: 'Carrier', does: 'Drives the boxes, and makes a label from an address', kind: 'outside', how: 'carrier.makeLabel(address)', in: [same('address', 'text', 'Harbour Road 5')], out: [same('label', 'text', 'Harbour Road 5, by van'), same('delay_notice', 'carrier notice', 'carrier:one_day_too_late')], sample: 'test', wrong: ['Without an answer after 20 seconds it is asked again.'], file: 'src/labels/printLabel.ts', line: 37 },
        {
          name: 'Shop log',
          does: 'What went wrong in the shop, for whoever opens it in the morning',
          kind: 'log',
          how: 'shopLog.note(…)',
          howBefore: 'shopLog.problem(…)',
          in: [changed('weight', 'kind of entry', 'PROBLEM', 'NOTE'), changed('entry', 'text', 'No label has come from the carrier', 'The carrier is a day late, the label was printed'), { name: 'cause', type: 'error text', before: 'A part of the answer is not known: notice' }, added('isPrinted', 'yes or no', 'yes')],
          out: [],
          sample: 'test',
          wrong: [],
          file: 'src/labels/printLabel.ts',
          line: 58
        },
        { name: 'Label counter', does: 'How many labels were made today, and how many failed', kind: 'store', how: 'counter.addOne(kind)', in: [changed('kind', 'text', 'failed', 'made')], out: [], sample: 'test', wrong: [], file: 'src/labels/printLabel.ts', line: 71 }
      ]
    }
  ],
  cases: [
    { when: 'The carrier sends the label and a delay notice', before: 'Nothing is printed, and the box stays at the desk', now: 'The label is printed, and the shop log has the notice' },
    { when: 'The carrier sends a notice and no label', before: 'It is asked again, 3 times at most' },
    { when: 'The carrier does not answer', before: 'It is asked again, 3 times at most' },
    { when: 'The box has a label already', before: 'Nothing is printed' }
  ],
  watch: 'A notice of another kind, as "address unknown", is put aside too, and only the shop log tells of it.'
}

/** As many of everything as there can be on one board, in words as Claude writes them. */
const FULL: Board = {
  headline: 'An order that is paid twice by mistake is charged once, and the customer hears of it',
  services: [
    {
      name: 'Checkout service',
      does: 'Takes the payment for an order and passes the order on to the packers',
      situation: 'the customer presses Pay twice within a second',
      kind: 'service',
      file: 'src/checkout/pay.ts',
      line: 20,
      before: [{ text: 'Charges the card for each press of Pay', mark: 'fails' }],
      now: [
        { text: 'Reads the basket and works out the sum', file: 'src/checkout/pay.ts', line: 24 },
        { text: 'Looks whether this basket is being paid already', mark: 'new', file: 'src/checkout/payOnce.ts', line: 12 },
        { text: 'Charges the card once, with a key that the bank knows again', mark: 'new', file: 'src/checkout/payOnce.ts', line: 31 },
        { text: 'Saves the order with the number of the payment', file: 'src/checkout/pay.ts', line: 58 },
        { text: 'Sends the receipt, or a note that the order was paid before', file: 'src/checkout/receipt.ts', line: 17 },
        { text: 'Tells the packers that there is an order', file: 'src/checkout/pay.ts', line: 71 }
      ],
      facts: [same('Runs', 'text', 'for each press of Pay'), added('Remembers a payment', 'time', 'for 24 hours'), changed('Time limit', 'time', '30 seconds', '45 seconds'), same('Currencies', 'text', 'euro and pound')],
      calledBy: [
        {
          name: 'Web shop',
          does: 'The page with the basket and the button Pay',
          kind: 'service',
          how: 'POST /checkout/{basket}/pay',
          in: [same('basket', 'text', 'bk-20417'), same('card', 'card token', 'tok_visa_4242'), same('country', 'text', 'Portugal'), added('pressId', 'text', 'c81e-07')],
          out: [changed('status', 'text', 'charged twice', 'paid'), added('paidBefore', 'yes or no', 'yes'), same('order', 'text', 'or-5512'), same('receiptUrl', 'link', '/receipts/or-5512')].map((v, i) => (i === 0 ? { ...v, fails: true as const } : v)),
          sample: 'test',
          wrong: ['With the bank out of reach the page asks the customer to try again.'],
          file: 'src/api/checkout.ts',
          line: 40
        },
        {
          name: 'Phone app',
          does: 'Pays with the card that the phone has saved',
          kind: 'program',
          how: 'checkout.pay(basket, savedCard)',
          in: [same('basket', 'text', 'bk-20418'), same('savedCard', 'card id', 'card-3'), same('appVersion', 'text', '8.2'), same('language', 'text', 'pt')],
          out: [same('status', 'text', 'paid'), added('paidBefore', 'yes or no', 'no'), same('order', 'text', 'or-5513'), same('points', 'number', '12')],
          sample: 'test',
          wrong: [],
          file: 'src/api/phone.ts',
          line: 66
        },
        {
          name: 'Shop assistant',
          does: 'Takes an order by telephone',
          kind: 'person',
          how: 'payByHand(order, assistant)',
          in: [same('order', 'text', 'or-5514'), same('assistant', 'text', 'Desk 2'), same('sum', 'euro', '48.90'), same('note', 'text', 'gift wrap, please')],
          out: [same('status', 'text', 'paid'), same('paidAt', 'time', '14:02'), same('printed', 'yes or no', 'yes'), same('drawer', 'text', 'none')],
          sample: 'made-up',
          wrong: ['Without a sum the order is not saved.'],
          file: 'src/desk/order.ts',
          line: 12
        }
      ],
      calls: [
        {
          name: 'Bank',
          does: 'Charges the card and sends the money',
          kind: 'outside',
          how: 'bank.charge(sum, card, { key })',
          howBefore: 'bank.charge(sum, card)',
          in: [same('sum', 'cents', '4890'), same('card', 'card token', 'tok_visa_4242'), same('currency', 'text', 'EUR'), added('key', 'text', 'bk-20417/c81e-07')],
          out: [changed('charges', 'number', '2', '1'), same('chargeId', 'text', 'ch_9f2'), same('fee', 'cents', '73'), same('country', 'text', 'PT')],
          sample: 'code',
          wrong: ['It answers with the first payment when the key is known.', 'After 45 seconds the payment counts as failed.'],
          file: 'src/checkout/payOnce.ts',
          line: 31
        },
        {
          name: 'Payments list',
          does: 'Remembers which basket was paid, and when',
          kind: 'store',
          mark: 'new',
          how: 'payments.claim(basket, key)',
          in: [added('basket', 'text', 'bk-20417'), added('key', 'text', 'c81e-07'), added('keepFor', 'time', '24 hours'), added('by', 'text', 'web')],
          out: [added('isFirst', 'yes or no', 'no'), added('paidAt', 'time', '14:02:07'), added('chargeId', 'text', 'ch_9f2'), added('order', 'text', 'or-5512')],
          sample: 'test',
          wrong: ['When it cannot be reached, nothing is charged.'],
          file: 'src/checkout/payOnce.ts',
          line: 14
        },
        {
          name: 'Letter service',
          does: 'Writes to the customer',
          kind: 'queue',
          how: 'letters.send(kind, order)',
          in: [changed('kind', 'text', 'receipt', 'paid-before note'), same('to', 'address', 'ana@example.com'), same('order', 'text', 'or-5512'), same('language', 'text', 'pt')],
          out: [same('queued', 'yes or no', 'yes'), same('letterId', 'text', 'lt-771'), same('sendAt', 'time', 'at once'), same('tries', 'number', '3')],
          sample: 'test',
          wrong: ['A letter that cannot be sent is tried again for a day.'],
          file: 'src/checkout/receipt.ts',
          line: 17
        }
      ]
    }
  ],
  cases: [
    { when: 'The customer presses Pay twice within a second', before: 'The card is charged twice', now: 'It is charged once, and the page says so' },
    { when: 'The same basket is paid again a day later', before: 'The card is charged', now: 'The page says that it was paid before' },
    { when: 'The bank does not answer', before: 'The page waits for 30 seconds', now: 'It waits for 45 seconds, then asks to try again' },
    { when: 'Something in the basket is sold out', before: 'Nothing is charged' },
    { when: 'The payments list cannot be reached', now: 'Nothing is charged, and the page says so' },
    { when: 'An assistant takes the order by telephone', before: 'It is saved as paid by hand' }
  ],
  watch: 'A customer who wants the same basket twice within a day now has to fill it again.'
}

/** More than the form lets through. By this one it is measured whether all of a board fits (docs/architecture/service-board.md). */
function strict(): Board {
  const name = (word: string): string => `${word}${'forTheNightlyExportOfEveryShopInTheWholeWorld'}`.slice(0, 40)
  const words = (first: string, n: number): string => `${first} ${'and then looks at each of them once more before it goes on with the next one, as it did before'}`.slice(0, n)
  const values = (kind: string): BoardValue[] => [
    changed(name(`${kind}State`), 'text', 'was not saved at all', 'saved, and looked at once'),
    same(name(`${kind}Order`), 'number', '20417'),
    changed(name(`${kind}Count`), 'number', '1', '5'),
    added(name(`${kind}Key`), 'text', 'c81e-07'),
    same(name(`${kind}Shop`), 'text', 'tea-and-more')
  ]
  const neighbour = (word: string, kind: BoardNeighbour['kind']): BoardNeighbour => ({ name: name(word), does: words('Keeps the orders', 80), kind, how: `${word}.send(order, shop, key)`, howBefore: `${word}.send(order)`, in: values('sent'), out: values('back'), wrong: [], sample: 'test' })
  const steps = ['Reads the orders', 'Looks for the shop', 'Asks for the key', 'Sends each part', 'Waits for the answer', 'Notes that it is done']
  return {
    headline: 'As much as can stand on one board, and somewhat more, to see that all of it still fits',
    services: [
      {
        name: name('service'),
        does: words('Sends the orders of the night', 80),
        situation: 'everything is as long as it can be',
        kind: 'service',
        before: [{ text: words(steps[3]!, 90), mark: 'fails' }],
        now: steps.map((t, i) => ({ text: words(t, 90), file: 'src/jobs/export.ts', line: 10 + i, ...((i === 1 || i === 3) && { mark: 'new' as const }) })),
        facts: [same('Runs', 'text', 'every night'), changed('Tries', 'number', '1', '5'), added('Waits at most', 'time', '31 s for one part'), same('Must end in', 'time', '60 s')],
        calledBy: [neighbour('nightJob', 'clock'), neighbour('exportButton', 'person'), neighbour('retryQueue', 'queue')],
        calls: [neighbour('storage', 'outside'), neighbour('orders', 'store'), neighbour('alerts', 'log')]
      }
    ],
    cases: [{ when: 'All of it is there', before: 'It did not fit', now: 'It fits' }]
  }
}

const EXPORT_JOB = 'src/jobs/export.ts'
/** A service without its story. */
export function partsOf(service: BoardService): BoardService {
  const parts = { ...service }
  delete parts.story
  return parts
}
const withStory = (headline: string, story: BoardStory, name = 'Export service'): Board => ({ ...EXAMPLE_BOARD, headline, services: [{ ...EXAMPLE_BOARD.services[0]!, name, story }] })

const NEW_STORY = withStory('Shop owners see on their page which night did not arrive', {
  kind: 'new',
  start: { text: 'A night stopped after 16 of 40 files. In the morning the owner opens the page “Exports”.', chips: [{ text: '16 of 40 files', real: 'sent' }] },
  before: { text: 'Was not there.', note: 'Owners heard of a missing night from their bookkeeper, weeks later.' },
  now: { who: 'Exports page', text: 'Names the night, and how many files are there', key: 'Names the night', note: 'The export says how far it came when it stops. Until now it gave back a bare number.', file: EXPORT_JOB, line: 56 },
  columns: [
    { who: 'The shop owner', now: { text: 'Which night is not whole', keeps: [0], note: 'The button “Send the rest” stands beside it, so nobody has to write to the shop help.', real: 'The export of 27 May stopped after 16 files', is: 'good' } },
    { who: 'The team', verb: 'gets', now: { text: 'No question about it', note: 'It had some two of them a month, and looked for each night by hand.' } }
  ],
  size: { text: 'Owners asked for a missing file 23 times this year.', key: '23 times', from: 'the mails to the shop help' },
  risk: { text: 'The page counts files, and does not look into them. A file that arrived empty counts as there.', test: 'none' },
  other: { when: 'the night is still running', text: 'The page says so, and names no number yet.' },
  stays: 'The export itself, its alarm and the names of the files.',
  whyHere: 'The export is the only one that knows how far it came',
  explains: [
    { file: EXPORT_JOB, line: 48, text: 'the export stops with this, in the place of a bare number.' },
    { file: EXPORT_JOB, line: 56, text: 'it carries the night and the number of files with it.' },
    { file: EXPORT_JOB, line: 58, text: 'these are the words that the page shows.' }
  ],
  tests: [{ says: 'It gives up after five tries', file: 'tests/lib/retry.test.ts', line: 21 }]
}, 'Exports page')

const FASTER = withStory('The night is exported in a quarter of the time', {
  kind: 'faster',
  start: { text: 'The night job sends the 40 parts of one night to the storage.', chips: [{ text: '12,400 orders, 40 parts' }] },
  before: { who: 'Export service', text: 'Sends one part, waits, then sends the next', key: 'one part', note: 'Most of the time nothing is sent: it only waits for the answer.' },
  now: { who: 'Export service', text: 'Sends four parts beside each other', key: 'four parts', note: 'While one waits for its answer three others are on their way. More than four the storage refuses.', file: EXPORT_JOB, line: 41 },
  columns: [
    { who: 'The night job', verb: 'has', before: { text: 'The end at 02:04', note: 'The next job is planned for 02:05, and now and then it had to wait.' }, now: { text: 'The end at 02:01', note: 'There is room for four times as many orders before 02:05.', is: 'good' } },
    { who: 'The shop owner', before: { text: '40 files' }, now: { text: 'The same 40 files', note: 'Only the hour on them is another one.' } }
  ],
  measure: { what: 'Time for one night', unit: 'seconds', before: 240, now: 62, how: 'the same night, five times each', by: 'Claude' },
  risk: 'none',
  stays: 'Every file, byte for byte: the test compares them.',
  explains: [{ file: EXPORT_JOB, line: 41, text: 'each part goes its own way from here.' }],
  tests: [{ says: 'It goes on after two failed uploads', file: 'tests/lib/retry.test.ts', line: 9 }]
})

/** Every text as long as it may be, and as many of everything. */
function most(): Board {
  const C = STORY_CHARS
  const words = (n: number, first = 'The'): string => `${first} ${'night job sends every part of the orders to the storage and waits until it has the answer of each one, and then it goes on with the next one until all of the forty parts of that night are there'}`.slice(0, n).trimEnd()
  const chip = (i: number): BoardStory['start']['chips'][number] => ({ text: words(C.chip, ['First', 'Second', 'Third'][i]), real: 'part-0017-of-the-night-before.csv'.slice(0, C.chip) })
  const box = (n: number): { text: string; real: string; note: string } => ({ text: words(n), real: 'Error: the storage gave no answer in time (part 17)'.slice(0, C.real), note: words(C.note, 'And') })
  const end = (is: 'good' | 'bad'): NonNullable<BoardStory['columns'][number]['now']> => ({ ...box(C.end), note: words(C.means, 'And'), is })
  return withStory(EXAMPLE_BOARD.headline.padEnd(BOARD_CHARS.headline, ', and nobody has to look after it in the morning').slice(0, BOARD_CHARS.headline), {
    start: { text: words(C.start), chips: Array.from({ length: STORY_LIMITS.chips }, (_, i) => chip(i)), note: words(C.note) },
    before: { who: words(C.who, 'Export'), ...box(C.does), drops: [1] },
    now: { who: words(C.who, 'Export'), text: words(C.does), key: 'every part', note: words(C.note, 'And'), file: EXPORT_JOB, line: 41, keeps: [0], drops: [1] },
    columns: Array.from({ length: STORY_LIMITS.columns }, (_, i) => ({ who: words(C.who, i === 0 ? 'The owner of' : 'Everybody in'), verb: 'does not get'.slice(0, C.verb), before: end('bad'), now: { ...end('good'), keeps: [0] } })),
    size: { text: words(C.size, '7 times'), key: '7 times', more: words(C.size, 'Now 6 of'), moreKey: '6 of', from: words(C.from, 'all of the') },
    risk: { text: words(C.risk), example: words(C.example, 'As'), test: 'none' },
    other: { when: words(C.when, 'the'), text: words(C.foot) },
    stays: words(C.foot),
    whyHere: words(C.whyHere),
    explains: Array.from({ length: STORY_LIMITS.explains }, (_, i) => ({ file: EXPORT_JOB, line: [41, 42, 39, 43, 47, 48, 56, 58][i]!, text: words(C.explain, 'the') })),
    know: { text: words(C.know), by: 'author' },
    tests: Array.from({ length: STORY_LIMITS.tests }, (_, i) => ({ says: words(C.test, 'It'), file: 'tests/lib/retry.test.ts', line: [9, 15, 21, 27][i]! })),
    path: {
      steps: Array.from({ length: STORY_LIMITS.steps }, (_, i) => ({
        name: `sendEveryPartOfTheNight${i}`,
        file: i > 3 && i < 7 ? 'storage-client-with-a-long-name/lib/put.js' : EXPORT_JOB,
        line: [34, 41, 46, 53, 610, 1240, 1300, 52][i]!,
        to: [40, 45, 50, 58, 620, 1250, 1310, 56][i]!,
        ...(i > 3 && i < 7 ? { library: { name: 'storage-client-with-a-long-name', version: '14.12.10' } } : i > 0 && i < 4 && { isChanged: true as const }),
        ...(i === 4 && { as: words(C.stepAs, 'asks') }),
        before: i === 3 ? ('absent' as const) : i === 5 ? ('stopped' as const) : i > 5 ? ('skipped' as const) : ('ran' as const),
        now: 'ran' as const,
        says: words(C.stepSays),
        was: words(C.stepSays, 'It'),
        is: words(C.stepSays, 'Now'),
        ...(i % 2 === 1 && { passed: 12 })
      })),
      caught: 1,
      tested: { from: 1, to: 6, says: words(C.tested, 'Only') }
    }
  })
}
const BEFORE_STORIES: Board = { ...EXAMPLE_BOARD, services: EXAMPLE_BOARD.services.map(partsOf) }

/** One word as long as a text may be, then words up to its end. */
const long = (n: number, words = 'as many words as there is room for, and then some more of them, '): string => words.repeat(5).slice(0, n)
const WORD = 'einexportdienstnachtauftragsspeicherwiederholungsversuchsgrenze'
const ARABIC = 'فشل التحميل مرة واحدة ثم نجح في المحاولة الثانية بعد ثانية'
function worst(): Board {
  const { name, does, situation, text, how, type, value, line, headline } = BOARD_CHARS
  const all = Array.from({ length: BOARD_LIMITS.values }, (_, i): BoardValue => {
    const kinds: BoardValue[] = [
      { name: WORD.slice(0, name), type: WORD.slice(0, type), before: WORD.slice(0, value), now: WORD.slice(0, value).toUpperCase(), fails: true },
      { name: long(name), type: long(type), now: long(value) },
      { name: 'الرسالة', type: 'text', before: 'لا شيء', now: ARABIC.slice(0, value) },
      { name: long(name, 'half-done work that the user was told of '), type: 'one word, maybe', before: '', now: '' }
    ]
    return kinds[i % kinds.length]!
  })
  const neighbour = (i: number, is: string): BoardNeighbour => ({
    name: i === 1 ? WORD.slice(0, name) : i === 2 ? 'خدمة التخزين البعيدة' : long(name, `${is} with a long name `),
    does: long(does),
    kind: (['outside', 'model', 'queue'] as const)[i]!,
    ...(i === 2 && { mark: 'new' as const }),
    how: i === 1 ? `${WORD.slice(0, 40)}(${WORD.slice(0, 18)})` : long(how, 'shops.close(shop, owner, said, withoutScript, at) '),
    ...(i === 1 && { howBefore: `${WORD.slice(0, 40)}()` }),
    in: i === 2 ? all.map((v) => ({ name: v.name, ...(v.type !== undefined && { type: v.type }), now: v.now ?? '' })) : all,
    out: i === 2 ? all.slice(0, 2).map((v) => ({ name: v.name, now: v.now ?? '' })) : all,
    sample: 'made-up',
    wrong: Array.from({ length: BOARD_LIMITS.wrong }, () => long(line)),
    file: `src/${WORD}/${WORD}.ts`,
    line: 12345
  })
  const step = (i: number): Board['services'][number]['now'][number] => ({ text: i === 1 ? WORD + WORD.slice(0, 40) : i === 2 ? `${ARABIC} ${ARABIC}`.slice(0, text) : long(text), file: `src/${WORD}.ts`, line: 1000 + i, ...(i % 2 === 1 && { mark: 'new' as const }) })
  const services = ['Export and storage service', WORD.slice(0, name), 'خدمة التصدير الليلية'].map((title) => ({
    name: title,
    does: long(does),
    situation: long(situation),
    kind: 'service' as const,
    file: `src/${WORD}.ts`,
    before: [{ text: long(text), mark: 'fails' as const }],
    now: Array.from({ length: BOARD_LIMITS.steps }, (_, i) => step(i)),
    facts: Array.from({ length: BOARD_LIMITS.facts }, (_, i) => ({ name: i === 1 ? WORD.slice(0, name) : long(name), before: long(value, 'an old fact that is as long as it can be, '), now: i === 1 ? WORD.slice(0, value) : long(value) })),
    calledBy: Array.from({ length: BOARD_LIMITS.neighbours }, (_, i) => neighbour(i, 'A caller')),
    calls: Array.from({ length: BOARD_LIMITS.neighbours }, (_, i) => neighbour(i, 'A service'))
  }))
  return {
    headline: long(headline, 'Everything that can be long is as long as it may be here, <b>also this</b>, '),
    services,
    cases: Array.from({ length: BOARD_LIMITS.cases }, (_, i) => ({ when: i === 0 ? long(situation) : i === 1 ? WORD : long(line), before: long(line), ...(i !== 3 && { now: i === 2 ? ARABIC : long(line) }) })),
    watch: long(line)
  }
}

const ALONE: Board = { headline: 'The report is written at six instead of at eight', services: [{ name: 'Report', kind: 'log', before: [], now: [{ text: 'Writes the report at 06:00', mark: 'new' }], facts: [], calledBy: [], calls: [] }], cases: [] }

const without = (state: BoardState, key: 'failure' | 'run'): BoardState => Object.fromEntries(Object.entries(state).filter(([k]) => k !== key)) as unknown as BoardState

const DOING = ['Reads export.ts', 'Reads retry.ts', 'Searches for "uploadPart"', 'Reads schedule.ts', 'Writes down what it found']
const HAS_NO_CHANGE = 'This ticket has changed no code yet, so there is nothing to draw.'

/** `speed`: as that of the preview. `isStory`: the ticket that has a change. */
export function createDemoBoards(o: { board: string | undefined; now(): number; speed: number; isStory(ticketId: string): boolean; own?: Board }): BoardApi {
  const subs = new Set<(ticketId: string, state: BoardState) => void>()
  const states = new Map<string, BoardState>()
  const runs = new Map<string, Array<ReturnType<typeof setTimeout>>>()
  const kept = (board: Board, hours = 3): NonNullable<BoardState['kept']> => ({ drawnAt: o.now() - hours * 3_600_000, drawn: { kind: 'board', board } })
  const failure = 'Claude needed more than 8 minutes, so the app ended it: draw the board again.'
  const first = (): BoardState => {
    if (o.own) return { kept: kept(o.own, 0.1), isOld: false }
    switch (o.board) {
      case 'none':
        return { kept: null }
      case 'drawing':
        return { kept: null, run: { startedAt: o.now() - 42_000, doing: 'Reads export.ts' } }
      case 'again':
        return { kept: kept(EXAMPLE_BOARD), isOld: true, run: { startedAt: o.now() - 42_000, doing: 'Reads export.ts' } }
      case 'old':
        return { kept: kept(EXAMPLE_BOARD), isOld: true }
      case 'takenback':
        return { kept: kept(EXAMPLE_BOARD), isOld: true, isTakenBack: true, cannot: 'The change that Claude looked at is not there any more, and nothing else is changed on this ticket.' }
      case 'unsure':
        return { kept: kept(EXAMPLE_BOARD) }
      case 'failed':
        return { kept: null, failure }
      case 'failedagain':
        return { kept: kept(EXAMPLE_BOARD), isOld: true, failure }
      case 'nothing':
        return { kept: { drawnAt: o.now(), drawn: { kind: 'nothing', why: 'Only an automated test changed: it waits once more before its last checks, and the app itself works as before.' } }, isOld: false }
      case 'cannot':
        return { kept: null, cannot: 'This Claude Code is too old to draw a board. Update it to 2.1.360 or later, then come back.' }
      case 'unreadable':
        return { kept: null, isUnreadable: true }
      case 'two':
        return { kept: kept(TWO), isOld: false }
      case 'alone':
        return { kept: kept(ALONE), isOld: false }
      case 'usual':
        return { kept: kept(USUAL), isOld: false }
      case 'full':
        return { kept: kept(FULL), isOld: false }
      case 'strict':
        return { kept: kept(strict()), isOld: false }
      case 'worst':
        return { kept: kept(worst()), isOld: false }
      case 'new':
        return { kept: kept(NEW_STORY), isOld: false }
      case 'faster':
        return { kept: kept(FASTER), isOld: false }
      case 'infrastructure':
        return { kept: kept(INFRASTRUCTURE), isOld: false }
      case 'screen':
        return { kept: kept(SCREEN), isOld: false }
      case 'lengths':
        return { kept: kept(REAL_LENGTHS), isOld: false }
      case 'most':
        return { kept: kept(most()), isOld: false }
      case 'before-stories':
        return { kept: kept(BEFORE_STORIES), isOld: false }
      default:
        return { kept: kept(EXAMPLE_BOARD), isOld: false }
    }
  }
  const stateOf = (id: string): BoardState => {
    const now = states.get(id) ?? (o.isStory(id) ? first() : { kept: null, cannot: HAS_NO_CHANGE })
    states.set(id, now)
    return now
  }
  const tell = (id: string, state: BoardState): void => {
    states.set(id, state)
    for (const cb of [...subs]) cb(id, state)
  }
  const end = (id: string): void => {
    for (const t of runs.get(id) ?? []) clearTimeout(t)
    runs.delete(id)
  }
  return {
    read: async (id) => {
      if (o.board === 'error') throw new Error('The folder of this ticket cannot be read')
      return stateOf(id)
    },
    draw: async (id) => {
      const was = without(stateOf(id), 'failure')
      if (was.run || was.cannot !== undefined) return was
      const startedAt = o.now()
      runs.set(
        id,
        DOING.map((doing, i) => setTimeout(() => tell(id, { ...was, run: { startedAt, doing } }), ((i + 1) * 1600) / o.speed)).concat(
          setTimeout(() => {
            end(id)
            tell(id, { kept: { drawnAt: o.now(), drawn: { kind: 'board', board: EXAMPLE_BOARD } }, isOld: false })
          }, ((DOING.length + 1) * 1600) / o.speed)
        )
      )
      const running = { ...was, run: { startedAt } }
      tell(id, running)
      return running
    },
    stop: async (id) => {
      end(id)
      tell(id, without(stateOf(id), 'run'))
    },
    step: async (id, { service, step }) => {
      const { kept: its } = stateOf(id)
      return exampleStep(its?.drawn.kind === 'board' ? its.drawn.board.services[service]?.story?.path?.steps[step] : undefined)
    },
    // A page in a browser cannot take a picture of itself.
    picture: async () => null,
    copyPicture: async () => false,
    onChanged: (cb) => {
      subs.add(cb)
      return () => void subs.delete(cb)
    }
  }
}

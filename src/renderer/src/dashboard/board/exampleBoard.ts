// An invented board, for somebody who has not seen one. It has nothing of the user's, is saved nowhere, and is drawn from here alone. The preview
// has the same one as the board of its story.
import type { Board, BoardStory, BoardValue } from '@shared/board'
import type { BoardWords } from './words'

const same = (name: string, type: string, value: string): BoardValue => ({ name, type, before: value, now: value })

const EXPORT = 'src/jobs/export.ts'
const TESTS = 'tests/lib/retry.test.ts'
const NIGHT = 'src/jobs/night.ts'
const CLIENT = { name: 'storage-client', version: '4.2.0' }
const STORY: BoardStory = {
  start: {
    text: 'The night job sends a night of orders in 40 parts. At part 17 the storage answers:',
    chips: [{ text: 'Part 17, with 310 orders', real: 'part-0017.csv' }, { text: '“Busy, try again later”', real: '503' }],
    note: 'This happens about once a week, for a second or two.'
  },
  before: { who: 'Export service', text: 'Takes “busy” for the end and gives up', key: 'gives up', note: 'The first “no” counts as the last one, and the parts behind it are not even tried.', real: 'export failed' },
  now: { who: 'Export service', text: 'Waits a second and sends the part again', key: 'sends the part again', note: 'The same part goes out after 1, 2, 4 and 8 seconds, and the others wait for it.', file: EXPORT, line: 41 },
  columns: [
    { who: 'The shop owner', before: { text: 'Half of the night missing', note: 'Parts 17 to 40 never arrive, and the page says nothing of it.', real: '16 of 40 files', is: 'bad' }, now: { text: 'The whole night', keeps: [0], note: 'A second later than on other nights. Nobody has to send the rest by hand.', is: 'good' } },
    { who: 'The team', before: { text: 'An alarm at 2 in the morning', note: 'For something that was over after a second. A real alarm is lost among them.', real: 'ALERT export failed', is: 'bad' }, now: { text: 'One line in the log', note: 'Nobody is woken, and the line names the part, so it can still be counted.', real: 'upload tried again', is: 'good' } }
  ],
  size: { text: 'Lost 7 nights in 8 weeks.', key: '7 nights', more: 'In 6 of them the storage was back within two seconds.', moreKey: '6 of them', from: 'the alarms of those weeks' },
  risk: { text: 'The job is cut off 60 seconds after its last part. A night in which many parts wait may not fit into that:', example: '3 parts, 31 seconds each', test: 'none' },
  other: { when: 'the storage stays down', text: 'After 5 tries, some 31 seconds, the export stops as before. The alarm says at which part.' },
  stays: 'The 40 parts, the start at 2 in the morning, and no second try for a part that is refused.',
  whyHere: 'All 40 parts go through this one call',
  explains: [
    { file: EXPORT, line: 41, text: 'each part goes through the new helper, which tries it 5 times at most.' },
    { file: EXPORT, line: 42, text: 'every new try is one line in the log, and wakes nobody.' },
    { file: EXPORT, line: 48, text: 'after the fifth it stops, and says how many parts are there already.' }
  ],
  know: { text: 'Two exports at once would wait together: the helper knows nothing of the other one.' },
  tests: [
    { says: 'It goes on after two failed uploads', file: TESTS, line: 9 },
    { says: 'It gives up after five tries', file: TESTS, line: 21 },
    { says: 'It stops at once when the storage says “too many requests”', file: TESTS, line: 15 }
  ],
  path: {
    steps: [
      { name: 'startNight', file: NIGHT, line: 18, to: 23, before: 'ran', now: 'ran', says: 'Starts at 2 in the morning, and goes through all shops.' },
      { name: 'runExport', file: EXPORT, line: 34, to: 50, isChanged: true, before: 'ran', now: 'ran', was: 'Stopped the whole night at the first error.', is: 'Stops only when one part has failed five times.' },
      { name: 'retry', file: 'src/lib/retry.ts', line: 15, to: 27, isChanged: true, before: 'absent', now: 'ran', says: 'Runs the upload, and runs it again when the reason may be gone in a moment.' },
      { name: 'uploadChunk', file: 'src/lib/storage.ts', line: 12, to: 14, before: 'ran', now: 'ran', says: 'Hands one part to the client of the storage.' },
      { name: 'putObject', file: 'storage-client/lib/put.js', line: 61, to: 67, library: CLIENT, before: 'ran', now: 'ran', says: 'Sends it, and looks at the answer.' },
      { name: 'failFor', file: 'storage-client/lib/errors.js', line: 25, to: 30, library: CLIENT, before: 'stopped', now: 'ran', says: 'Makes an error of every answer from 400 on.', was: 'The error went up through steps 4 and 3, and step 2 ended the night.', is: 'It is thrown as before, and the new step tries again.', key: { line: 27, to: 29 } },
      { name: 'finishNight', file: NIGHT, line: 31, to: 34, before: 'skipped', now: 'ran', says: 'Notes the end, and writes to the shop owner.' }
    ],
    caught: 1,
    tested: { from: 2, to: 5, says: 'Only the storage itself is a stand-in.' }
  }
}

export const EXAMPLE_BOARD: Board = {
  headline: 'A failed upload no longer loses the night',
  services: [
    {
      name: 'Export service',
      story: STORY,
      does: 'Sends each night of orders to the storage, in 40 parts',
      situation: 'the storage fails once, then works',
      kind: 'service',
      before: [{ text: 'Storage says "try later": gives up, and throws the whole night away', mark: 'fails' }],
      now: [
        { text: 'Reads the orders of the night', file: 'src/jobs/export.ts', line: 12 },
        { text: 'Sends one part', file: 'src/jobs/export.ts', line: 30 },
        { text: 'Storage says "try later": waits, and sends the same part again, up to 5 times', mark: 'new', file: 'src/lib/retry.ts', line: 14 },
        { text: 'Goes on with the next part', file: 'src/jobs/export.ts', line: 34 }
      ],
      facts: [
        { name: 'Runs', before: 'every night, 3 to 5 min', now: 'every night, 3 to 5 min' },
        { name: 'Must end in', before: '60 s after the last part', now: '60 s after the last part' },
        { name: 'Waits at most', now: '31 s for one part' }
      ],
      calledBy: [
        {
          name: 'Night job',
          does: 'Starts at 02:00',
          kind: 'clock',
          how: 'runExport(night)',
          in: [same('night', 'date', '27 December')],
          out: [
            { name: 'result', type: 'text', before: 'failed', now: 'done, 40 parts', fails: true },
            { name: 'took', type: 'seconds', before: '240', now: '240 to 271' }
          ],
          sample: 'made-up',
          wrong: ['After 5 tries it still answers "failed", as before.'],
          file: 'src/jobs/schedule.ts',
          line: 8
        },
        {
          name: 'Export button',
          does: 'A shop owner wants one night now',
          kind: 'person',
          how: 'POST /exports',
          in: [same('night', 'date', '26 December')],
          out: [same('id', 'text', 'exp-0412')],
          sample: 'test',
          wrong: ['With the storage down the page waits up to 30 s before it says so.'],
          file: 'src/api/exports.ts',
          line: 20
        }
      ],
      calls: [
        {
          name: 'Orders',
          does: 'All orders of the shop',
          kind: 'store',
          how: 'SELECT, 500 rows at a time',
          in: [same('night', 'date', '27 December')],
          out: [same('orders', 'Order[]', '12,400 of that night')],
          sample: 'test',
          wrong: [],
          file: 'src/jobs/export.ts',
          line: 12
        },
        {
          name: 'Storage',
          does: 'A service we do not run',
          kind: 'outside',
          how: 'PUT /exports/{night}/{part}',
          in: [same('part', '1 to 40', '17'), same('body', 'CSV', '310 orders, about 90 KB'), { name: 'tries', type: 'number', now: '5 at most' }, { name: 'wait', type: 'seconds', now: '1, 2, 4, 8, 16' }],
          out: [{ name: 'status', type: 'number', before: '503, and that was the end', now: '503, then 200', fails: true }],
          sample: 'test',
          wrong: ['429 "slow down": it stops on purpose and says why.', '400: it does not try again, as the part itself is wrong.', 'Five times 503: the night fails, and the person on call hears of it.'],
          file: 'src/lib/retry.ts',
          line: 14
        },
        {
          name: 'Alerts',
          does: 'Wakes the person on call',
          kind: 'service',
          how: 'alert(message)',
          in: [{ name: 'when', before: 'at the first failure', now: 'only after 5 tries', fails: true }, { name: 'message', type: 'text', before: '"Export failed"', now: '"Export failed: storage, 5 tries"' }],
          out: [],
          sample: 'code',
          wrong: [],
          file: 'src/jobs/export.ts',
          line: 41
        }
      ]
    }
  ],
  cases: [
    { when: 'The storage answers at once', before: 'the part is saved' },
    { when: 'The storage fails once, then works', before: 'the night is lost', now: 'a second later the part is saved' },
    { when: 'It fails five times', before: 'the night is lost at the first', now: 'fails after 31 s, and the message says where' },
    { when: 'It says "slow down" (429)', before: 'the night is lost, no reason given', now: 'stops on purpose, and reports the reason' },
    { when: 'The part itself is wrong (400)', before: 'the night is lost' }
  ],
  watch: 'The job is cut off 60 s after the last part. With many tries a slow night may not fit, and no test covers this.'
}

export const EXAMPLE_WORDS: BoardWords = {
  why: 'The storage fails for a second about once a week. Each time a whole night was gone.',
  ways: [
    { name: 'A queue in between', gist: 'safer, but one more thing to run' },
    { name: 'Sending the whole night again', gist: '40 parts for one that failed' }
  ]
}

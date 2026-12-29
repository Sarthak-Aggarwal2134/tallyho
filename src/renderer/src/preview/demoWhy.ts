// The other ways and the ideas behind the change of the demo's story. `?why=` on the preview page gives other cases: "old" (a summary from
// before there were any), "none" (Claude says there was nothing to tell), "kinds" (each drawing of an idea), "late" (written before the
// last edit), "alone" (only the way that was taken), "unmarked" (none marked as taken), "long" (as much as Claude's tool lets through, with markup in it).
import { IDEA_KINDS, MAX_GIST_CHARS, MAX_IDEAS, MAX_NAME_CHARS, MAX_REASON_CHARS, MAX_WAYS, type Idea, type TicketSummary, type Way } from '@shared/summary'

export const DEMO_WHYS = ['old', 'none', 'kinds', 'late', 'alone', 'unmarked', 'long']

const WAYS: Way[] = [
  {
    name: 'Wait, then try again',
    gist: 'Up to 5 tries, with a longer wait each time',
    isTaken: true,
    weighed: 'working',
    pro: 'Most failures of the storage last less than ten seconds. It is one small file, and the export stays as it is.',
    con: 'A slow night takes longer, and the same part can be uploaded twice.'
  },
  {
    name: 'Try again at once',
    gist: 'Too fast: the storage is still down',
    isTaken: false,
    weighed: 'working',
    pro: 'The simplest: one loop, no waiting.',
    con: 'Five tries in a row are over in half a second. The failure lasts for seconds, so all five fail too, and they add load to a service that is already struggling.',
    rightWhen: 'When a failure is pure chance and gone at the next call.'
  },
  {
    name: 'Put failed parts into a queue',
    gist: 'Right for a bigger system, too much for one job a night',
    isTaken: false,
    weighed: 'working',
    pro: 'It even survives an outage of several hours.',
    con: 'It needs a new service to run and to watch, and somebody who empties it. There is one export a night.',
    rightWhen: 'With many exports a day, or when the storage is often down for longer.'
  },
  {
    name: 'Run the whole export again in the morning',
    gist: 'Uploads everything twice, and the data comes too late',
    isTaken: false,
    weighed: 'afterwards',
    pro: 'No change of the code at all.',
    con: 'The morning report reads the data at six. A second run ends after that.'
  }
]

const IDEAS: Idea[] = [
  {
    name: 'Waiting longer each time',
    kind: 'repeat',
    what: 'Each wait is twice the last. A short failure is over quickly, and a longer one gets time to recover.',
    deeper: 'The usual name is exponential backoff. A little chance is added to each wait, so that many clients do not all come back in the same second.',
    file: 'src/lib/retry.ts',
    line: 30
  },
  {
    name: 'Safe to do twice',
    kind: 'twice',
    what: 'If the answer gets lost, a part is uploaded a second time. That is harmless only because each part has a fixed name.',
    deeper: 'Such a step is called idempotent: doing it twice leaves the same result as doing it once. Without that, trying again could double the data.'
  },
  {
    name: 'When not to try again',
    kind: 'gate',
    what: 'Some failures do not pass: a wrong password stays wrong. The export then stops at once and says why.',
    deeper: 'The code tells them apart by the answer of the storage: it tries again when the service is busy or does not answer, and never when access is refused.',
    file: 'src/lib/retry.ts',
    line: 48
  }
]

const filled = (start: string, length: number): string => `${start} ${'Datenschutzgrundverordnungsprüfung und noch ein paar Wörter dazu, '.repeat(20)}`.slice(0, length)
const LONG_WAYS = Array.from({ length: MAX_WAYS }, (_, i): Way => ({ name: filled(`<b>Weg ${i + 1}</b>`, MAX_NAME_CHARS), gist: filled('Kurz gesagt:', MAX_GIST_CHARS), isTaken: false, weighed: i % 2 ? 'working' : 'afterwards', pro: filled('Dafür', MAX_REASON_CHARS), con: filled('Dagegen', MAX_REASON_CHARS), rightWhen: filled('Wenn', MAX_REASON_CHARS) }))

export function demoWhy(scene: string | undefined, now: number): Partial<Pick<TicketSummary, 'what' | 'why' | 'ways' | 'ideas' | 'waysAt' | 'ideasAt'>> {
  if (scene === 'old') return {}
  if (scene === 'none') return { ways: [], ideas: [] }
  if (scene === 'alone') return { ways: WAYS.slice(0, 1), ideas: IDEAS.slice(0, 1) }
  if (scene === 'unmarked') return { ways: WAYS.map((w) => ({ ...w, isTaken: false })), ideas: IDEAS }
  if (scene === 'late') return { ways: WAYS, ideas: IDEAS, waysAt: now - 60 * 60_000, ideasAt: now - 60 * 60_000 }
  if (scene === 'long')
    return {
      what: { short: filled('Was sich ändert:', 220), detail: filled('Genauer', 1200) },
      why: { short: filled('Warum das nötig war:', 420), detail: filled('Genauer', 1200) },
      ways: LONG_WAYS,
      ideas: Array.from({ length: MAX_IDEAS }, (_, i) => ({ name: filled(`Idee ${i + 1}`, MAX_NAME_CHARS), kind: IDEA_KINDS[i]!, what: filled('Es heißt', MAX_REASON_CHARS), deeper: filled('Genauer', MAX_REASON_CHARS), file: 'packages/a-very-long-folder-name/src/another-long-folder/a-long-file-name.ts' }))
    }
  if (scene === 'kinds') return { ways: WAYS, ideas: IDEA_KINDS.map((kind) => ({ name: kind, kind, what: 'One sentence about it. And a second one about this change.' })) }
  return { ways: WAYS, ideas: IDEAS }
}

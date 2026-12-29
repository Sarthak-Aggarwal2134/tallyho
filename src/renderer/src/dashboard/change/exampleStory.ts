// An invented story, for somebody who has not seen one. It has nothing of the user's, is saved nowhere, and is drawn from here alone.
import { changePicture } from '@shared/changePicture'
import type { ChangedFile } from '@shared/changeImpact'
import type { AffectedPlace, ChangeStory } from '@shared/summary'

export const EXAMPLE_FILE = 'src/lib/retry.ts'
export const EXAMPLE_STORY: ChangeStory = {
  headline: 'One failed upload no longer loses a night of data',
  scenes: [
    {
      when: 'Storage fails once',
      steps: [
        { side: 'both', kind: 'start', text: 'The export uploads a part', say: 'Every night the export uploads its data, part by part.' },
        { side: 'both', kind: 'service', text: 'Storage fails once', say: 'One night the storage service fails for a moment.', outcome: 'bad' },
        { side: 'before', kind: 'stop', text: 'The export stops', say: 'The export gave up at once.', outcome: 'bad' },
        { side: 'before', kind: 'lost', text: 'The night is lost', say: 'And the data of the whole night was gone.', outcome: 'bad' },
        { side: 'after', kind: 'wait', text: 'It waits a second', say: 'Now it waits a second first.', file: EXAMPLE_FILE },
        { side: 'after', kind: 'again', text: 'It tries again', say: 'Then it tries again, up to 5 times.', file: EXAMPLE_FILE },
        { side: 'after', kind: 'done', text: 'The export finishes', say: 'The upload works, and nothing is lost.', outcome: 'good' }
      ]
    },
    {
      when: 'Storage asks for a pause',
      steps: [
        { side: 'both', kind: 'start', text: 'The export uploads a part' },
        { side: 'both', kind: 'service', text: 'Storage says "slow down"', say: 'Storage says: too many requests, slow down.', outcome: 'bad' },
        { side: 'before', kind: 'stop', text: 'The export stops', say: 'It stopped, and nobody was told why.', outcome: 'bad' },
        { side: 'after', kind: 'stop', text: 'It stops on purpose', say: 'It does not try again: that would make it worse.', file: EXAMPLE_FILE },
        { side: 'after', kind: 'message', text: 'It says why', say: 'And it reports the reason right away.', outcome: 'good', file: 'src/jobs/export.ts' }
      ]
    }
  ]
}

/** Without `file`: that would be a button, and the ticket's folder has no such file. */
const PLACES: AffectedPlace[] = [
  {
    place: 'Payment messages',
    effect: 'unclear',
    what: 'They use the same rule for what is tried again. Whether the payment service ever asks for a pause cannot be seen from the code.',
    from: EXAMPLE_FILE,
    evidence: 'Read the code. No test covers that answer.'
  },
  { place: 'Export button', effect: 'changes', what: 'When the storage is down, the page waits up to 30 seconds before it says so.', from: 'src/jobs/export.ts', evidence: 'The page waits for the export, and has no time limit of its own.' },
  { place: 'Checkout', effect: 'safe', what: 'Orders were tried again before, just as often.', from: EXAMPLE_FILE, evidence: 'Compared the old code with the new one, and its tests pass.' }
]
const FILES: ChangedFile[] = [EXAMPLE_FILE, 'src/jobs/export.ts'].map((path) => ({ path, state: 'changed' }))

export const EXAMPLE_PICTURE = changePicture({ files: FILES }, { affected: PLACES }, [])

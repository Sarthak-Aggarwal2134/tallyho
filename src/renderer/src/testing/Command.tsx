// The whole command of a run, as it was typed. It can be a file written on the way, so it is three lines at first, and never a wall of text by itself.
import { useId, useMemo, useRef, useState } from 'react'
import type { CopiedCommand } from '@shared/ipc'
import type { CheckRun } from '@shared/testing/judge'
import { commandText } from '@shared/testing/command'
import { clip } from '@shared/text'
import { errorMessage, getApi } from '../api'
import { useGoesOn } from '../shell/useGoesOn'

const FIRST_LINES = 3
/** As much as three lines of a wide window have. Of a narrow one the styles show three. */
const FIRST_CHARS = 360

const wordsOf = ({ hasSigns, isOther }: CopiedCommand): string => {
  const more = [...(hasSigns ? ['A sign stands for each character that nobody would see.'] : []), ...(isOther ? ['Claude asked for this one, and a hook of yours made another command of it.'] : [])]
  return more.length === 0 ? 'Copied' : ['Copied.', ...more].join(' ')
}

/** `when`: tells it apart from the commands of other runs, for a screen reader. */
export function Command({ ticketId, run, when }: { ticketId: string; run: CheckRun; when: string }) {
  const { text, isCut } = useMemo(() => commandText(run.command), [run.command])
  const lines = text.split('\n')
  const start = lines.slice(0, FIRST_LINES).join('\n')
  const short = start.length > FIRST_CHARS ? `${clip(start, FIRST_CHARS)}…` : start
  const [isAll, setAll] = useState(false)
  const id = useId()
  const box = useRef<HTMLPreElement>(null)
  const goesOn = useGoesOn(box)
  const [said, setSaid] = useState<{ isCopied: boolean; words: string } | null>(null)
  const copy = (): void =>
    void getApi()
      .testing.copyCommand(ticketId, run.id)
      .then((r) => setSaid('refused' in r ? { isCopied: false, words: r.refused } : { isCopied: true, words: wordsOf(r) }))
      .catch((e: unknown) => setSaid({ isCopied: false, words: errorMessage(e) }))
  return (
    <div className="test-command">
      <pre ref={box} id={id} className={isAll ? undefined : 'is-short'}>
        {isAll ? text : short}
      </pre>
      {isCut && <p>The app kept only the beginning of this command.</p>}
      <div className="test-command-tools">
        {(isAll || short !== text || goesOn) && (
          <button type="button" className="btn btn-small btn-ghost" aria-expanded={isAll} aria-controls={id} onClick={() => setAll(!isAll)}>
            {isAll ? 'Show three lines' : lines.length > FIRST_LINES ? `Show all ${lines.length} lines` : 'Show all of it'}
          </button>
        )}
        {!isCut && (
          <button type="button" className="btn btn-small btn-ghost" aria-label={`Copy the command, ${when}`} onClick={copy}>
            Copy
          </button>
        )}
        <span role="status" className={said && !said.isCopied ? 'why-error' : undefined}>
          {said?.words}
        </span>
      </div>
    </div>
  )
}

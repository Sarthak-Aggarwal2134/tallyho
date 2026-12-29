import { useId, useState, type CSSProperties, type JSX } from 'react'
import { plainText } from '@shared/sanitize'
import type { Way } from '@shared/summary'
import { noRepeat } from '../../terminal/presses'
import { AskAbout } from './PageParts'

const WEIGHED: Record<Way['weighed'], string> = { working: 'Weighed while working', afterwards: 'Thought of afterwards' }

/**
 * The ways to solve it as roads from one point, one of them open at a time. The one that was taken comes first and is open at first. A way
 * that Claude thought of only afterwards has a dashed road: nobody stood before it. The taken one alone is no fork, and has no road.
 */
export function Ways({ ways, from }: { ways: readonly Way[]; from: string | undefined }): JSX.Element {
  const taken = ways.findIndex((w) => w.isTaken)
  const order = taken === -1 ? ways : [ways[taken]!, ...ways.filter((_, i) => i !== taken)]
  const [open, setOpen] = useState<number | null>(0)
  const id = useId()
  const start = plainText(from ?? '')
  const hasTaken = taken !== -1
  const isAlone = hasTaken && ways.length === 1
  return (
    <>
      {!isAlone && <p className="ways-from">{start || 'The problem'}</p>}
      {/* A list without marks is none to Safari's reader unless it says so. */}
      <ol className={`ways${isAlone ? ' is-alone' : ''}`} role="list">
        {order.map((w, i) => {
          const isTaken = w.isTaken
          const isOpen = open === i
          const name = plainText(w.name)
          return (
            <li key={i} className={`way${hasTaken ? '' : ' is-open-question'}${isTaken ? ' is-taken' : ''}${!isTaken && w.weighed === 'afterwards' ? ' is-late' : ''}`} style={{ '--way-at': i } as CSSProperties}>
              <button type="button" className="way-head" aria-expanded={isOpen} aria-controls={`${id}-${i}`} onKeyDown={noRepeat} onClick={() => setOpen(isOpen ? null : i)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={isTaken ? 'M5 12.5l4.5 4.5L19 7.5' : !hasTaken ? 'M12 12h.01' : 'M7 7l10 10M17 7L7 17'} />
                </svg>
                <span className="way-name">{name}</span>
                <span className="way-weighed">{isTaken ? 'Taken' : WEIGHED[w.weighed]}</span>
                <span className="way-gist">{plainText(w.gist)}</span>
              </button>
              <div id={`${id}-${i}`} className="way-body" hidden={!isOpen}>
                <Reasons way={w} hasTaken={hasTaken} />
                <AskAbout about={name} question={isTaken ? 'Walk me through this way.' : hasTaken ? 'Why not this way?' : 'What speaks for this way, and what against it?'} label="Ask about this way" />
              </div>
            </li>
          )
        })}
      </ol>
    </>
  )
}

function Reasons({ way: w, hasTaken }: { way: Way; hasTaken: boolean }): JSX.Element {
  const rows = [
    ['What spoke for it', w.pro],
    [w.isTaken ? 'What it costs' : hasTaken ? 'Why not' : 'What spoke against it', w.con],
    ['When it would be the right one', w.rightWhen],
    ['How sure', !w.isTaken && w.weighed === 'afterwards' ? 'Claude thought of this one only when it wrote this page. It played no part in the decision.' : undefined]
  ].flatMap(([term, text]) => (text && plainText(text) ? [[term!, plainText(text)] as const] : []))
  if (rows.length === 0) return <p className="why-hint">Claude gave no more reasons for this one.</p>
  return (
    <dl>
      {rows.map(([term, text]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  )
}

// A call of Claude's, word for word. All of it is text of others: no HTML, no link, no picture.
import { memo, useMemo, useRef } from 'react'
import * as z from 'zod'
import { seenName, seenPieces } from '@shared/sanitize'
import { useGoesOn } from '../shell/useGoesOn'
import { callOf, type Part } from './callParts'

/** With a sign for each character that nobody would see. */
function Seen({ text }: { text: string }) {
  return seenPieces(text).map((p, i) =>
    p.isSign ? (
      <span key={i} className="unseen-char" title="A character that is not visible">
        {p.text}
      </span>
    ) : (
      p.text
    )
  )
}

const SIGNS = { '-': ['is-old-line', 'removed'], '+': ['is-new-line', 'added'], ' ': ['', 'same'] } as const
const numberOf = (n: number): string => n.toLocaleString('en-US')
function PartView({ part }: { part: Part }) {
  const box = useRef<HTMLDivElement>(null)
  const goesOn = useGoesOn(box)
  if (part.is === 'field' && !part.text.includes('\n') && part.text.length < 200)
    return (
      <p className="call-field">
        <span className="call-name">{seenName(part.name)}</span> {part.text === '' ? <span className="call-kind">empty</span> : <code><Seen text={part.text} /></code>}
        {part.isText && <span className="call-kind"> as text</span>}
      </p>
    )
  const name = part.is === 'lines' ? 'The lines' : part.is === 'command' ? 'The command' : seenName(part.name)
  const lines = part.is === 'lines' ? part.lines.length : part.text.split('\n').length
  const size = part.is !== 'lines' && lines < 3 ? `${numberOf(part.text.length)} characters` : `${numberOf(lines)} lines`
  return (
    <div className="call-part">
      {part.is === 'field' && <p><span className="call-name">{name}</span>{part.isText && <span className="call-kind"> as text</span>}</p>}
      {/* It scrolls, so the keyboard has to reach it. */}
      <div ref={box} className="call-text" role="region" aria-label={name} tabIndex={0}>
        {part.is === 'lines' ? (
          part.lines.map(([sign, text], i) => (
            <div key={i} className={`call-line ${SIGNS[sign][0]}`}>
              <span className="call-sign" aria-hidden="true">
                {sign === '-' ? '−' : sign}
              </span>
              <span className="sr-only">{SIGNS[sign][1]} </span>
              <code>
                <Seen text={text} />
              </code>
            </div>
          ))
        ) : (
          <pre>
            <Seen text={part.text} />
          </pre>
        )}
      </div>
      {goesOn && <p className="call-count">{size}, scroll to read on</p>}
    </div>
  )
}

const choicesSchema = z.object({ questions: z.array(z.object({ question: z.string(), options: z.array(z.object({ label: z.string(), description: z.string().optional() })) })).min(1) })

/** A question of Claude's own with its choices. Null when it has another form: then it is drawn as any other call. */
function Choices({ input }: { input: unknown }) {
  const asked = choicesSchema.safeParse(input)
  if (!asked.success) return null
  return asked.data.questions.map((q, i) => (
    <div key={i} className="call-question">
      <p>
        <Seen text={q.question} />
      </p>
      <ul>
        {q.options.map((o, k) => (
          <li key={k}>
            <strong>
              <Seen text={o.label} />
            </strong>
            {o.description !== undefined && (
              <span>
                <Seen text={o.description} />
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  ))
}

/** `json`: the input as it came from Claude Code. Without it there is only what the log has kept. Drawn once: a call can be long, and beside it somebody writes. */
export const CallView = memo(function CallView({ tool, input, json }: { tool: string; input: Record<string, unknown> | undefined; json: string | undefined }) {
  const call = useMemo(() => callOf(tool, json === undefined ? (input ?? {}) : (JSON.parse(json) as Record<string, unknown>), json !== undefined), [tool, input, json])
  if (tool === 'AskUserQuestion' && choicesSchema.safeParse(input).success) return <Choices input={input} />
  return (
    <div className="call">
      {call.parts.map((part, i) => (
        <PartView key={i} part={part} />
      ))}
      {tool === 'Write' && <p className="call-note">The whole file will be this. What stands in it now is not shown here.</p>}
      {call.cut !== undefined && <p className="call-note">{call.cut}</p>}
    </div>
  )
})

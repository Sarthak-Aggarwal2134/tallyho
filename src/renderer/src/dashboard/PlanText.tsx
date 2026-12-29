import { useMemo } from 'react'
import { planBlocks, planWords } from '@shared/planSteps'

export function Words({ text }: { text: string }) {
  return planWords(text).map((w, i) => {
    const word = w.isCode ? <code key={i}>{w.text}</code> : w.text
    return w.isBold ? <strong key={i}>{word}</strong> : word
  })
}

/**
 * A part of a plan as headings, points, bold words and code. All of it is text of others: no HTML, no picture, and no link that opens.
 * `isAnswer`: an answer of the chat beside Why / Impact, which can be half written.
 */
export function PlanText({ text, isAnswer = false }: { text: string; isAnswer?: boolean }) {
  const blocks = useMemo(() => planBlocks(text, { isAnswer }), [text, isAnswer])
  return blocks.map((b, i) => {
    if (b.kind === 'code') return isAnswer && b.text === '' ? null : <pre key={i}>{b.text}</pre>
    if (b.kind === 'heading')
      return (
        <h4 key={i}>
          <Words text={b.text} />
        </h4>
      )
    if (b.kind === 'item')
      return (
        <div key={i} className="plan-item" style={{ marginInlineStart: b.depth * 16 }}>
          <span className="plan-mark">{b.mark}</span>
          <div>
            <Words text={b.text} />
          </div>
        </div>
      )
    return (
      <p key={i}>
        <Words text={b.text} />
      </p>
    )
  })
}

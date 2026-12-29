import type { JSX, ReactNode } from 'react'

export interface EmptyStateProps {
  /** "01 ——— WELCOME": a number, then an accent rule, then the label. */
  eyebrow?: string
  title: string
  body: string
  action?: { label: string; onClick(): void; disabled?: boolean }
  /** Extra controls under the body, such as a command to copy. */
  children?: ReactNode
  /** The primary button is the accent one; the rest are soft. */
  compact?: boolean
}

const EYEBROW = /^(.*?)\s*———\s*(.*)$/

function Eyebrow({ text }: { text: string }): JSX.Element {
  const m = EYEBROW.exec(text)
  return (
    <p className="t-eyebrow">
      {m ? (
        <>
          <span className="k">{m[1]}</span>
          <span className="rule" aria-hidden="true" />
          <span className="t-eyebrow-rest">{m[2]}</span>
        </>
      ) : (
        <span className="t-eyebrow-rest">{text}</span>
      )}
    </p>
  )
}

/** One short sentence and the one action that fills an empty list or tab (spec §5.0), in the header's eyebrow, title and caption type. */
export function EmptyState({ eyebrow, title, body, action, children, compact }: EmptyStateProps): JSX.Element {
  return (
    <section className={`t-empty${compact ? ' is-compact' : ''}`}>
      {eyebrow && <Eyebrow text={eyebrow} />}
      <h2 className="t-empty-title">{title}</h2>
      <p className="t-cap">{body}</p>
      {(action || children) && (
        <div className="t-empty-actions">
          {action && (
            <button type="button" className="btn btn-primary" onClick={action.onClick} disabled={action.disabled}>
              {action.label}
            </button>
          )}
          {children}
        </div>
      )}
    </section>
  )
}

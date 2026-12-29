import { useState, type ReactNode } from 'react'

/** The first entries of a list, and a button for the rest. The button stays, so the keyboard is not lost. */
export function Some<T>({ list, first, className, label, more, children }: { list: readonly T[]; first: number; className?: string; label: string; more?: string; children(item: T): ReactNode }) {
  const [isAll, setAll] = useState(false)
  return (
    <>
      <ul className={className} aria-label={label}>
        {(isAll ? list : list.slice(0, first)).map(children)}
      </ul>
      {list.length > first && (
        <button type="button" className="btn btn-small btn-ghost" aria-expanded={isAll} onClick={() => setAll(!isAll)}>
          {isAll ? 'Show fewer' : (more ?? `Show all ${list.length}`)}
        </button>
      )}
    </>
  )
}

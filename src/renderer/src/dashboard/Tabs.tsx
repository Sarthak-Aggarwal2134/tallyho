import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import type { Glow } from '../notices/useGlow'
import type { Tab } from '../store'

/** In the order of the work. Each has the number of its place. */
export const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'agents', label: 'Agents' },
  { id: 'plan', label: 'Plan' },
  { id: 'exploration', label: 'Exploration' },
  { id: 'graph', label: 'Graph' },
  { id: 'changes', label: 'Changes' },
  { id: 'testing', label: 'Testing' },
  { id: 'why', label: 'Why / Impact' }
]

/**
 * The numbered tabs: `01 Agents`, `02 Plan` and so on. `first` is another name for the first one, for what stands in
 * its panel now, and `firstGlow` how it glows for news in there while another tab is open. `right` holds the per-tab view switch
 * and "updated Ns ago". `marks`: what stands behind a tab's name.
 */
export function Tabs({ tab, onTab, first, firstGlow, marks, right }: { tab: Tab; onTab(t: Tab): void; first?: string; firstGlow?: Glow; marks?: Partial<Record<Tab, ReactNode>>; right?: ReactNode }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([])

  function onKey(e: KeyboardEvent, i: number): void {
    const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i - 1 + TABS.length) % TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : null
    if (next === null) return
    refs.current[next]?.focus()
    e.preventDefault()
  }

  return (
    <div className="tabs">
      <div className="tablist" role="tablist" aria-label="Dashboard">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            data-tour={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="tab-panel"
            tabIndex={tab === t.id ? 0 : -1}
            className={`tab${tab === t.id ? ' is-active' : ''} ${i === 0 && firstGlow ? firstGlow.className : ''}`.trimEnd()}
            style={i === 0 ? firstGlow?.style : undefined}
            onClick={() => onTab(t.id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            <b className="tab-num">{String(i + 1).padStart(2, '0')}</b> {(i === 0 && first) || t.label}
            {marks?.[t.id]}
          </button>
        ))}
      </div>
      {right && <div className="tabs-right">{right}</div>}
    </div>
  )
}

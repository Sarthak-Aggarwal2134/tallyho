// The guide (the "?" in the rail, and Settings → About): all that the app can do, in groups. "Show me" lights the place with the tour's
// spotlight.
import { useEffect, useId } from 'react'
import { Dialog } from '../tickets/Dialog'
import { FEATURES, GROUPS, type Feature } from './features'
import { Keys } from './Keys'
import { closeGuide, guideStore, showFromGuide, tourFromGuide } from './useGuide'
import { useTour } from './useTour'
import { BetaTag } from '../shell/BetaTag'

/** Every word that was typed is somewhere in what the guide says of the feature. */
export function findFeatures(typed: string): Feature[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  return FEATURES.filter((f) => {
    const text = [f.title, f.body, ...(f.keys ?? []), GROUPS.find((g) => g.id === f.group)?.label].join(' ').toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

const featuresOf = (n: number): string => (n === 1 ? '1 feature' : `${n} features`)

function Line({ feature: f, isNew }: { feature: Feature; isNew: boolean }) {
  return (
    <li className="guide-line" data-feature={f.id}>
      <div className="guide-text">
        <p className="guide-name">
          {f.title}
          {f.isBeta && (
            <>
              {' '}
              <BetaTag />
            </>
          )}
          {isNew && (
            <>
              {' '}
              <span className="guide-new">New</span>
            </>
          )}
          {f.keys && <Keys of={f.keys} />}
        </p>
        <p className="guide-body">{f.body}</p>
      </div>
      <button type="button" className="btn btn-small" aria-label={`Show me: ${f.title}`} onClick={() => showFromGuide(f)}>
        Show me
      </button>
    </li>
  )
}

function Panel() {
  const { start } = useTour()
  const typed = guideStore((s) => s.typed)
  const news = guideStore((s) => s.news)
  const groupId = useId()
  const isOnlyNew = guideStore((s) => s.isOnlyNew)
  const found = findFeatures(typed).filter((f) => !isOnlyNew || news.includes(f.id))
  return (
    <div className="guide">
      <div className="guide-top">
        <input
          className="guide-filter"
          type="text"
          aria-label="Filter the features"
          placeholder="Filter the features"
          spellCheck={false}
          autoComplete="off"
          value={typed}
          onChange={(e) => guideStore.setState({ typed: e.target.value })}
        />
        {news.length > 0 && (
          <button type="button" className={`btn guide-only${isOnlyNew ? ' is-on' : ''}`} aria-pressed={isOnlyNew} onClick={() => guideStore.setState({ isOnlyNew: !isOnlyNew })}>
            Only what is new
          </button>
        )}
        <button type="button" className="btn" onClick={() => tourFromGuide(start)}>
          Take the tour
        </button>
      </div>
      <span className="sr-only" role="status">
        {typed.trim() !== '' && `${featuresOf(found.length)} found`}
      </span>
      <div className="guide-list">
        {GROUPS.map((g) => {
          const lines = found.filter((f) => f.group === g.id)
          if (lines.length === 0) return null
          return (
            <section key={g.id} aria-labelledby={`${groupId}-${g.id}`}>
              <h3 id={`${groupId}-${g.id}`} className="guide-group">
                {g.label}
              </h3>
              <ul className="guide-lines">
                {lines.map((f) => (
                  <Line key={f.id} feature={f} isNew={news.includes(f.id)} />
                ))}
              </ul>
            </section>
          )
        })}
        {found.length === 0 && <p className="guide-none">Nothing found. Fewer letters find more.</p>}
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={closeGuide}>
          Close
        </button>
      </div>
    </div>
  )
}

function OpenGuide() {
  // Back from a feature: to its line. The dialog, whose effects run before these, has given the keyboard to the filter.
  useEffect(() => {
    const { at } = guideStore.getState()
    if (at !== null) document.querySelector<HTMLElement>(`.guide [data-feature="${at}"] button`)?.focus()
  }, [])
  return (
    <Dialog title="Guide" onClose={closeGuide}>
      <Panel />
    </Dialog>
  )
}

/** Shown while it is open. App renders it once. */
export function Guide() {
  return guideStore((s) => s.open) ? <OpenGuide /> : null
}

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { useUi } from '../store'
import { repoName, sameRepo } from '../util/repoPath'
import { repoTintIndex } from '../util/repoTint'

/** Up to this many tiles; with more repos the last place is a "+N" tile that opens a menu of the rest. */
const MAX_TILES = 3

function Avatar({ path }: { path: string }) {
  return (
    <span
      className="repo-avatar"
      aria-hidden="true"
      style={{ '--tint': `var(--repo-tint-${repoTintIndex(path)})`, '--tint-ink': `var(--repo-tint-ink-${repoTintIndex(path)})` } as CSSProperties}
    >
      {repoName(path).charAt(0).toUpperCase()}
    </span>
  )
}

/** Pinned repo tiles: a click filters the ticket list to that repo, a second click clears the filter. */
export function RepoTiles() {
  const repos = useUi((s) => s.settings?.repos)
  const filter = useUi((s) => s.repoFilter)
  const setFilter = useUi((s) => s.setRepoFilter)
  const [menuOpen, setMenuOpen] = useState(false)
  const moreRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    moreRef.current?.querySelector<HTMLElement>('[role="menuitemradio"]')?.focus()
    const onDown = (e: MouseEvent): void => {
      if (!moreRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menuOpen])

  if (!repos || repos.length === 0) return null

  const isOn = (path: string): boolean => filter !== null && sameRepo(filter, path)
  const toggle = (path: string): void => setFilter(isOn(path) ? null : path)
  const shown = repos.length > MAX_TILES ? repos.slice(0, MAX_TILES - 1) : repos
  const rest = repos.slice(shown.length)
  const chosenInRest = rest.find((r) => isOn(r.path))

  function onMenuKey(e: KeyboardEvent<HTMLUListElement>): void {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
    const i = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      setMenuOpen(false)
      moreRef.current?.querySelector<HTMLElement>('.repo-tile')?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
    }
  }

  return (
    <div className="repo-tiles" role="group" aria-label="Repos">
      {shown.map((r) => (
        <button key={r.path} type="button" className={`repo-tile${isOn(r.path) ? ' is-active' : ''}`} aria-pressed={isOn(r.path)} title={r.path} onClick={() => toggle(r.path)}>
          <Avatar path={r.path} />
          <span className="repo-name">{repoName(r.path)}</span>
        </button>
      ))}
      {rest.length > 0 && (
        <div
          className="repo-more"
          ref={moreRef}
          onBlur={(e) => {
            // Another window in front takes the keyboard from the whole page, and gives it back.
            if ((e.relatedTarget !== null || document.hasFocus()) && !e.currentTarget.contains(e.relatedTarget)) setMenuOpen(false)
          }}
        >
          <button
            type="button"
            className={`repo-tile is-more${chosenInRest ? ' is-active' : ''}`}
            aria-label={`${rest.length} more repos`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title={chosenInRest ? `Showing ${repoName(chosenInRest.path)}` : undefined}
            onClick={() => setMenuOpen((v) => !v)}
          >
            {`+${rest.length}`}
          </button>
          {menuOpen && (
            <ul className="repo-menu" role="menu" aria-label="More repos" onKeyDown={onMenuKey}>
              {rest.map((r) => (
                <li key={r.path} role="none">
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={isOn(r.path)}
                    className="repo-menu-item"
                    title={r.path}
                    onClick={() => {
                      toggle(r.path)
                      setMenuOpen(false)
                    }}
                  >
                    {repoName(r.path)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

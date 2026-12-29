// "New since you last looked": once for each guide, to somebody who has seen an older one. It stands under the list, in a place of its
// own, so it lies over nothing. It is no dialog and never takes the keyboard. The dot on "?" stays until what is new was looked at.
import { useEffect, type MouseEvent } from 'react'
import { create } from 'zustand'
import { getApi } from '../api'
import { useSidebarPlace } from '../shell/sidebarPlace'
import { questionIsNext } from '../watcher/slackQuestion'
import { TOUR_VERSION } from './tourSteps'
import type { Feature } from './features'
import { showNews } from './useGuide'
import { tourStore, useNews, useTestRun } from './useTour'

/**
 * What helps most, the best first. The card names three of what is new, by this order and then by that of the guide. A new feature that
 * many people wait for goes in here, and nothing else has to be done for it.
 */
export const MOST_USEFUL = ['board', 'matches', 'testing', 'joined', 'changes', 'slack-reply', 'questions', 'create-jira', 'slack-groups', 'session-loads', 'code-tool', 'plan', 'folders', 'done-folder', 'why-chat', 'usage', 'search', 'columns']
const NAMED = 3
export function topOf(news: Feature[]): Feature[] {
  const rank = (f: Feature): number => MOST_USEFUL.indexOf(f.id)
  const [ranked, others] = [news.filter((f) => MOST_USEFUL.includes(f.id)), news.filter((f) => !MOST_USEFUL.includes(f.id))]
  return [...ranked.toSorted((a, b) => rank(a) - rank(b)), ...others].slice(0, NAMED)
}
export const moreWords = (count: number): string | undefined => (count > NAMED ? `and ${count - NAMED} more in the guide` : undefined)

/** Exported for tests, which reset it between cases. */
export const newsStore = create<{ open: boolean }>()(() => ({ open: false }))

/**
 * The number of the last guide whose card was shown. Kept by the window, as the sizes and the columns are, and not in the settings: it
 * says only that the card came, and `onboarding.tourSeen` whether what is new was looked at.
 */
const KEY = 'td.newsTold'
function wasTold(): boolean {
  try {
    return Number(localStorage.getItem(KEY)) >= TOUR_VERSION
  } catch {
    // Without a memory it would come at every start.
    return true
  }
}
function setTold(): void {
  try {
    localStorage.setItem(KEY, String(TOUR_VERSION))
  } catch {
    // As above.
  }
}

/** Another dialog may close without App hearing of it, so while the card waits the window looks again this often. */
const LOOK_AGAIN_MS = 1000

/** Lets the card come once nothing else is there or about to come. `ready`: App shows no welcome, no dialog of its own and no tour. */
function useNewsCard(ready: boolean, hasNews: boolean): void {
  const testRun = useTestRun()
  useEffect(() => {
    if (!ready || !hasNews || testRun !== false || wasTold()) return
    let live = true
    let timer: ReturnType<typeof setInterval> | undefined
    const look = (): boolean => {
      if (!document.hasFocus() || questionIsNext() || tourStore.getState().open || document.querySelector('[aria-modal="true"]')) return false
      setTold()
      newsStore.setState({ open: true })
      return true
    }
    // Only main's first word says whether the question about Slack is still to come.
    const begin = (): void => {
      if (live && !look()) timer = setInterval(() => look() && clearInterval(timer), LOOK_AGAIN_MS)
    }
    getApi().watcher.status().then(begin, begin)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [ready, hasNews, testRun])
}

/** The button that is pressed goes with the card. The keyboard goes on at "?", which has the dot, if it was in here. */
function handOn(e: MouseEvent): void {
  if (e.currentTarget.closest('.news')?.contains(document.activeElement)) document.querySelector<HTMLElement>('[data-guide-button]')?.focus()
}

export function NewsCard({ ready }: { ready: boolean }) {
  const fresh = useNews()
  const count = fresh.length
  const open = newsStore((s) => s.open)
  // In a hidden sidebar nobody would see it, and it comes only once.
  const isAway = useSidebarPlace() === 'away'
  useNewsCard(ready && !isAway, count > 0)
  if (!open || count === 0) return null
  return (
    // A press with the pointer leaves the keyboard where it is.
    <section className="news" aria-label="What is new" onMouseDown={(e) => e.preventDefault()}>
      <div className="news-text" role="status">
        <p className="news-title">New since you last looked</p>
        <ul className="news-list">
          {topOf(fresh).map((f) => (
            <li key={f.id}>{f.title}</li>
          ))}
        </ul>
        {moreWords(count) && <p className="news-more">{moreWords(count)}</p>}
      </div>
      <div className="news-actions">
        <button
          type="button"
          className="btn btn-small btn-ghost"
          onClick={(e) => {
            handOn(e)
            newsStore.setState({ open: false })
          }}
        >
          Not now
        </button>
        <button
          type="button"
          className="btn btn-small btn-primary"
          onClick={(e) => {
            handOn(e)
            newsStore.setState({ open: false })
            showNews()
          }}
        >
          Open the guide
        </button>
      </div>
    </section>
  )
}

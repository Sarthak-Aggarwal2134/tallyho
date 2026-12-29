// The small mark on the other view of a tab: there stands something that the user has not opened yet. One mark with one meaning, for the
// story of a change (change/StoryMark.tsx) and for the overview of Why / Impact (why/OverviewMark.tsx).
import type { JSX } from 'react'

/** What was opened last, by ticket. It outlives the window, or each launch would mark all of it again. */
export function createOpened(key: string): { has(id: string, what: unknown): boolean; note(id: string, what: unknown): void } {
  const read = (): Record<string, string> => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
      return typeof saved === 'object' && saved !== null && !Array.isArray(saved) ? (saved as Record<string, string>) : {}
    } catch {
      return {}
    }
  }
  return {
    has: (id, what) => read()[id] === nameOf(what),
    note(id, what) {
      const [all, name] = [read(), nameOf(what)]
      if (all[id] === name) return
      try {
        localStorage.setItem(key, JSON.stringify({ ...all, [id]: name }))
      } catch {
        // Without storage the mark stays, which costs nothing.
      }
    }
  }
}

/** A short name for it, by its words: sent again it is the same one. Two that share it would only lack a mark. */
function nameOf(what: unknown): string {
  const text = JSON.stringify(what)
  let n = 0
  for (let i = 0; i < text.length; i++) n = (Math.imul(n, 31) + text.charCodeAt(i)) | 0
  return `${text.length}.${n}`
}

export const OpenedMark = (): JSX.Element => (
  <>
    <span className="preset-mark" aria-hidden="true" />
    <span className="sr-only">, with something you have not opened</span>
  </>
)

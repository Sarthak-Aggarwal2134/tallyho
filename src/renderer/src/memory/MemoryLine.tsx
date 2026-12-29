import { useState, type ReactNode } from 'react'
import { untold } from '@shared/memory'
import type { HeadLine } from '../dashboard/HeadLines'
import { noRepeat } from '../terminal/presses'
import { useMinuteClock } from '../util/useMinuteClock'
import { CheckpointDialog } from './CheckpointDialog'
import { markRead, useMemory } from './memoryStore'
import { lineWords, SEE } from './memoryWords'

/** Under the ticket's header after a shortening, until it was read or put away. After that the meter's card still has the way there. */
export function useMemoryLine(ticketId: string): { line?: HeadLine; dialog?: ReactNode } {
  const now = useMinuteClock()
  const memory = useMemory(ticketId)
  const [read, setRead] = useState<string | null>(null)
  const news = memory && untold(memory)
  // It goes with the line, which is behind the dialog meanwhile.
  if (read !== null) return { dialog: <CheckpointDialog ticketId={ticketId} id={read} onClose={() => setRead(null)} /> }
  if (!news) return {}
  return {
    line: {
      id: 'memory',
      kind: 'memory',
      about: news.id,
      words: lineWords(news, now),
      ways: (
        <button
          type="button"
          className="btn btn-small btn-primary"
          onKeyDown={noRepeat}
          onClick={() => {
            // The button goes with the line, and the keyboard is not left in nothing.
            document.querySelector<HTMLElement>('.memory-meter')?.focus()
            setRead(news.id)
          }}
        >
          {SEE}
        </button>
      ),
      onPutAway: () => markRead(ticketId, news.id),
      backTo: '.memory-meter'
    }
  }
}

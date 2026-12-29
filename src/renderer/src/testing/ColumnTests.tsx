// The small node in the header of a column, with a few words: a column has no tabs, so a press opens the page at Testing.
import { signOf, shortLine } from './testingWords'
import { askForTab } from '../dashboard/askTab'
import { TestNode } from './TestNode'
import { useTesting } from './testingStore'

export function ColumnTests({ ticketId, ticketKey, onOpen }: { ticketId: string; ticketKey: string; /** Opens the page of the ticket. */ onOpen(): void }) {
  const testing = useTesting(ticketId)
  if (testing.steps.length === 0) return null
  const line = shortLine(testing)
  return (
    <button
      type="button"
      className="column-tests"
      title={`${line}. Open Testing`}
      aria-label={`${line}. Open Testing of ${ticketKey}`}
      // Held down, Enter would press whatever takes its place.
      onKeyDown={(e) => e.repeat && e.key === 'Enter' && e.preventDefault()}
      onClick={() => {
        askForTab(ticketId, 'testing')
        onOpen()
      }}
    >
      <TestNode state={signOf(testing)} isSmall />
      <span>{line}</span>
    </button>
  )
}

// In the app, in the header of a tab: the button that opens it in a window of its own.
import { getApi } from '../api'
import { spotOf } from '../dashboard/board/spots'
import { Icon } from '../shell/Icon'
import { usePhone } from '../shell/usePhone'
import { noRepeat } from '../terminal/presses'

/** One that is there already comes to the front, a board at the place that is shown here. If there can be no more, main says so. */
export function OwnPageButton({ ticketId, page }: { ticketId: string; page: 'graph' | 'board' }) {
  if (usePhone()) return null
  const name = `Open the ${page} in its own window`
  return (
    <button type="button" className="own-page-button" aria-label={name} title={name} data-tour="own-graph" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && void getApi().popouts.openOwnPage(ticketId, page, page === 'board' ? spotOf(ticketId) : undefined).catch(() => undefined)}>
      <Icon name="picture-in-picture-2" size={13} />
      Own window
    </button>
  )
}

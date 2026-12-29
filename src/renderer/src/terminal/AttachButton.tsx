import { PASTE_REFUSED } from '@shared/ipc'
import { Icon } from '../shell/Icon'
import { useUi } from '../store'
import { noRepeat } from './presses'
import { chooseFiles, takesFiles } from './useDropAndPaste'

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)
const HOW = `Attach images or files. You can also paste (${isMac ? '⌘V' : 'Ctrl V'}) or drop them here.`

/** Images and files into the ticket's terminal, chosen in the Mac's window. `name`: where there is no room for the word, its name. */
export function AttachButton({ ticketId, className, name }: { ticketId: string; className: string; name?: string }) {
  const canTake = useUi((s) => takesFiles(s, ticketId))
  return (
    <button
      type="button"
      className={className}
      aria-label={name}
      title={canTake ? HOW : PASTE_REFUSED.notRunning}
      disabled={!canTake}
      data-tour="attach"
      onKeyDown={noRepeat}
      onClick={(e) => {
        if (e.detail > 1) return
        // Of several columns the press is meant for this one.
        if (useUi.getState().selectedId !== ticketId) useUi.getState().select(ticketId)
        chooseFiles(ticketId)
      }}
    >
      <Icon name="paperclip" size={13} />
      {name === undefined && 'Attach'}
    </button>
  )
}

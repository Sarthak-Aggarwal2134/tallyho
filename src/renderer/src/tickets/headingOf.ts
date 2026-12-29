import { isPhone } from '../shell/usePhone'
import { selectRowStatus, useUi, type ListView, type UiState } from '../store'
import { folderDoneId, folderId, folderOf, type HeadingId } from './folders'
import { groupOf } from './searchTickets'

/** The view that is drawn: below 900 px the strip of tickets has no folders, whatever was chosen. */
export const drawnView = (listView: ListView, phone: boolean): ListView => (phone ? 'status' : listView)

/** The heading that a ticket of the store stands under now, whether its row can be seen or not. */
export function headingOf(s: UiState, id: string): HeadingId {
  const folder = drawnView(s.listView, isPhone()) === 'folders' ? folderOf(s.tickets, id, s.ownFolders) : undefined
  return folder === undefined ? groupOf(s.tickets[id]!, selectRowStatus(s, id)) : folderId(folder)
}

/** Opens what the row of a ticket is folded away in: its folder, the done ones there, or its group. */
export function showRow(id: string): void {
  const ui = useUi.getState()
  const t = ui.tickets[id]
  if (!t) return
  const heading = headingOf(ui, id)
  if (heading === 'done') ui.setDoneOpen(true)
  else if (heading === 'mentions') ui.setMentionsOpen(true)
  else if (heading.startsWith('folder:')) {
    ui.setFolderOpen(heading, true)
    if (t.done) ui.setFolderOpen(folderDoneId(heading.slice('folder:'.length)), true)
  }
}

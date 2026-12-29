import { noticeStore } from '../notices/noticeStore'
import { UnreadDot } from '../notices/UnreadDot'
import { selectNeedsYou, selectNeedYou, selectUnsaved, useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { Icon } from './Icon'
import { SIDEBAR_KEYS, SIDEBAR_SHORTCUT } from './shortcuts'
import { setSidebarHidden } from './sidebarPlace'

/** Hides the sidebar and brings it back. While it is hidden this says what would be seen there: how many tickets need you, other news, and that something in Settings is not saved. */
export function SidebarButton() {
  const hidden = useUi((s) => s.sidebarHidden)
  const needYou = useUi((s) => (s.sidebarHidden ? selectNeedYou(s) : 0))
  const unread = noticeStore((s) => s.unread)
  const hasNews = useUi((s) => s.sidebarHidden && Object.keys(unread).some((id) => id in s.tickets && !selectNeedsYou(s, id)))
  const isUnsaved = useUi((s) => s.sidebarHidden && selectUnsaved(s))
  /** In Settings the key saves. */
  const hasKey = useUi((s) => s.view !== 'settings')
  const words = [hidden ? 'Show sidebar' : 'Hide sidebar', needYou > 0 && (needYou === 1 ? '1 ticket needs you' : `${needYou} tickets need you`), hasNews && (needYou > 0 ? 'other news' : 'unread news'), isUnsaved && 'unsaved changes in Settings'].filter(Boolean).join(', ')
  return (
    <button
      type="button"
      className="sidebar-toggle"
      data-tour="sidebar"
      aria-label={words}
      title={hasKey ? `${words} (${SIDEBAR_SHORTCUT})` : words}
      aria-keyshortcuts={hasKey ? SIDEBAR_KEYS : undefined}
      onKeyDown={noRepeat}
      onClick={() => setSidebarHidden(!hidden)}
    >
      <span className="sidebar-icon">
        <Icon name="panel-left" size={15} />
        {isUnsaved && <span className="unsaved-dot" aria-hidden="true" />}
      </span>
      {needYou > 0 && (
        <span className="sidebar-needs" aria-hidden="true">
          <span className="sb-dot is-needs" />
          {needYou}
        </span>
      )}
      {hasNews && (
        <span className="sidebar-news" aria-hidden="true">
          <UnreadDot needsYou={false} />
        </span>
      )}
    </button>
  )
}

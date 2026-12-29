const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)

/** How the window's own shortcuts read on this platform (appKeys.ts), and as `aria-keyshortcuts`. */
export const SIDEBAR_SHORTCUT = isMac ? '⌘S' : 'Ctrl S'
export const SIDEBAR_KEYS = isMac ? 'Meta+S' : 'Control+S'
/** The same key while Settings is open. */
export const SAVE_SHORTCUT = SIDEBAR_SHORTCUT
export const SAVE_KEYS = SIDEBAR_KEYS
export const NEW_TICKET_SHORTCUT = isMac ? '⌘T' : 'Ctrl T'
export const NEW_TICKET_KEYS = isMac ? 'Meta+T' : 'Control+T'

/** What sends what somebody has written: an answer in Slack, or a new ticket. Enter alone never does. */
export const SEND_KEYS = isMac ? '⌘Enter' : 'Ctrl+Enter'
export const SEND_ARIA = isMac ? 'Meta+Enter' : 'Control+Enter'
interface Pressed {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  nativeEvent: { isComposing: boolean }
}
/** The same key on the heading of a folder: it opens the page of that folder. */
export const PAGE_SHORTCUT = SEND_KEYS
export const PAGE_KEYS = SEND_ARIA
export const isSendKey = (e: Pressed): boolean => e.key === 'Enter' && (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing
export const isPageKey = isSendKey

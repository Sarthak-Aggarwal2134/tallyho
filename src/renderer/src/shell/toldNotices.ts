// Which file notices were shown as a toast and answered. Session storage lives as long as the window, so ⌘R keeps it and the
// next start of the app shows them again.
const KEY = 'td.toldNotices'

export function readTold(): string[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter((n): n is string => typeof n === 'string') : []
  } catch {
    return []
  }
}

export function writeTold(told: readonly string[]): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(told))
  } catch {
    // Blocked storage: a reload shows them again.
  }
}

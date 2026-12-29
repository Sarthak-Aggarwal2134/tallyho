// What the window may ask the system for. Electron asks in two places: a check, which counts as a yes when nobody answers it, and a
// request. The list of the installed fonts goes by the check alone (seen in Electron 45), so both are answered here.
import type { Session } from 'electron'

/** Only the app's own page (`isOwn`), and only the names of the fonts on this Mac, which Settings asks for after a click. */
export function allowFontsAlone(session: Pick<Session, 'setPermissionRequestHandler' | 'setPermissionCheckHandler'>, isOwn: (url: string) => boolean): void {
  const isAllowed = (permission: string, { requestingUrl, isMainFrame }: { requestingUrl?: string; isMainFrame: boolean }): boolean =>
    permission === 'local-fonts' && isMainFrame && requestingUrl !== undefined && isOwn(requestingUrl)
  session.setPermissionRequestHandler((_wc, permission, answer, details) => answer(isAllowed(permission, details)))
  session.setPermissionCheckHandler((_wc, permission, _origin, details) => isAllowed(permission, details))
}

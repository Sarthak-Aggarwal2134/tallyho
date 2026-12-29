import { describe, expect, it, vi } from 'vitest'
import { allowFontsAlone } from '../../src/main/permissions'
import { isOwnPage } from '../../src/main/openLink'

const PAGE = 'file:///app/out/renderer/index.html'
type Request = (wc: { getURL(): string } | null, permission: string, cb: (ok: boolean) => void, details: { requestingUrl: string; isMainFrame: boolean }) => void
type Check = (wc: { getURL(): string } | null, permission: string, origin: string, details: { requestingUrl?: string; isMainFrame: boolean }) => boolean

/** Both ways that Electron asks: with a question of the page, and before it, where no answer at all is a yes. */
function asked(isOwn = (url: string) => isOwnPage(url, PAGE, undefined)) {
  let request: Request = () => undefined
  let check: Check = () => true
  allowFontsAlone({ setPermissionRequestHandler: (h) => void (request = h as unknown as Request), setPermissionCheckHandler: (h) => void (check = h as unknown as Check) }, isOwn)
  return (permission: string, requestingUrl: string, isMainFrame = true): boolean[] => {
    const cb = vi.fn<(ok: boolean) => void>()
    request(null, permission, cb, { requestingUrl, isMainFrame })
    expect(cb).toHaveBeenCalledTimes(1)
    return [cb.mock.calls[0]![0], check(null, permission, 'file:///', { requestingUrl, isMainFrame })]
  }
}

describe('what the window may ask the system for', () => {
  it('its own page: the list of the installed fonts, and nothing else', () => {
    const ask = asked()
    expect(ask('local-fonts', PAGE)).toEqual([true, true])
    const others = ['media', 'geolocation', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'openExternal', 'fileSystem', 'hid', 'serial', 'usb', 'display-capture', 'idle-detection', 'unknown', '']
    for (const permission of others) expect(ask(permission, PAGE), permission).toEqual([false, false])
  })
  it('any other page, and a frame inside it: nothing', () => {
    const ask = asked()
    for (const url of ['file:///app/out/renderer/other.html', 'file:///', 'https://example.com/', '']) expect(ask('local-fonts', url), url).toEqual([false, false])
    expect(ask('local-fonts', PAGE, false)).toEqual([false, false])
  })
  it('a check that does not say who asks is refused', () => {
    let check: Check = () => true
    allowFontsAlone({ setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: (h) => void (check = h as unknown as Check) }, () => true)
    expect(check(null, 'local-fonts', 'file:///', { isMainFrame: true })).toBe(false)
  })
})

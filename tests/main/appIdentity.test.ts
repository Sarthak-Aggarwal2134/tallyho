import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { APP_ID, APP_NAME, chooseDataFolder, identity } from '../../src/main/identity'
import { OLD_ID } from '../../src/shared/oldNames'

const root = resolve(import.meta.dirname, '../..')

let home: string
beforeEach(() => void (home = mkdtempSync(join(tmpdir(), 'td-home-'))))
afterEach(() => {
  chmodSync(join(home, existsSync(join(home, OLD_ID)) ? OLD_ID : ''), 0o700)
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
})

/**
 * Electron's naming as measured on Electron 45: `userData` is built from the app's name the first time it is needed, a folder that
 * the launch names (`--user-data-dir`) goes before that, and the Keychain item has the name that the app has when it is ready.
 */
function fakeApp(o: { named?: string } = {}) {
  let name = (JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { name: string }).name
  let set = o.named
  const asked: string[] = []
  return {
    asked,
    commandLine: { hasSwitch: (which: string): boolean => which === 'user-data-dir' && o.named !== undefined },
    getPath: (which: 'appData' | 'userData'): string => {
      asked.push(which)
      return which === 'appData' ? home : (set ??= join(home, name))
    },
    setPath: (_which: 'userData', p: string): void => void (set = p),
    setName: (n: string): void => void (name = n),
    /** What a start of the app has: the folder, and the name of its item in the Keychain. */
    atReady: (): { folder: string; keychain: string } => ({ folder: (set ??= join(home, name)), keychain: name })
  }
}
const put = (path: string, text = '{}'): void => {
  mkdirSync(dirname(join(home, path)), { recursive: true })
  writeFileSync(join(home, path), text)
}
function start(): { folder: string; keychain: string } {
  const app = fakeApp()
  chooseDataFolder(app)
  return app.atReady()
}
const OLD = () => ({ folder: join(home, OLD_ID), keychain: OLD_ID })
const NEW = () => ({ folder: join(home, APP_ID), keychain: APP_ID })

describe('app identity', () => {
  it('has its name in every title, and one id for the package, the folder and the Keychain', () => {
    expect(identity(APP_NAME)).toEqual({ name: 'Tallyho', title: 'Tallyho' })
    expect(APP_ID).toBe('tallyho')
    expect(JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))).toMatchObject({ name: APP_ID })
    // Spelled out here: whoever has the app from before has exactly this folder.
    expect(OLD_ID).toBe('ticket-dashboard')
  })

  describe('the folder of somebody who had the app before', () => {
    it.each([
      ['settings', 'settings.json'],
      ['settings that cannot be read', 'settings.json', '{"theme":'],
      ['a ticket', 'tickets/1b2c/ticket.json'],
      ['a saved sign-in alone', 'jira.bin', 'x'],
      ['a theme of their own', 'themes/mine.json'],
      ['a prompt pack', 'prompt-packs/mine.json']
    ])('with %s is gone on with, under the old name until ready', (_what, file, text?: string) => {
      put(`${OLD_ID}/${file}`, text)
      expect(start()).toEqual(OLD())
      // Nothing is moved, copied or made.
      expect(existsSync(join(home, APP_ID))).toBe(false)
      expect(readFileSync(join(home, OLD_ID, file), 'utf8')).toBe(text ?? '{}')
    })

    it('goes before a new one that has tickets too, so that it is the same folder at every start', () => {
      put(`${OLD_ID}/tickets/1b2c/ticket.json`)
      put(`${APP_ID}/tickets/9d8e/ticket.json`)
      put(`${APP_ID}/settings.json`)
      expect(start()).toEqual(OLD())
    })

    it('that cannot be looked into counts as one with tickets: an empty app would say that they are gone', () => {
      put(`${OLD_ID}/tickets/1b2c/ticket.json`)
      chmodSync(join(home, OLD_ID), 0o000)
      expect(start()).toEqual(OLD())
    })

    it('can stand elsewhere behind a link', () => {
      put('elsewhere/settings.json')
      symlinkSync(join(home, 'elsewhere'), join(home, OLD_ID))
      expect(start()).toEqual(OLD())
    })

    it('that has only what a browser leaves, and folders of the app without anything in them, is not', () => {
      for (const left of ['Local State', 'Preferences', 'Crashpad/settings.dat', 'Cache/index', 'plugin/.mcp.json', 'tickets/.DS_Store']) put(`${OLD_ID}/${left}`)
      mkdirSync(join(home, OLD_ID, 'themes'))
      expect(start()).toEqual(NEW())
    })
  })

  it('without an old folder both are called tallyho, at the first start and at the next', () => {
    expect(start()).toEqual(NEW())
    put(`${APP_ID}/settings.json`)
    expect(start()).toEqual(NEW())
  })

  describe('a folder that the launch names itself', () => {
    it('always wins, and the folder of the user is not even looked for', () => {
      put(`${OLD_ID}/settings.json`)
      const app = fakeApp({ named: '/elsewhere/profile' })
      chooseDataFolder(app)
      expect(app.atReady().folder).toBe('/elsewhere/profile')
      expect(app.asked).not.toContain('appData')
    })

    it('has the old name in the Keychain, as nobody can tell whether the token in it is from before', () => {
      const app = fakeApp({ named: '/elsewhere/profile' })
      chooseDataFolder(app)
      expect(app.atReady().keychain).toBe(OLD_ID)
    })

    it('is the throwaway one of a smoke, picture or end-to-end run, before a named one', () => {
      put(`${OLD_ID}/settings.json`)
      const app = fakeApp({ named: '/elsewhere/profile' })
      chooseDataFolder(app, '/tmp/throwaway')
      expect(app.atReady()).toEqual({ folder: '/tmp/throwaway', keychain: APP_ID })
      expect(app.asked).toEqual([])
    })
  })

  it('index.ts chooses in the first moment, before anything that waits, and has the new name only after ready', () => {
    // Electron names the Keychain item behind safeStorage (the saved Jira token) between the first run of this file and ready. A name
    // that is set too late looks for the token under another one, and says that none is saved.
    const src = readFileSync(resolve(root, 'src/main/index.ts'), 'utf8')
    const main = src.slice(src.indexOf('async function main()'))
    const choice = main.indexOf('chooseDataFolder(app')
    const ready = main.indexOf('await app.whenReady()')
    expect(choice).toBeGreaterThan(-1)
    expect(main.indexOf('await ')).toBe(ready)
    expect(ready).toBeGreaterThan(choice)
    expect(main.indexOf('app.setName(id.name)')).toBeGreaterThan(ready)
    expect(src.match(/setName\(/g)).toHaveLength(1)
    expect(src).toMatch(/title: id\.title/)
    expect(src).toMatch(/process\.platform === 'darwin'[^\n]*app\.dock/)
  })

  it('the window opens where it was, as Electron keeps it: for that it needs a name, which stays', () => {
    const src = readFileSync(resolve(root, 'src/main/index.ts'), 'utf8')
    expect(src).toMatch(/new BrowserWindow\({\s*\.\.\.options,\s*windowStatePersistence: true,/)
    expect(src).toMatch(/openWindow\({ name: 'main',/)
  })

  it('ships a 1024 px RGBA app icon next to its SVG source', () => {
    const png = readFileSync(resolve(root, 'resources/icon.png'))
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG')
    // IHDR: width and height (big-endian), then bit depth and colour type (6 = RGBA).
    expect(png.readUInt32BE(16)).toBe(1024)
    expect(png.readUInt32BE(20)).toBe(1024)
    expect(png[25]).toBe(6)
    expect(readFileSync(resolve(root, 'resources/icon.svg'), 'utf8')).toMatch(/<svg[^>]*viewBox="0 0 1024 1024"/)
  })
})

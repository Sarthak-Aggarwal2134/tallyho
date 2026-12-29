// The app's name and window title (spec §5.0 "App identity"), and where its data is.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { OLD_ID } from '@shared/oldNames'

export const APP_NAME = 'Tallyho'
/** The same in package.json, in the name of the data folder and in that of the Keychain item. */
export const APP_ID = 'tallyho'

export function identity(appName: string): { name: string; title: string } {
  return { name: appName, title: appName }
}

/** The parts of Electron's `app` that the choice touches. */
export interface NamedApp {
  commandLine: { hasSwitch(name: string): boolean }
  getPath(name: 'appData' | 'userData'): string
  setPath(name: 'userData', path: string): void
  setName(name: string): void
}

/** What a person would miss. A browser's own files and what the app writes anew at each start are none of it. */
const FILES = ['settings.json', 'jira.bin']
const FOLDERS = ['tickets', 'themes', 'prompt-packs']

/** Only names are read. One that cannot be looked into counts as full: an empty app would say that the tickets are gone. */
function holdsData(folder: string): boolean {
  const inside = (path: string): string[] => {
    try {
      return readdirSync(path).filter((name) => !name.startsWith('.'))
    } catch (e) {
      if (['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) return []
      throw e
    }
  }
  try {
    return inside(folder).some((name) => FILES.includes(name) || (FOLDERS.includes(name) && inside(join(folder, name)).length > 0))
  } catch {
    return true
  }
}

/**
 * Where the data is, and the name that the Keychain item behind safeStorage has. Electron makes both from the app's name: the folder when it
 * is first needed, the item right before ready (measured on Electron 45). So this comes first of all, and waits for nothing.
 *
 * Somebody who had the app under its old name goes on in the same folder and with the same item, and nothing is moved or copied. That
 * holds also when there is a folder of the new name: the app would else open another one from one start to the next.
 *
 * `throwaway`: that of a test run. Neither with it nor with a folder that the launch names (`--user-data-dir`) is the user's own looked for. In a
 * named one the item keeps its old name for good: there can be a token from before in it, and nothing says so.
 */
export function chooseDataFolder(app: NamedApp, throwaway?: string): void {
  const isNamed = throwaway === undefined && app.commandLine.hasSwitch('user-data-dir')
  const old = throwaway === undefined && !isNamed ? join(app.getPath('appData'), OLD_ID) : undefined
  const isOld = old !== undefined && holdsData(old)
  app.setPath('userData', throwaway ?? (isNamed ? app.getPath('userData') : isOld ? old : join(app.getPath('appData'), APP_ID)))
  app.setName(isNamed || isOld ? OLD_ID : APP_ID)
}

import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ThemeInfo } from '@shared/ipc'
import type { Theme } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import { createThemeStore } from '../../src/main/themes/themeStore'

let root: string
let dir: string
let outside: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-themes-'))
  dir = join(root, 'themes')
  outside = join(root, 'elsewhere')
  await mkdir(dir)
  await mkdir(outside)
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

/** A valid dark theme with only the core colours; readable, and its accent stands apart from the status colours. */
function userTheme(colors: Partial<Theme['colors']> = {}, over: Partial<Theme> = {}): Theme {
  return {
    format: 1,
    id: 'ocean',
    name: 'Ocean',
    type: 'dark',
    author: 'Sam Doe',
    license: 'MIT',
    source: 'https://example.com/ocean',
    colors: {
      background: '#101010',
      backdrop: '#000000',
      surface: '#181818',
      surfaceAlt: '#202020',
      border: '#333333',
      text: '#eeeeee',
      textMuted: '#aaaaaa',
      accent: '#ff8800',
      accentText: '#000000',
      danger: '#ff5555',
      warning: '#ffcc00',
      success: '#33cc66',
      info: '#aa88ff',
      ...colors
    },
    ...over
  }
}

const put = (name: string, value: unknown): Promise<void> => writeFile(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value))
const userEntries = (list: ThemeInfo[]): ThemeInfo[] => list.filter((t) => t.origin === 'user')
const byFile = (list: ThemeInfo[], file: string): ThemeInfo | undefined => list.find((t) => t.file === file)

describe('createThemeStore: list', () => {
  it('list returns builtins + valid user themes + invalid ones with reasons', async () => {
    await put('ocean.json', userTheme())
    await put('broken.json', userTheme({ accent: 'red' }, { id: 'broken' }))
    await put('garbage.json', 'not json at all')
    await put('nord.json', userTheme({}, { id: 'nord', name: 'My Nord' }))
    await put('notes.txt', 'not a theme, never listed')
    const list = await createThemeStore(dir).list()

    // Built-ins first, in their own order, each with its data and no problems.
    const builtins = list.slice(0, BUILTIN_THEMES.length)
    expect(builtins.map((t) => t.id)).toEqual(BUILTIN_THEMES.map((t) => t.id))
    for (const [i, t] of builtins.entries()) {
      expect(t.origin).toBe('builtin')
      expect(t.problems).toEqual([])
      expect(t.theme).toEqual(BUILTIN_THEMES[i])
    }

    // Then every .json file in the folder, by file name; other files are not themes.
    expect(userEntries(list).map((t) => t.file)).toEqual(['broken.json', 'garbage.json', 'nord.json', 'ocean.json'])
    expect(list).toHaveLength(BUILTIN_THEMES.length + 4)

    const ocean = byFile(list, 'ocean.json')
    expect(ocean).toMatchObject({ id: 'ocean', name: 'Ocean', type: 'dark', author: 'Sam Doe', license: 'MIT', source: 'https://example.com/ocean', origin: 'user', problems: [] })
    expect(ocean?.theme).toEqual(userTheme())

    // Invalid files are listed under their file name with a plain reason, and carry no theme data.
    expect(byFile(list, 'broken.json')).toMatchObject({ id: 'broken.json', name: 'broken.json', origin: 'user', problems: ['colors.accent: expected a hex colour'] })
    expect(byFile(list, 'broken.json')?.theme).toBeUndefined()
    expect(byFile(list, 'garbage.json')?.problems).toEqual(['The theme file is not valid JSON.'])

    // A built-in wins an id collision; the file is listed with the reason.
    const clash = byFile(list, 'nord.json')
    expect(clash?.problems).toEqual(['Same id as a built-in theme'])
    expect(clash?.theme).toBeUndefined()
    expect(list.filter((t) => t.theme?.id === 'nord')).toEqual([builtins.find((t) => t.id === 'nord')])
  })

  it('without a themes folder, lists the built-ins only (and creates nothing)', async () => {
    const missing = join(root, 'not-yet')
    const list = await createThemeStore(missing).list()
    expect(list.map((t) => t.id)).toEqual(BUILTIN_THEMES.map((t) => t.id))
    await expect(readdir(missing)).rejects.toThrow()
  })

  it('low-contrast user theme loads with "Low contrast" warning', async () => {
    await put('dim.json', userTheme({ text: '#202020' }, { id: 'dim', name: 'Dim' }))
    const dim = byFile(await createThemeStore(dir).list(), 'dim.json')
    expect(dim?.problems).toEqual(['Low contrast'])
    // It still loads: warnings never block a theme.
    expect(dim?.theme?.id).toBe('dim')
  })

  it('accent equal to success gets "Accent matches a status colour"', async () => {
    await put('same.json', userTheme({ accent: '#33cc66' }, { id: 'same', name: 'Same' }))
    const same = byFile(await createThemeStore(dir).list(), 'same.json')
    expect(same?.problems).toContain('Accent matches a status colour')
    expect(same?.theme?.id).toBe('same')
  })

  it('re-validates on every list: a file edited after import is judged again', async () => {
    const store = createThemeStore(dir)
    await put('ocean.json', userTheme())
    expect(byFile(await store.list(), 'ocean.json')?.problems).toEqual([])
    await put('ocean.json', userTheme({ accent: 'url(https://example.com/x.png)' }))
    const again = byFile(await store.list(), 'ocean.json')
    expect(again?.problems).toEqual(['colors.accent: expected a hex colour'])
    expect(again?.theme).toBeUndefined()
  })

  it('a link that points outside the themes folder is listed with a reason and never read', async () => {
    await writeFile(join(outside, 'secret.json'), JSON.stringify(userTheme({}, { id: 'secret', name: 'Secret' })))
    await symlink(join(outside, 'secret.json'), join(dir, 'secret.json'))
    // A link that stays inside the folder is fine.
    await put('ocean.json', userTheme())
    await symlink(join(dir, 'ocean.json'), join(dir, 'alias.json'))
    const list = await createThemeStore(dir).list()
    expect(byFile(list, 'secret.json')).toMatchObject({ id: 'secret.json', problems: ['The file points outside the themes folder.'] })
    expect(byFile(list, 'secret.json')?.theme).toBeUndefined()
    expect(list.some((t) => t.name === 'Secret')).toBe(false)
    // The alias names the same id as ocean.json, so only one of them loads.
    expect(byFile(list, 'alias.json')?.problems).toEqual(['Same id as another theme file (ocean.json)'])
    expect(byFile(list, 'ocean.json')?.theme?.id).toBe('ocean')
  })

  it('a folder, a broken link and a file over 64 KB in the folder are listed with reasons', async () => {
    await mkdir(join(dir, 'folder.json'))
    await symlink(join(dir, 'gone.json'), join(dir, 'dangling.json'))
    await put('huge.json', JSON.stringify(userTheme({}, { id: 'huge' })).replace('{', `{"pad":"${'x'.repeat(70 * 1024)}",`))
    const list = await createThemeStore(dir).list()
    expect(byFile(list, 'folder.json')?.problems).toEqual(['Not a file.'])
    expect(byFile(list, 'dangling.json')?.problems).toEqual(['The file cannot be read.'])
    expect(byFile(list, 'huge.json')?.problems).toEqual(['The theme file is larger than 64 KB.'])
  })

  it('two files with the same id: <id>.json wins, the other is listed with the reason', async () => {
    await put('aaa.json', userTheme({}, { name: 'Ocean copy' }))
    await put('ocean.json', userTheme())
    const list = await createThemeStore(dir).list()
    expect(byFile(list, 'ocean.json')?.theme?.name).toBe('Ocean')
    expect(byFile(list, 'aaa.json')).toMatchObject({ problems: ['Same id as another theme file (ocean.json)'] })
    expect(byFile(list, 'aaa.json')?.theme).toBeUndefined()
  })

  it('more than 200 files are capped with a note', async () => {
    const NOTE = 'Only the first 200 theme files are shown.'
    for (let i = 0; i < 200; i++) await put(`t${String(i).padStart(3, '0')}.json`, '{}')
    // Exactly 200: everything is listed, no note.
    const full = userEntries(await createThemeStore(dir).list())
    expect(full).toHaveLength(200)
    expect(full.every((t) => t.file !== undefined)).toBe(true)

    for (let i = 200; i < 205; i++) await put(`t${String(i).padStart(3, '0')}.json`, '{}')
    const user = userEntries(await createThemeStore(dir).list())
    const files = user.filter((t) => t.file !== undefined)
    // The first 200 by file name are read; the rest are skipped, never read.
    expect(files).toHaveLength(200)
    expect(files.at(-1)?.file).toBe('t199.json')
    // One closing entry says so: no file, no theme, the note as its only problem.
    expect(user).toHaveLength(201)
    const note = user.at(-1)
    expect(note).toMatchObject({ origin: 'user', name: NOTE, problems: [NOTE] })
    expect(note?.file).toBeUndefined()
    expect(note?.theme).toBeUndefined()
  })

  it('accepts a file saved with a byte-order mark', async () => {
    await put('ocean.json', `﻿${JSON.stringify(userTheme())}`)
    expect(byFile(await createThemeStore(dir).list(), 'ocean.json')?.theme?.id).toBe('ocean')
  })

  it('caps a reason that would echo a long key name from the file', async () => {
    await put('long.json', JSON.stringify({ ...userTheme(), ['k'.repeat(20_000)]: 1 }))
    const reason = byFile(await createThemeStore(dir).list(), 'long.json')?.problems[0] ?? ''
    expect(reason.endsWith('unknown key')).toBe(false)
    expect(reason.length).toBeLessThanOrEqual(200)
    expect(reason.endsWith('…')).toBe(true)
  })
})

describe('createThemeStore: importFrom', () => {
  it('import refuses 70KB file / non-hex / id collision', async () => {
    const store = createThemeStore(dir)
    const big = join(outside, 'big.json')
    await writeFile(big, JSON.stringify(userTheme()).replace('{', `{"pad":"${'x'.repeat(70 * 1024)}",`))
    expect(await store.importFrom(big)).toEqual({ ok: false, reason: 'The theme file is larger than 64 KB.' })

    const nonHex = join(outside, 'nonhex.json')
    await writeFile(nonHex, JSON.stringify(userTheme({ accent: 'rgb(255, 0, 0)' })))
    expect(await store.importFrom(nonHex)).toEqual({ ok: false, reason: 'colors.accent: expected a hex colour' })

    const clash = join(outside, 'clash.json')
    await writeFile(clash, JSON.stringify(userTheme({}, { id: 'dracula', name: 'Not Dracula' })))
    const refused = await store.importFrom(clash)
    expect(refused.ok).toBe(false)
    expect(!refused.ok && refused.reason).toMatch(/^Same id as a built-in theme/)

    // Nothing reached the themes folder.
    expect(await readdir(dir)).toEqual([])
  })

  it('copies a valid theme into <id>.json (creating the folder), and the next list shows it', async () => {
    const fresh = join(root, 'new-themes')
    const source = join(outside, 'Whatever Name.json')
    await writeFile(source, `﻿${JSON.stringify(userTheme(), null, 4)}`)
    const store = createThemeStore(fresh)
    expect(await store.importFrom(source)).toEqual({ ok: true, id: 'ocean' })
    expect(await readdir(fresh)).toEqual(['ocean.json'])
    // What is written is the validated theme, not a copy of the source bytes.
    expect(JSON.parse(await readFile(join(fresh, 'ocean.json'), 'utf8'))).toEqual(userTheme())
    expect(byFile(await store.list(), 'ocean.json')?.theme).toEqual(userTheme())
  })

  it('importing the same id again replaces the earlier file', async () => {
    const store = createThemeStore(dir)
    const source = join(outside, 'ocean.json')
    await writeFile(source, JSON.stringify(userTheme()))
    await store.importFrom(source)
    await writeFile(source, JSON.stringify(userTheme({}, { name: 'Ocean 2' })))
    expect(await store.importFrom(source)).toEqual({ ok: true, id: 'ocean' })
    expect(byFile(await store.list(), 'ocean.json')?.name).toBe('Ocean 2')
  })

  it('never writes through a link planted at <id>.json', async () => {
    const target = join(outside, 'victim.txt')
    await writeFile(target, 'keep me')
    await symlink(target, join(dir, 'ocean.json'))
    const source = join(outside, 'source.json')
    await writeFile(source, JSON.stringify(userTheme()))
    expect(await createThemeStore(dir).importFrom(source)).toEqual({ ok: true, id: 'ocean' })
    expect(await readFile(target, 'utf8')).toBe('keep me')
    expect(JSON.parse(await readFile(join(dir, 'ocean.json'), 'utf8'))).toEqual(userTheme())
  })

  it('a write that fails gives a plain reason, never a raw error with paths, and leaves no temp file', async () => {
    await mkdir(join(dir, 'ocean.json'))
    const source = join(outside, 'ocean.json')
    await writeFile(source, JSON.stringify(userTheme()))
    expect(await createThemeStore(dir).importFrom(source)).toEqual({ ok: false, reason: 'The theme could not be saved in the themes folder.' })
    expect(await readdir(dir)).toEqual(['ocean.json'])
    // A file where the folder should be.
    const blocked = join(root, 'blocked')
    await writeFile(blocked, 'not a folder')
    expect(await createThemeStore(blocked).importFrom(source)).toEqual({ ok: false, reason: 'The theme could not be saved in the themes folder.' })
  })

  it('refuses a folder or a missing file with a plain reason', async () => {
    const store = createThemeStore(dir)
    expect(await store.importFrom(outside)).toEqual({ ok: false, reason: 'Not a file.' })
    expect(await store.importFrom(join(outside, 'missing.json'))).toEqual({ ok: false, reason: 'The file cannot be read.' })
  })
})

describe('createThemeStore: folder', () => {
  it('creates the themes folder and returns its path', async () => {
    const fresh = join(root, 'made-on-demand')
    expect(await createThemeStore(fresh).folder()).toBe(fresh)
    expect(await readdir(fresh)).toEqual([])
  })

  it('says plainly when the folder cannot be made', async () => {
    const blocked = join(root, 'blocked')
    await writeFile(blocked, 'not a folder')
    await expect(createThemeStore(blocked).folder()).rejects.toThrow(/^The themes folder cannot be created\.$/)
  })

  it('refuses a themes folder that is a link, so opening it can never launch something else', async () => {
    const link = join(root, 'linked')
    await symlink(outside, link)
    await expect(createThemeStore(link).folder()).rejects.toThrow('The themes folder is not a plain folder.')
  })
})

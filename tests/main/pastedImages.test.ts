import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_IMAGE_BYTES as SHARED_MAX, PASTE_REFUSED } from '@shared/ipc'
import { cleanPastedImages, imageExtension, MAX_IMAGE_BYTES, savePastedImage } from '../../src/main/sessions/pastedImages'

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0))
const PNG = [0x89, ...ascii('PNG\r\n'), 0x1a, 0x0a]
const png = (extra = 4): Uint8Array => new Uint8Array([...PNG, ...new Array<number>(extra).fill(7)])
const DAY = 24 * 60 * 60 * 1000

let root: string
let dir: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-pasted-'))
  dir = join(root, 'pasted')
})
afterEach(async () => {
  await chmod(dir, 0o700).catch(() => undefined)
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

describe('imageExtension', () => {
  it.each([
    ['png', PNG],
    ['jpg', [0xff, 0xd8, 0xff, 0xe0]],
    ['gif', ascii('GIF87a')],
    ['gif', ascii('GIF89a')],
    ['webp', [...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBP')]]
  ])('knows a %s by its first bytes', (ext, bytes) => {
    expect(imageExtension(new Uint8Array([...bytes, 0, 0]))).toBe(ext)
  })

  it.each([
    ['nothing', []],
    ['a cut-off PNG', PNG.slice(0, 7)],
    ['a sound in the same container as WebP', [...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVE')]],
    ['an SVG', ascii('<svg xmlns="http://www.w3.org/2000/svg">')],
    ['a script', ascii('#!/bin/sh\n')],
    ['a PNG that starts late', [0, ...PNG]]
  ])('does not take %s for an image', (_what, bytes) => {
    expect(imageExtension(new Uint8Array(bytes))).toBeUndefined()
  })
})

describe('savePastedImage', () => {
  it('writes the bytes to a new file with a random name that only the user can read', async () => {
    const bytes = png()
    const [a, b] = [await savePastedImage(dir, bytes), await savePastedImage(dir, bytes)]
    expect(a).not.toBe(b)
    for (const file of [a, b]) {
      expect(file.startsWith(`${dir}/`)).toBe(true)
      expect(file.slice(dir.length + 1)).toMatch(/^[0-9a-f-]{36}\.png$/)
      expect((await stat(file)).mode & 0o777).toBe(0o600)
      expect(new Uint8Array(await readFile(file))).toEqual(bytes)
    }
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
  })

  it('refuses what is no image, and writes nothing', async () => {
    await expect(savePastedImage(dir, new Uint8Array(ascii('hello')))).rejects.toThrow(PASTE_REFUSED.notAnImage)
    await expect(readdir(dir)).rejects.toThrow('ENOENT')
  })

  it('refuses more than 20 MB, and takes exactly that', async () => {
    expect(MAX_IMAGE_BYTES).toBe(20 * 1024 * 1024)
    expect(SHARED_MAX).toBe(MAX_IMAGE_BYTES)
    await expect(savePastedImage(dir, png(MAX_IMAGE_BYTES))).rejects.toThrow(PASTE_REFUSED.tooLarge)
    await expect(readdir(dir)).rejects.toThrow('ENOENT')
    expect((await stat(await savePastedImage(dir, png(MAX_IMAGE_BYTES - PNG.length)))).size).toBe(MAX_IMAGE_BYTES)
  })

  it('says only that it could not be saved, never where, when the folder cannot be written', async () => {
    await mkdir(dir)
    await chmod(dir, 0o500)
    const said = await savePastedImage(dir, png()).catch((e: Error) => e.message)
    expect(said).toBe(PASTE_REFUSED.notSaved)
  })
})

describe('cleanPastedImages', () => {
  const now = Date.UTC(2026, 11, 23)
  async function file(name: string, ageMs: number): Promise<string> {
    await mkdir(dir, { recursive: true })
    const path = join(dir, name)
    await writeFile(path, 'x')
    await utimes(path, new Date(now - ageMs), new Date(now - ageMs))
    return path
  }
  const uuid = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`

  it('removes its own images after 7 days, and nothing else', async () => {
    await file(`${uuid(1)}.png`, 7 * DAY + 1000)
    await file(`${uuid(2)}.webp`, 30 * DAY)
    await file(`${uuid(3)}.png`, 7 * DAY - 1000)
    await file('holiday.png', 30 * DAY)
    await file(`${uuid(4)}.txt`, 30 * DAY)
    await file(`${uuid(5)}.png.bak`, 30 * DAY)
    await mkdir(join(dir, `${uuid(6)}.png`))
    await utimes(join(dir, `${uuid(6)}.png`), new Date(0), new Date(0))
    await cleanPastedImages(dir, now)
    expect((await readdir(dir)).sort()).toEqual([`${uuid(3)}.png`, `${uuid(4)}.txt`, `${uuid(5)}.png.bak`, `${uuid(6)}.png`, 'holiday.png'].sort())
  })

  it('removes what savePastedImage wrote', async () => {
    await savePastedImage(dir, png())
    await cleanPastedImages(dir, Date.now() + 2000, 1000)
    expect(await readdir(dir)).toEqual([])
  })

  it('never follows a link out of the folder', async () => {
    const outside = join(root, 'keep.png')
    await writeFile(outside, 'x')
    await mkdir(dir)
    await symlink(outside, join(dir, `${uuid(7)}.png`))
    await cleanPastedImages(dir, now + 365 * DAY)
    expect(await readFile(outside, 'utf8')).toBe('x')
  })

  it('never throws: no folder yet, a file in its place, or files that cannot be removed', async () => {
    await cleanPastedImages(dir, now)
    await writeFile(join(root, 'file'), 'x')
    await cleanPastedImages(join(root, 'file'), now)
    await file(`${uuid(8)}.png`, 30 * DAY)
    await chmod(dir, 0o500)
    await cleanPastedImages(dir, now)
    expect(await readdir(dir)).toEqual([`${uuid(8)}.png`])
  })
})

// Images pasted into a ticket's terminal: `<appData>/pasted/<random>.<type>`. Claude Code takes an image by its path, and
// may read it again later, so a file stays for 7 days and no quit removes it.
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_IMAGE_BYTES, PASTE_REFUSED } from '@shared/ipc'

export { MAX_IMAGE_BYTES }

const OWN_NAME = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:png|jpg|gif|webp)$/
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

/** What the first bytes say it is: the types Claude Code reads. */
export function imageExtension(bytes: Uint8Array): 'png' | 'jpg' | 'gif' | 'webp' | undefined {
  const start = String.fromCharCode(...bytes.subarray(0, 12))
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return 'png'
  if (start.startsWith('\xff\xd8\xff')) return 'jpg'
  if (/^GIF8[79]a/.test(start)) return 'gif'
  if (/^RIFF[\s\S]{4}WEBP/.test(start)) return 'webp'
  return undefined
}

/** Saves one image under a new random name and returns its path. Rejects with a sentence of PASTE_REFUSED, never Node's own. */
export async function savePastedImage(dir: string, bytes: Uint8Array): Promise<string> {
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error(PASTE_REFUSED.tooLarge)
  const extension = imageExtension(bytes)
  if (!extension) throw new Error(PASTE_REFUSED.notAnImage)
  const file = join(dir, `${randomUUID()}.${extension}`)
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    // `wx`: never over a file, or through a link, that is there already.
    await writeFile(file, bytes, { flag: 'wx', mode: 0o600 })
  } catch {
    await rm(file, { force: true }).catch(() => undefined)
    throw new Error(PASTE_REFUSED.notSaved)
  }
  return file
}

/** Removes the images that are older than `maxAgeMs`, and only those. Never rejects: what cannot be removed waits for the next launch. */
export async function cleanPastedImages(dir: string, now: number, maxAgeMs = MAX_AGE_MS): Promise<void> {
  const names = await readdir(dir).catch(() => [] as string[])
  for (const name of names.filter((n) => OWN_NAME.test(n))) {
    const file = join(dir, name)
    try {
      const found = await lstat(file)
      if (found.isFile() && now - found.mtimeMs > maxAgeMs) await rm(file)
    } catch {
      // Gone already, or not ours to remove.
    }
  }
}

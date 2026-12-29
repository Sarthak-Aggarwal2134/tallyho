// Reading the user's untrusted data files (themes, prompt packs): as text only, capped, never `require`d or imported.
import { constants } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'

export const UNREADABLE = 'The file cannot be read.'
export const NOT_A_FILE = 'Not a file.'

export type TextRead = { ok: true; text: string } | { ok: false; reason: string }

/**
 * At most `maxBytes` of a regular file, as text, without a byte-order mark. The open handle is checked again, so the
 * file cannot become a pipe or grow between the check and the read; O_NONBLOCK keeps a named pipe from waiting for a writer.
 */
export async function readCappedText(path: string, maxBytes: number, tooLarge: string): Promise<TextRead> {
  const found = await stat(path).catch(() => null)
  if (!found) return { ok: false, reason: UNREADABLE }
  if (!found.isFile()) return { ok: false, reason: NOT_A_FILE }
  if (found.size > maxBytes) return { ok: false, reason: tooLarge }
  const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)).catch(() => null)
  if (!handle) return { ok: false, reason: UNREADABLE }
  try {
    const opened = await handle.stat()
    if (!opened.isFile()) return { ok: false, reason: NOT_A_FILE }
    const buf = Buffer.alloc(maxBytes + 1)
    let used = 0
    for (;;) {
      const { bytesRead } = await handle.read(buf, used, buf.length - used, used)
      if (bytesRead === 0) break
      used += bytesRead
      if (used > maxBytes) return { ok: false, reason: tooLarge }
    }
    return { ok: true, text: buf.subarray(0, used).toString('utf8').replace(/^﻿/, '') }
  } catch {
    return { ok: false, reason: UNREADABLE }
  } finally {
    await handle.close().catch(() => undefined)
  }
}

/** True when `path` is strictly inside `root` (both real paths). */
export function insideFolder(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel !== '' && !rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel)
}

/** A reason can echo text from the file (an unknown key's name), so it is cut short, never through a surrogate pair. */
export function capReason(reason: string, max = 200): string {
  if (reason.length <= max) return reason
  let end = max - 1
  if (/[\uD800-\uDBFF]/.test(reason.charAt(end - 1))) end--
  return `${reason.slice(0, end)}…`
}

/** Whether it lies in what git keeps for itself, where an address can have a token. In any capitals, as a Mac takes them for the same. */
export const isOfGit = (path: string): boolean => /(^|[\\/])\.git([\\/]|$)/i.test(path)

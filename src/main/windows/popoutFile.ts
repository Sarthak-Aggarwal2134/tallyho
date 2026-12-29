// Which tickets are in windows of their own, for the next start of the app. Where each window stood Electron keeps, by its name.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { Face } from '@shared/ipc'
import { TICKET_ID_PATTERN } from '@shared/ticket'
import { UnreadableFileError, unlessMissing, writeAtomic } from '../store/files'
import type { Size } from './bounds'

const NAME = 'popouts.json'
// `face`: of a newer version it can be another one. An app from before there were faces reads the rest, and opens the terminal alone.
const windowSchema = z.looseObject({ place: z.number().int().min(1), ticketId: z.string().regex(TICKET_ID_PATTERN), isOnTop: z.boolean().optional(), face: z.string().optional() })
const size = z.object({ width: z.number().int().min(1), height: z.number().int().min(1) })
const sizesSchema = z.record(z.string(), z.object({ terminal: size.optional(), ticket: size.optional() }))
// Fields of a newer version stay.
const fileSchema = z.looseObject({ windows: z.array(windowSchema), sizes: z.unknown().optional() })

export interface KeptWindow {
  place: number
  ticketId: string
  isOnTop?: boolean
  /** Absent: the terminal alone. */
  face?: string
}
/** By place, the size that a window there had last with each face. Electron keeps one size for each place, that of the face it closed with. */
export type KeptSizes = Record<number, Partial<Record<Face, Size>>>
export interface PopoutFile {
  kept: KeptWindow[]
  sizes: KeptSizes
  save(windows: KeptWindow[], sizes?: KeptSizes): void
}

/** `onError` hears of a file that cannot be read, which is never written over: nothing is kept then until the next start. */
export async function openPopoutFile(root: string, onError: (err: unknown) => void): Promise<PopoutFile> {
  const path = join(root, NAME)
  let read: z.output<typeof fileSchema> = { windows: [] }
  try {
    const text = await unlessMissing(NAME, () => readFile(path, 'utf8'))
    if (text !== undefined) {
      try {
        read = fileSchema.parse(JSON.parse(text))
      } catch {
        throw new UnreadableFileError(`${NAME} is damaged or from a newer version of the app`)
      }
    }
  } catch (err) {
    onError(err)
    return { kept: [], sizes: {}, save: () => undefined }
  }
  let last: Promise<void> = Promise.resolve()
  return {
    kept: read.windows as KeptWindow[],
    // What says nothing costs a window its size and no more.
    sizes: (sizesSchema.safeParse(read.sizes).data ?? {}) as KeptSizes,
    // One after the other, so the last one that was asked for is the one that stays.
    save(windows, sizes) {
      const next = { ...read, windows: windows.map((w) => ({ ...read.windows.find((x) => x.ticketId === w.ticketId), face: undefined, ...w })), ...(sizes && { sizes }) }
      last = last.then(() => writeAtomic(path, next)).catch(onError)
    }
  }
}

// "Copy as picture" on a board. The window asks for the part of itself that shows it, puts the strip with the ticket's key below, and hands it back for the
// clipboard. Main gives a window no picture but its own, and puts nothing on the clipboard that it has not read as a picture itself.
import type { PagePart } from '@shared/board'

/** Of a board as large as a whole screen of 6K, with room to spare. */
export const MOST_BYTES = 64 * 1024 * 1024

interface Page {
  getZoomFactor(): number
  capturePage(part: PagePart): Promise<{ toPNG(): Buffer }>
}
export interface PicturesDeps {
  /** The page that asks, by its number. */
  pageOf(id: number): Page | undefined
  /** The bytes as a PNG written anew. Undefined when they are no picture. */
  readPicture(bytes: Buffer): Buffer | undefined
  write(png: Buffer): Promise<void>
}
export interface BoardPictures {
  take(page: number | undefined, part: PagePart): Promise<Uint8Array | null>
  copy(png: Uint8Array): Promise<boolean>
}

export const createBoardPictures = ({ pageOf, readPicture, write }: PicturesDeps): BoardPictures => ({
  async take(id, { x, y, width, height }) {
    const page = id === undefined ? undefined : pageOf(id)
    if (!page) return null
    // The menu makes a whole window larger: its points are not those of the screen then.
    const [zoom, whole] = [page.getZoomFactor(), Math.round]
    const png = (await page.capturePage({ x: whole(x * zoom), y: whole(y * zoom), width: whole(width * zoom), height: whole(height * zoom) })).toPNG()
    // Empty when nobody sees the window.
    return png.length === 0 ? null : new Uint8Array(png)
  },
  async copy(given) {
    if (given.length === 0 || given.length > MOST_BYTES) return false
    const png = readPicture(Buffer.from(given))
    if (png === undefined) return false
    await write(png)
    return true
  }
})

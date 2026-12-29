// The picture of a board: only of the window that asks, in its own size, and only a picture reaches the clipboard.
import { describe, expect, it } from 'vitest'
import { createBoardPictures, MOST_BYTES, type PicturesDeps } from '../../src/main/board/boardPicture'

const PNG = Buffer.from('a picture')
const PART = { x: 0, y: 43.4, width: 1512, height: 820.8 }

function make(over: Partial<PicturesDeps> = {}) {
  const seen: unknown[] = []
  const written: Buffer[] = []
  const page = (zoom: number, bytes = PNG) => ({ getZoomFactor: () => zoom, capturePage: async (rect: unknown) => (seen.push(rect), { toPNG: () => bytes }) })
  const pictures = createBoardPictures({
    pageOf: (id) => (id === 7 ? page(1) : id === 8 ? page(1.5) : id === 9 ? page(1, Buffer.alloc(0)) : undefined),
    readPicture: (bytes) => (bytes.equals(PNG) ? Buffer.from('the same, written anew') : undefined),
    write: async (png) => void written.push(png),
    ...over
  })
  return { pictures, seen, written }
}

describe('the picture of a board', () => {
  it('is of the window that asks, in whole points, also when its page is drawn larger', async () => {
    const { pictures, seen } = make()
    expect(await pictures.take(7, PART)).toEqual(new Uint8Array(PNG))
    await pictures.take(8, PART)
    expect(seen).toEqual([{ x: 0, y: 43, width: 1512, height: 821 }, { x: 0, y: 65, width: 2268, height: 1231 }])
  })

  it('is none of a window that is gone, or that nobody sees', async () => {
    const { pictures } = make()
    expect([await pictures.take(undefined, PART), await pictures.take(3, PART), await pictures.take(9, PART)]).toEqual([null, null, null])
  })

  it('goes on the clipboard as a picture that main has read itself, and nothing else does', async () => {
    const { pictures, written } = make()
    expect(await pictures.copy(new Uint8Array(PNG))).toBe(true)
    expect(written.map(String)).toEqual(['the same, written anew'])
    expect([await pictures.copy(new Uint8Array([1, 2, 3])), await pictures.copy(new Uint8Array(0)), await pictures.copy(new Uint8Array(MOST_BYTES + 1))]).toEqual([false, false, false])
    expect(written).toHaveLength(1)
  })
})

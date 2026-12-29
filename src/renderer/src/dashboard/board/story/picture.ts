// "Copy as picture": what of the board is seen now, and below it a strip with whose board it is and of which day, as the picture goes to people who do not
// have the app. Main takes the picture of the window and puts it on the clipboard (src/main/board/boardPicture.ts).
import type { BoardApi, PagePart } from '@shared/board'
import { getApi } from '../../../api'

export interface Stamp {
  key: string
  title: string
  day: string
}

/** The strip, in points of the page. */
const [HIGH, EDGE, GAP, SIZE] = [36, 40, 12, 14]

/** What of an element is inside the window. */
export function seenPart({ left, top, right, bottom }: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>, window: { innerWidth: number; innerHeight: number }): PagePart {
  const [x, y] = [Math.max(0, left), Math.max(0, top)]
  return { x, y, width: Math.min(right, window.innerWidth) - x, height: Math.min(bottom, window.innerHeight) - y }
}

/** Until the page is drawn anew. One that nobody sees never is: then after a moment. */
const drawn = (): Promise<void> =>
  new Promise((done) => {
    const late = setTimeout(done, 200)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(late)
        done()
      })
    )
  })

/** A canvas knows no variable of a theme, so an element says what each is. */
function coloursOf(el: HTMLElement): (name: string) => string {
  const probe = document.createElement('i')
  return (name) => {
    probe.style.color = `var(${name})`
    el.append(probe)
    const { color } = getComputedStyle(probe)
    probe.remove()
    return color
  }
}

/** The picture with the strip below it, in the colours and the letters of the page. */
async function withStamp(png: Uint8Array, { key, title, day }: Stamp, el: HTMLElement, width: number): Promise<Uint8Array | null> {
  const picture = await createImageBitmap(new Blob([new Uint8Array(png)], { type: 'image/png' }))
  const scale = picture.width / width
  const canvas = new OffscreenCanvas(picture.width, picture.height + Math.round(HIGH * scale))
  const c = canvas.getContext('2d')
  if (!c) return null
  const [colour, font] = [coloursOf(el), getComputedStyle(el).fontFamily]
  c.fillStyle = colour('--bg')
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.drawImage(picture, 0, 0)
  c.translate(0, picture.height)
  c.scale(scale, scale)
  c.fillStyle = colour('--border')
  c.fillRect(0, 0, width, 1)
  c.textBaseline = 'middle'
  const say = (text: string, x: number, name: string, weight: number): number => {
    c.fillStyle = colour(name)
    c.font = `${weight} ${SIZE}px ${font}`
    c.fillText(text, x, HIGH / 2)
    return x + c.measureText(text).width + GAP
  }
  c.font = `400 ${SIZE}px ${font}`
  const dayAt = width - EDGE - c.measureText(day).width
  say(day, dayAt, '--text-muted', 400)
  const titleAt = say(key, EDGE, '--text', 650)
  c.beginPath()
  c.rect(titleAt, 0, Math.max(0, dayAt - GAP - titleAt), HIGH)
  c.clip()
  say(title, titleAt, '--text-muted', 400)
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
}

type Ways = { api?: Pick<BoardApi, 'picture' | 'copyPicture'>; stamped?: typeof withStamp }
/** Whether it is on the clipboard. `data-pictured` is set past React, as "Play" does it: without the buttons nothing is drawn anew. */
export async function copyAsPicture(ticketId: string, el: HTMLElement, stamp: Stamp, { api = getApi().board, stamped = withStamp }: Ways = {}): Promise<boolean> {
  try {
    el.toggleAttribute('data-pictured', true)
    await drawn()
    const part = seenPart(el.getBoundingClientRect(), window)
    const png = await api.picture(ticketId, part)
    el.removeAttribute('data-pictured')
    const whole = png && (await stamped(png, stamp, el, part.width))
    return whole ? await api.copyPicture(ticketId, whole) : false
  } catch (err) {
    console.error('The picture of the board', err)
    return false
  } finally {
    el.removeAttribute('data-pictured')
  }
}

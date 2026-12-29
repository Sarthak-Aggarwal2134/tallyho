// The lines of a scene: from step to step, and from the step that changed to the places that feel it. But for boxIn(), pure: boxes in, paths out.

/** In px, from the corner of the field. */
export interface Box {
  left: number
  top: number
  width: number
  height: number
}
/** Where it stands in the field, without the movement that it may be in. */
export function boxIn(el: HTMLElement, field: HTMLElement): Box {
  let [left, top] = [0, 0]
  for (let at: HTMLElement | null = el; at && at !== field; at = at.offsetParent as HTMLElement | null) {
    left += at.offsetLeft
    top += at.offsetTop
  }
  return { left, top, width: el.offsetWidth, height: el.offsetHeight }
}
/** `ball`: the circle of a step. `whole`: that with the words below it. */
export interface StepBox {
  ball: Box
  whole: Box
}

const GAP = 6
const middle = (b: Box): { x: number; y: number } => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 })
const bottom = (b: Box): number => b.top + b.height
const at = (...n: number[]): string => n.map((x) => Math.round(x * 10) / 10).join(' ')

/** Lying: from circle to circle. Standing: from below the words of the one to the top of the next circle. */
export function stepLine(from: StepBox, to: StepBox, isLying: boolean): string {
  const [a, b] = [middle(from.ball), middle(to.ball)]
  if (isLying) {
    const [x1, x2] = [from.ball.left + from.ball.width + GAP, to.ball.left - GAP]
    const half = (x1 + x2) / 2
    return Math.abs(a.y - b.y) < 1 ? `M${at(x1, a.y)}L${at(x2, b.y)}` : `M${at(x1, a.y)}C${at(half, a.y)} ${at(half, b.y)} ${at(x2, b.y)}`
  }
  const [y1, y2] = [bottom(from.whole) + GAP, to.ball.top - GAP]
  const half = (y1 + y2) / 2
  return Math.abs(a.x - b.x) < 1 ? `M${at(a.x, y1)}L${at(b.x, y2)}` : `M${at(a.x, y1)}C${at(a.x, half)} ${at(b.x, half)} ${at(b.x, y2)}`
}

/** From below a step to the top of a card. It goes straight down past the words of the other steps (`floor`) before it turns. */
export function placeLine(from: StepBox, card: Box, floor: number): string {
  const [x, y, to] = [middle(from.ball).x, bottom(from.whole) + GAP, middle(card).x]
  const turn = Math.max(y, floor)
  const half = (turn + card.top) / 2
  return `M${at(x, y)}L${at(x, turn)}C${at(x, half)} ${at(to, half)} ${at(to, card.top)}`
}

/** The cards that a line can reach without crossing another card: those of the first row. */
export const reachable = (cards: readonly Box[]): number => {
  const first = cards[0]
  return first === undefined ? 0 : cards.findIndex((c) => Math.abs(c.top - first.top) > 1) === -1 ? cards.length : cards.findIndex((c) => Math.abs(c.top - first.top) > 1)
}

/** So wide has a scene to be, and each of its steps, to lie; and to lie in its small form. */
const LYING = { width: 820, step: 150 }
const SMALL = { width: 480, step: 96 }
const fits = ({ width: least, step }: typeof LYING, width: number, columns: number): boolean => width >= least && width / columns >= step

/**
 * How a scene is drawn. Lying shows before and now at one look, so it is small rather than standing where the page is low (`isLow`), and
 * where it has more steps than the width has room for.
 */
export function formOf(width: number, columns: number, isLow: boolean): 'lying' | 'small' | 'standing' {
  if (!isLow && fits(LYING, width, columns)) return 'lying'
  return (isLow || width >= LYING.width) && fits(SMALL, width, columns) ? 'small' : 'standing'
}

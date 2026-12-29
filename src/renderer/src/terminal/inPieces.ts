/** `text` cut into pieces of at most `max` characters, in order. A character that takes two (an emoji) is never cut in half. */
export function inPieces(text: string, max: number): string[] {
  const pieces: string[] = []
  let from = 0
  while (text.length - from > max) {
    const to = from + max
    const last = text.charCodeAt(to - 1)
    const next = text.charCodeAt(to)
    const inPair = last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff
    const end = inPair ? to - 1 : to
    pieces.push(text.slice(from, end))
    from = end
  }
  pieces.push(text.slice(from))
  return pieces
}

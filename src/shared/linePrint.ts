// A fingerprint of one line of code, by which it is found again when it stands at another number. Main makes it, and the window compares: so it is the same
// short sum on both sides, and no secret. The spaces around the line do not count.
export function linePrint(line: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]
  for (const c of line.trim()) {
    const n = c.codePointAt(0)!
    a = Math.imul(a ^ n, 2654435761)
    b = Math.imul(b ^ n, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return ((b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0')).slice(0, 12)
}

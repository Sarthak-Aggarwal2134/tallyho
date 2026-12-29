// What git says of one function: whether it has changed lines in it, and whether it was there before. Where neither can be told, that is the answer.
import type { DiffHunk } from '@shared/diff'
import { indentOf, isBlank, type End } from './ends'

/** Lines that came, and lines that went, by the line of now that they stood behind. */
type Touch = { added: number } | { behind: number; went: string[] }
function touchesOf({ newStart, newLines, lines }: DiffHunk): Touch[] {
  const all: Touch[] = []
  // Of a part without a line of now git names the line before it.
  let now = newLines === 0 ? newStart + 1 : newStart
  for (const l of lines) {
    if (l[0] === '+') all.push({ added: now++ })
    else if (l[0] === '-') {
      const last = all.at(-1)
      if (last && 'went' in last && last.behind === now - 1) last.went.push(l.slice(1))
      else all.push({ behind: now - 1, went: [l.slice(1)] })
    } else if (l[0] === ' ') now++
  }
  return all
}

/** "@cached", "#[test]", "[Fact]": it stands above a function and belongs to it. */
const MARK = /^\s*(?:@\w|#\[|\[\w)/
const BEGINS = /^\s*[\p{L}\p{N}_$@]/u

/** `at` and `to`: its first and last line, as the file is now. Undefined: nobody can tell. */
export function isTouched(lines: readonly string[], at: number, { to, isSure }: End, hunks: readonly DiffHunk[]): boolean | undefined {
  const its = indentOf(lines[at - 1]!)
  let from = at
  while (from > 1 && MARK.test(lines[from - 2]!) && indentOf(lines[from - 2]!) === its) from--
  const isFurtherIn = (n: number): boolean => lines.slice(at, n).every((l) => isBlank(l) || indentOf(l) > its)
  /** All up to this line stands further in than its first. Or git itself says that the part begins in it, and nothing else begins there up to the line. */
  const isInside = (n: number, { head, newStart }: DiffHunk): boolean => {
    const heading = head.trim()
    return isFurtherIn(n) || (heading !== '' && newStart > at && lines[at - 1]!.trim().startsWith(heading) && !lines.slice(newStart - 1, n).some((l) => BEGINS.test(l) && indentOf(l) <= its))
  }
  let isDoubtful = false
  for (const h of hunks)
    for (const t of touchesOf(h)) {
      const n = 'added' in t ? t.added : t.behind
      if ('went' in t) {
        if (n < from - 1) continue
        if (n === from - 1) {
          if (t.went.some((l) => MARK.test(l) && indentOf(l) === its)) return true
          continue
        }
        if (n < at) return true
        // Behind its last line only what stood further in was of it: the next one can be gone too.
        const first = t.went.find((l) => !isBlank(l))
        const next = lines.findIndex((l, i) => i >= to && !isBlank(l)) + 1
        if (isSure && n >= to) {
          if (first !== undefined && indentOf(first) > its && (next === 0 || n < next)) return true
          continue
        }
        if (isSure || (isInside(n, h) && (first === undefined ? isFurtherIn(n + 1) : indentOf(first) > its))) return true
      } else {
        if (n < from) continue
        if (n <= at || (isSure ? n <= to : isInside(n, h))) return true
        if (isSure) continue
      }
      isDoubtful = true
    }
  return isDoubtful ? undefined : false
}

/** By its first line. `hasName`: whether a line has the name of the function. Undefined: the line is new, and one with that name went elsewhere. */
export function wasThere(at: number, hunks: readonly DiffHunk[], hasName: (line: string) => boolean): boolean | undefined {
  const touches = hunks.map(touchesOf)
  const its = touches.find((all) => all.some((t) => 'added' in t && t.added === at))
  if (!its) return true
  // The lines that came in its place stand right behind those that went.
  const block = its.filter((t) => 'went' in t && t.behind < at && Array.from({ length: at - t.behind }, (_, i) => t.behind + 1 + i).every((n) => its.some((x) => 'added' in x && x.added === n)))
  if (block.some((t) => 'went' in t && t.went.some(hasName))) return true
  return touches.flat().some((t) => 'went' in t && t.went.some(hasName)) ? undefined : false
}

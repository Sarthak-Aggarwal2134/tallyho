// What other files can see of a file, as one text: two versions with the same one can take each other's place without a look at the others.
import type { FileFacts, Term } from './facts'

export function surfaceOf(facts: FileFacts): string {
  const out: string[] = []
  const open = new Set<number>()
  const say = (x: unknown): void => {
    if (typeof x !== 'object' || x === null) {
      out.push(typeof x === 'string' ? JSON.stringify(x) : String(x))
      return
    }
    if (Array.isArray(x)) {
      out.push('[')
      for (const y of x) {
        say(y)
        out.push(',')
      }
      out.push(']')
      return
    }
    const term = x as Term
    // The number of a local changes with each line above it; what it holds does not.
    if (term.is === 'local') {
      if (open.has(term.at)) out.push('again')
      else {
        open.add(term.at)
        say(facts.locals[term.at])
        if (facts.again?.[term.at]) say(facts.again[term.at])
        open.delete(term.at)
      }
      return
    }
    if (term.is === 'import') {
      const { from, name, as } = facts.imports[term.at]!
      out.push('import', JSON.stringify([from, name, as, term.space]))
      return
    }
    out.push('{')
    for (const [key, value] of Object.entries(x)) {
      if (value === undefined || HIDDEN.has(key)) continue
      out.push(key, ':')
      say(value)
      out.push(',')
    }
    out.push('}')
  }
  say(facts.definitions)
  say(facts.exports)
  say(facts.imports)
  say(facts.passesOn)
  say([facts.language, facts.package, facts.config, facts.replaces, facts.all])
  return out.join('')
}

/** Of a definition and an import: where they stand, and how they look. */
const HIDDEN: ReadonlySet<string> = new Set(['line', 'end', 'col', 'signature'])

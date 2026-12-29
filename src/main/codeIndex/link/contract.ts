// What is called without a line in the repo that says so: by the language, or by a library that got hold of it.
import type { Definition } from '@shared/codeIndex'
import { CALLED_DOWN, HANDS_OVER } from '../called'
import type { Term } from '../facts'
import type { Evaluator, Known, LinkedFile, Value } from './values'

/** They do their work by being there. */
const WORKS_ALONE: ReadonlySet<string> = new Set(['resource', 'output', 'module', 'provider', 'target', 'job', 'object', 'stage'])

export function contractOf(d: Known, e: Evaluator, owner: Known | undefined): Definition['calledBy'] {
  const { raw, file } = d
  if (raw.calledBy) return raw.calledBy
  if (WORKS_ALONE.has(raw.kind)) return 'language'
  const own = e.rules.byContract?.(d, owner)
  if (own) return own
  const marks = raw.marks?.filter((mark) => isOfLibrary(e, mark, file)) ?? []
  if (marks.length > 0) return marks.some((mark) => HANDS_OVER.test(wordOf(mark, file))) ? 'library' : 'perhaps'
  if (raw.fills && isGivenAway(e, raw.fills, file)) return 'library'
  const isMember = raw.kind === 'method' || raw.kind === 'field'
  if (e.rules.callsDown && owner?.raw.kind === 'class' && isMember && isOverOutside(e, owner)) return CALLED_DOWN.test(raw.name) ? 'library' : 'perhaps'
  if (raw.kind === 'class') return e.rules.callsDown && isOverOutside(e, d) ? 'perhaps' : undefined
  const isOpen = e.rules.isOpenName ? e.rules.isOpenName(raw.name) : !/^[_#]/.test(raw.name)
  return raw.kind === 'method' && isOpen && owner?.raw.kind !== 'interface' && takesInLibrary(e, file) ? 'perhaps' : undefined
}

/** The file has something from outside of the repo, that could be handed what stands in it. */
const takesInLibrary = (e: Evaluator, file: LinkedFile): boolean =>
  file.facts.imports.some((from) => {
    const files = e.rules.filesOf(file, from)
    return files === 'outside' || (files === 'plain' && !e.rules.knowsOwnLibrary)
  })

const isOutside = (value: Value): boolean => value?.v === 'outside' || value?.v === 'library'

/** The word that a mark ends with: `route` of `@app.route("/")`, and of what is taken in the name that it has where it comes from. */
function wordOf(mark: Term, file: LinkedFile): string {
  let at = mark
  while (at.is === 'call') at = at.of
  if (at.is === 'member' || at.is === 'free') return at.name
  if (at.is === 'import') return file.facts.imports[at.at]!.name ?? ''
  return at.is === 'def' ? file.definitions[at.at]!.raw.name : ''
}

/** `@app.route("/")`: what it begins with comes from a library, and not from the language. */
function isOfLibrary(e: Evaluator, mark: Term, file: LinkedFile): boolean {
  let at = mark
  for (let i = 0; i < 20; i++) {
    if (at.is === 'member' || at.is === 'call') at = at.of
    else if (at.is === 'import') {
      const from = file.facts.imports[at.at]!
      return e.rules.filesOf(file, from) === 'outside' && !e.rules.isOwnModule?.(from.from)
    } else if (at.is === 'local' && file.facts.locals[at.at]) at = file.facts.locals[at.at]!
    else if (at.is === 'def' && file.definitions[at.at]!.raw.kind === 'variable' && file.definitions[at.at]!.raw.value) at = file.definitions[at.at]!.raw.value!
    else return false
  }
  return false
}

/** `const hooks: Hooks = { onEnd() {} }`, `defineConfig({ plugins: [{ bundle() {} }] })`: the type, or the function that gets it, is not of the repo. */
function isGivenAway(e: Evaluator, fills: Term, file: LinkedFile): boolean {
  const found = e.find(fills, file)
  if (found.defs.length > 0) return false
  if (found.state === 'none' && found.value?.v === 'outside' && !found.value.isPlain) return true
  let at: Term = fills
  while (at.is === 'member' || at.is === 'item') at = at.of
  return at.is === 'takes' && isOutside(e.evaluate(at.of, file))
}

/** A class above it is not of the repo, so what stands in there can call down. */
function isOverOutside(e: Evaluator, type: Known, seen = new Set<Known>()): boolean {
  if (seen.has(type)) return false
  seen.add(type)
  const isAway = (value: Value): boolean => !value || isOutside(value) || (value.v === 'one' && isOverOutside(e, value.d, seen)) || (value.v === 'either' && value.of.some(isAway))
  return (type.raw.bases ?? []).some((base) => !e.rules.isPlainBase?.(base, type.file) && isAway(e.evaluate(base, type.file)))
}

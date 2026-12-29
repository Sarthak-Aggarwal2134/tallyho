// What Claude wants to run is drawn in the order in which it runs. A browser turns Hebrew and Arabic around, and what stands beside them, so
// that two files can seem to have changed places. jsdom draws nothing, so this pins the rule; what Chrome makes of it was measured
// (docs/architecture/questions.md).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (name: string): string => readFileSync(join(import.meta.dirname, '../src/renderer/src/styles', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
/** What the sheet says of this selector, in all its rules. */
const rulesOf = (css: string, selector: string): string =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.split(',').some((s) => s.trim() === selector)).map((m) => m[2]).join('')

describe('the order of a text that somebody allows', () => {
  it.each(['.call-field code', '.call-text pre', '.call-line > code', '.call-name', '.question-does'])('%s on the card of a question is that of its characters', (selector) => {
    expect(rulesOf(read('questions.css'), selector)).toMatch(/unicode-bidi: isolate-override/)
  })
  it.each(['.plan-body code', '.plan-body pre'])('%s in a plan too', (selector) => {
    expect(rulesOf(read('plan.css'), selector)).toMatch(/unicode-bidi: isolate-override/)
  })
  it.each(['.question-title', '.call-question p', '.call-question strong', '.call-question li > span'])('%s, words that nobody runs, turn nothing around beside them', (selector) => {
    expect(rulesOf(read('questions.css'), selector)).toMatch(/unicode-bidi: isolate(?!-)/)
  })
})

// The lines under a ticket's header have a margin on each side. A tab that lets its page grow gives the header a width of its own, and that very width
// would push the end of these lines, with the cross that puts them away, out of the page. jsdom has no layout, so the rules are read.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const STYLES = resolve(import.meta.dirname, '../src/renderer/src/styles')

it('the lines under the header keep their margin inside the page in every tab', () => {
  const rules = readdirSync(STYLES).flatMap((name) => [...readFileSync(join(STYLES, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! })))
  const wide = rules.filter((r) => /^\.dashboard:has\(.*\) > :not\(/.test(r.selector) && /width: 100%/.test(r.body))
  expect(wide.length).toBeGreaterThanOrEqual(2)
  for (const { selector } of wide) {
    const page = selector.slice(0, selector.lastIndexOf(' > :not('))
    const own = rules.findLast((r) => r.selector === `${page} > .head-lines`)
    expect(own?.body, page).toMatch(/width: auto;\s+max-width: 1056px/)
  }
})

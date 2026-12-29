// The app is called Tallyho. The name that it had before stands in src/shared/oldNames.ts, and in the few places that have to say it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '..')
const PLACES = ['src', 'scripts', 'resources', 'docs', 'package.json', 'package-lock.json', 'README.md', 'CLAUDE.md', 'THIRD_PARTY_NOTICES.md', 'LICENSE']
/** Written when the app had that name, and not brought up to date. */
const HISTORY = ['docs/specs', 'docs/superpowers', 'docs/mockups']
const NO_TEXT = /\.(?:png|webp|woff2?|ttf|otf|ico|icns)$/

/** With a space, a dash, a dot, an underscore or nothing between the two words, or with the next line of a comment. `.is-ticket .dashboard` is none. */
const OLD = /ticket(?:[\s_-]*|\.|\s*(?:\/\/|\*|#)\s*)dashboard/i
/** The new one is one word with one capital. "tally-ho" is what pilots call. */
const WRONG = /Tally[\s-]?Ho\b|Tally[\s-]ho\b/

/** Where a person who had the app before has to read the old name of the data folder, and only that. */
const TOLD: Record<string, string> = {
  'src/shared/oldNames.ts': 'the one place in the code',
  'docs/manual.md': 'where the data is',
  'docs/details.md': 'what kept its old name, under "The name"',
  'docs/going-back.md': 'an older version looks only in the old folder',
  'docs/testing-teams.md': 'which folder to delete in the end'
}

const files = PLACES.flatMap((place) => {
  const path = join(ROOT, place)
  return statSync(path).isDirectory() ? readdirSync(path, { recursive: true, encoding: 'utf8' }).map((f) => join(place, f)) : [place]
}).filter((f) => !HISTORY.some((h) => f.startsWith(`${h}/`)) && statSync(join(ROOT, f)).isFile())
const having = (pattern: RegExp): string[] => files.filter((f) => pattern.test(f.split('/').at(-1)!) || (!NO_TEXT.test(f) && pattern.test(readFileSync(join(ROOT, f), 'utf8'))))

describe('the name of the app', () => {
  it('looks at all that is the product', () => {
    expect(files).toEqual(expect.arrayContaining(['src/main/index.ts', 'src/main/meetings/helper/main.swift', 'src/renderer/index.html', 'resources/icon.svg', 'docs/architecture/README.md', 'package.json']))
    expect(files.length).toBeGreaterThan(300)
  })

  it('the old one, in any spelling, stands only where it is told why', () => {
    expect(['Ticket Dashboard', 'ticket-dashboard', 'ticket_dashboard', 'com.ticketdashboard.calendar', 'TicketDashboard', 'ticket.dashboard', 'Ticket\n  Dashboard', 'Ticket\n// Dashboard'].filter((s) => !OLD.test(s))).toEqual([])
    expect(having(OLD).filter((f) => !(f in TOLD)), 'say Tallyho there, or put the old name into src/shared/oldNames.ts').toEqual([])
  })

  it('and in the docs it is only the name of the folder, as code', () => {
    const docs = Object.keys(TOLD).filter((f) => f.endsWith('.md'))
    expect(docs.filter((f) => OLD.test(readFileSync(join(ROOT, f), 'utf8').replaceAll('`ticket-dashboard`', '')))).toEqual([])
  })

  it('and it still stands in each of these', () => {
    expect(Object.keys(TOLD).filter((f) => !having(OLD).includes(f))).toEqual([])
  })

  it('the new one is written in one way', () => {
    expect(['Tally Ho', 'TallyHo', 'Tally-Ho', 'Tally-ho', 'Tally ho'].filter((s) => !WRONG.test(s))).toEqual([])
    expect(having(WRONG)).toEqual([])
  })
})

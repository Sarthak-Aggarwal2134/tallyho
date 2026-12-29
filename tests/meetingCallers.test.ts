// A calendar is read only after the user's yes, macOS is made to ask only by his press, and a link opens only by one
// (docs/architecture/meetings.md). So this looks at the source: whoever takes hold of a step of that way stands here by name.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(import.meta.dirname, '../src')
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
const textOf = (file: string): string => readFileSync(join(SRC, file), 'utf8')
const linesWith = (what: RegExp): string[] => files.flatMap((f) => textOf(f).split('\n').filter((l) => what.test(l)).map((l) => `${f}: ${l.trim()}`)).sort()

describe('the meetings', () => {
  it('one desk reads, by one step, and has macOS ask by another, which only a press reaches', () => {
    expect(linesWith(/readers\S*\.(?:read|ask|prepare)\(/)).toEqual([
      'main/meetings/desk.ts: await d.readers.mac.ask().catch(() => undefined)',
      'main/meetings/desk.ts: const problem = await d.readers.mac.prepare()',
      'main/meetings/desk.ts: const reading = await d.readers[way].read(readingRange(at))'
    ])
    expect(linesWith(/\basked\(\)/)).toEqual(['main/meetings/desk.ts: async function asked(): Promise<boolean> {', "main/meetings/desk.ts: if (from === 'mac' && !(await asked())) return plan()"])
    // In `use` and `again`, which the window calls, and nowhere else.
    expect(linesWith(/\bpressed\(/)).toEqual(['main/meetings/desk.ts: async function pressed(): Promise<void> {', 'main/meetings/desk.ts: await pressed()', 'main/meetings/desk.ts: void pressed()'])
    expect(linesWith(/desk\.(?:use|again)\(/)).toEqual(['main/meetings/meetingsIpc.ts: ipcMain.handle(IPC.meetingsAgain, () => desk.again())', 'main/meetings/meetingsIpc.ts: ipcMain.handle(IPC.meetingsUse, (_event, way) => desk.use(from.parse(way)))'])
  })

  it('the answer of the user is saved in one place', () => {
    expect(linesWith(/\bsaveFrom\(/)).toEqual(['main/meetings/desk.ts: await d.saveFrom(next)', 'main/meetings/desk.ts: saveFrom(from: MeetingsFrom): Promise<unknown>'])
    expect(textOf('main/index.ts')).toContain('saveFrom: (meetingsFrom) => settings.update((s) => ({ ...s, meetingsFrom }))')
  })

  it('in the window only what somebody presses opens one, chooses a way or reads again', () => {
    const calls = linesWith(/meetings\.(?:use|again|open|goTo)\(/).filter((l) => l.startsWith('renderer/') && !l.startsWith('renderer/src/preview/'))
    expect(calls.map((l) => l.split(':')[0])).toEqual(calls.map(() => 'renderer/src/meetings/meetingsStore.ts'))
    expect(calls).toHaveLength(4)
  })
})

// A search in all of Slack or Jira reads private messages and takes a part of the usage limit, so only the user's own click starts one
// (docs/architecture/search.md). So this looks at the source: whoever starts one stands here by name. A new one is a decision.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const SRC = join(import.meta.dirname, '../src')
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
const lines = (what: RegExp): string[] => files.flatMap((f) => readFileSync(join(SRC, f), 'utf8').split('\n').filter((l) => what.test(l)).map((l) => `${f}: ${what.exec(l)![0]}`)).sort()

it('one click is the only thing that starts a search outside, and only the service starts its run', () => {
  expect(lines(/\bsearch\??\.run\b|IPC\.searchRun\b|'search:run'/)).toEqual(["main/ipc.ts: IPC.searchRun", 'preload/index.ts: IPC.searchRun', 'renderer/src/search/outsideStore.ts: search.run', "shared/ipc.ts: 'search:run'"])
  expect(lines(/\bclaude\.find\b/)).toEqual(Array.from({ length: 3 }, () => 'main/search/outsideSearch.ts: claude.find'))
  // `searchOutside()`, which the line in the list calls when it is chosen, and "Try again" after a failure.
  expect(lines(/\bsearchOutside\(.*/)).toEqual([
    'renderer/src/search/OutsidePanel.tsx: searchOutside(source, typed)}>',
    'renderer/src/search/TicketSearch.tsx: searchOutside(source, typed)',
    'renderer/src/search/outsideStore.ts: searchOutside(source: OutsideSource, typed: string): Promise<void> {'
  ])
})

it("everybody's tasks under an epic are asked for by the one button on its page, and by nothing that only looks at it", () => {
  expect(lines(/\bsearch\??\.askEpic\b|IPC\.searchAskEpic\b|'search:askEpic'/)).toEqual(['main/ipc.ts: IPC.searchAskEpic', 'preload/index.ts: IPC.searchAskEpic', 'renderer/src/tickets/epicStore.ts: search.askEpic', "shared/ipc.ts: 'search:askEpic'"])
  expect(lines(/\baskForTasks\(.*/)).toEqual(['renderer/src/tickets/EpicTasks.tsx: askForTasks(epic, way.via)}>', 'renderer/src/tickets/epicStore.ts: askForTasks(key: string, via: JiraVia): Promise<void> {'])
})

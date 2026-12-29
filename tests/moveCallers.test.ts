// Only the user's own click changes a status in Jira (docs/architecture/jira.md). So this looks at the source: whoever takes hold of
// `move`, or of its channel, stands here by name. A new one is a decision, not a side effect.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'

const SRC = join(import.meta.dirname, '../src')
/** There it is the name of the connector's tool, a text. */
const TOOL_NAME = /^main\/jira\/(claudeMoves|moveGuard)\.ts: (t|tools)\.move$/
const isIt = (n: ts.Node | undefined): boolean => n !== undefined && 'text' in n && (n.text === 'move' || n.text === 'jiraMove')

/** Where something is called `move` or `jiraMove` of an object, called or handed on, and where the channel stands as text. */
function usesIn(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(join(SRC, file), 'utf8'), ts.ScriptTarget.Latest, true)
  const uses: string[] = []
  const visit = (n: ts.Node): void => {
    const isUse =
      (ts.isPropertyAccessExpression(n) && isIt(n.name)) ||
      (ts.isElementAccessExpression(n) && isIt(n.argumentExpression)) ||
      (ts.isBindingElement(n) && isIt(n.propertyName ?? n.name)) ||
      (ts.isStringLiteralLike(n) && n.text === 'jira:move')
    if (isUse) uses.push(`${file}: ${n.getText().replace(/\s+/g, '')}`)
    ts.forEachChild(n, visit)
  }
  visit(source)
  return uses
}

it('the click on one move is the only thing that changes a status', () => {
  const uses = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).flatMap(usesIn)
  expect(uses.filter((u) => !TOOL_NAME.test(u)).sort()).toEqual([
    // The window's call arrives here, and nobody else in main calls the service.
    'main/ipc.ts: IPC.jiraMove',
    'main/ipc.ts: deps.jiraMoves?.move',
    // The service itself, on its way to Jira.
    'main/jira/jiraMoves.ts: r.way.move',
    // Which window may ask for it: that of the ticket itself, and none that has just come to the front by itself. It makes no call.
    'main/windows/gate.ts: IPC.jiraMove',
    'main/windows/gate.ts: IPC.jiraMove',
    'main/windows/gate.ts: IPC.jiraMove',
    'preload/index.ts: IPC.jiraMove',
    // `make()`, which only the click on a move calls.
    'renderer/src/dashboard/JiraStatus.tsx: getApi().jira.move',
    "shared/ipc.ts: 'jira:move'"
  ])
  const chip = readFileSync(join(SRC, 'renderer/src/dashboard/JiraStatus.tsx'), 'utf8')
  expect(chip.match(/\bmake\(.*/g)).toEqual(['make(t: Ticket, move: JiraMove): Promise<void> {', 'make(ticket, move)'])
})

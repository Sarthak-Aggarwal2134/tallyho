// Only the user's own click sends an answer to Slack (docs/architecture/slack-replies.md). So this looks at the source: whoever takes
// hold of a step of that way, called or handed on, stands here by name. A new one is a decision, not a side effect.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = join(import.meta.dirname, '../src')
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
const textOf = (file: string): string => readFileSync(join(SRC, file), 'utf8')

/** Where something of these names is taken from an object, imported, handed on or called by itself, and where the channel stands as text. */
function usesOf(names: string[], texts: string[] = []): string[] {
  return files
    .flatMap((file) => {
      const source = ts.createSourceFile(file, textOf(file), ts.ScriptTarget.Latest, true)
      const uses: string[] = []
      const isIt = (n: ts.Node | undefined): boolean => n !== undefined && 'text' in n && names.includes(n.text as string)
      const visit = (n: ts.Node): void => {
        const isUse =
          (ts.isPropertyAccessExpression(n) && isIt(n.name)) ||
          (ts.isElementAccessExpression(n) && isIt(n.argumentExpression)) ||
          (ts.isBindingElement(n) && isIt(n.propertyName ?? n.name)) ||
          (ts.isStringLiteralLike(n) && texts.includes(n.text))
        if (isUse) uses.push(`${file}: ${n.getText().replace(/\s+/g, '')}`)
        ts.forEachChild(n, visit)
      }
      visit(source)
      return uses
    })
    .sort()
}

describe('an answer in Slack', () => {
  it('goes from the field to main, and nobody else in the window or in main sends one', () => {
    expect(usesOf(['sendReply', 'slackReplySend'], ['slackReply:send'])).toEqual([
      // The window's call arrives here.
      'main/ipc.ts: IPC.slackReplySend',
      'main/ipc.ts: deps.replies?.sendReply',
      // Which window may ask for it, and when not. It makes no call.
      'main/windows/gate.ts: IPC.slackReplySend',
      'main/windows/gate.ts: IPC.slackReplySend',
      'preload/index.ts: IPC.slackReplySend',
      // `send()`, which only the button and the key in the field call.
      'renderer/src/dashboard/replyStore.ts: getApi().slackReply.sendReply',
      "shared/ipc.ts: 'slackReply:send'"
    ])
  })

  it('in the window the button and the key are the only ones that call it', () => {
    // What each file takes of it by name: others carry the texts from window to window, and only the field takes what sends one.
    const taken = files.flatMap((f) => [...textOf(f).matchAll(/import ([^;'"]*?) from '[^']*\/replyStore'/g)].map((m) => ({ f, names: m[1]! })))
    expect(taken.length).toBeGreaterThan(1)
    expect(taken.filter(({ names }) => !/^\{[^}]*\}$/.test(names))).toEqual([])
    expect(taken.filter(({ names }) => /\bsend\b/.test(names)).map(({ f }) => f)).toEqual(['renderer/src/dashboard/SlackReply.tsx'])
    // Nor is it taken in another way, such as by `import()`.
    expect(files.filter((f) => /['"][^'"]*\/replyStore['"]/.test(textOf(f).replaceAll(/import \{[^}]*\} from '[^']*\/replyStore'/g, '')))).toEqual([])
    const view = textOf('renderer/src/dashboard/SlackReply.tsx')
    expect(view.match(/\bsend\(.*/g)).toEqual(['send(ticket.id, key, { ...kept, place }, how)'])
    expect(view.match(/\bpress(?:\(|\}).*/g)).toEqual(['press(e: KeyboardEvent | MouseEvent): void {', 'press(e)', 'press}'])
    // Where it is made its name stands once, at its declaration: no other function there calls it, hands it on or gives it another name.
    const names: string[] = []
    const visit = (n: ts.Node): void => {
      if ((ts.isIdentifier(n) || ts.isStringLiteralLike(n)) && n.text === 'send') names.push(ts.SyntaxKind[n.parent.kind]!)
      ts.forEachChild(n, visit)
    }
    visit(ts.createSourceFile('replyStore.ts', textOf('renderer/src/dashboard/replyStore.ts'), ts.ScriptTarget.Latest, true))
    expect(names).toEqual(['FunctionDeclaration'])
  })

  it('in main one service makes the call, and one runner starts its run', () => {
    expect(usesOf(['call']).filter((u) => /calls\.call$/.test(u))).toEqual(['main/slack/replies.ts: d.calls.call'])
    // The others are that of a new Jira issue (tests/newTicketCallers.test.ts), and the one that reads the calendar (tests/meetingCallers.test.ts).
    expect(usesOf(['makeCall'])).toEqual(['main/jira/issueWays.ts: d.runner.makeCall', 'main/meetings/claudeCalendar.ts: d.runner.makeCall', 'main/slack/replyCall.ts: d.runner.makeCall'])
    expect(files.filter((f) => /\bcreateOneCallRunner\(/.test(textOf(f))).sort()).toEqual(['main/claude/oneCall.ts', 'main/index.ts'])
  })

  it('the tool that sends later is named only to be refused', () => {
    expect(files.filter((f) => textOf(f).includes('slack_schedule_message'))).toEqual(['main/watcher/writingTools.ts'])
    expect(files.filter((f) => /slack_send_message/.test(textOf(f)))).toEqual(['main/slack/replyCall.ts', 'main/watcher/writingTools.ts'])
  })
})

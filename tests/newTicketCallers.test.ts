// Only the user's own click makes an issue in Jira or puts a note into Slack (docs/architecture/new-tickets.md). So this looks at the
// source: whoever takes hold of a step of that way, called or handed on, stands here by name. A new one is a decision, not a side effect.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = join(import.meta.dirname, '../src')
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
const textOf = (file: string): string => readFileSync(join(SRC, file), 'utf8')

/** Where something of these names is taken from an object, handed on, or called by itself, and where the channel stands as text. */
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
          (ts.isCallExpression(n) && isIt(n.expression)) ||
          (ts.isStringLiteralLike(n) && texts.includes(n.text))
        if (isUse) uses.push(`${file}: ${(ts.isCallExpression(n) ? n.expression : n).getText().replace(/\s+/g, '')}`)
        ts.forEachChild(n, visit)
      }
      visit(source)
      return uses
    })
    .sort()
}

describe('an issue in Jira and a note in Slack', () => {
  it('go from the dialog to main, and nobody else in the window or in main asks for one', () => {
    expect(usesOf(['createIssue', 'newTicketCreateIssue'], ['newTicket:createIssue'])).toEqual([
      'main/ipc.ts: IPC.newTicketCreateIssue',
      'main/ipc.ts: deps.newIssues?.createIssue',
      'main/jira/issueFor.ts: d.issues.createIssue',
      // The one request with a token.
      'main/jira/issueWays.ts: createIssue',
      // Not from a window that has just come to the front by itself. It makes no call.
      'main/windows/gate.ts: IPC.newTicketCreateIssue',
      'preload/index.ts: IPC.newTicketCreateIssue',
      'renderer/src/tickets/newTicketStore.ts: getApi().newTicket.createIssue',
      "shared/ipc.ts: 'newTicket:createIssue'"
    ])
    // The same for a ticket that is there: one desk, which joins the two afterwards.
    expect(usesOf(['createIssueFor', 'newTicketCreateIssueFor'], ['newTicket:createIssueFor'])).toEqual([
      'main/index.ts: createIssueFor',
      'main/ipc.ts: IPC.newTicketCreateIssueFor',
      'main/windows/gate.ts: IPC.newTicketCreateIssueFor',
      'preload/index.ts: IPC.newTicketCreateIssueFor',
      'renderer/src/tickets/jiraFlow.ts: getApi().newTicket.createIssueFor',
      "shared/ipc.ts: 'newTicket:createIssueFor'"
    ])
    // In the window one press, or ⌘Enter in that form: Enter in a field, and the form's own submit, never get there.
    expect(usesOf(['createFor'])).toEqual(['renderer/src/tickets/JiraFirst.tsx: createFor'])
    const part = textOf('renderer/src/tickets/JiraFirst.tsx')
    expect(part.match(/\bpress(?:\(|\}).*/g)).toEqual(['press(e: KeyboardEvent | MouseEvent): void {', 'press(e)', expect.stringMatching(/^press\}/)])
    expect(textOf('main/ipc.ts').match(/issueFor\?\..*/g)).toEqual([expect.stringMatching(/^issueFor\?\.create\(r, it\)/), expect.stringMatching(/^issueFor\?\.look\(it\)/)])
    expect(usesOf(['createWithNote', 'newTicketWithNote'], ['newTicket:withNote'])).toEqual([
      'main/ipc.ts: IPC.newTicketWithNote',
      'main/ipc.ts: deps.notes?.createWithNote',
      'main/windows/gate.ts: IPC.newTicketWithNote',
      'preload/index.ts: IPC.newTicketWithNote',
      'renderer/src/tickets/newTicketStore.ts: getApi().newTicket.createWithNote',
      "shared/ipc.ts: 'newTicket:withNote'"
    ])
  })

  it('a session of Claude Code is taken over by the press on it alone, and its list is asked for by the picker alone', () => {
    // A status of Jira has a function of that name too.
    expect(usesOf(['takeOver', 'newTicketTakeOver'], ['newTicket:takeOver']).filter((u) => !u.startsWith('main/jira/'))).toEqual([
      'main/ipc.ts: IPC.newTicketTakeOver',
      'main/ipc.ts: deps.takeOver',
      'main/ipc.ts: deps.takeOver',
      'main/ipc.ts: deps.takeOver?.takeOver',
      'preload/index.ts: IPC.newTicketTakeOver',
      'renderer/src/tickets/SessionPicker.tsx: getApi().newTicket.takeOver',
      "shared/ipc.ts: 'newTicket:takeOver'"
    ])
    expect(usesOf(['newTicketSessions'], ['newTicket:sessions'])).toEqual(['main/ipc.ts: IPC.newTicketSessions', 'preload/index.ts: IPC.newTicketSessions', "shared/ipc.ts: 'newTicket:sessions'"])
    // Claude Code's own list: for that, and for the guard of a Resume.
    expect(usesOf(['createSessionLister'])).toEqual(['main/index.ts: createSessionLister'])
    const picker = textOf('renderer/src/tickets/SessionPicker.tsx')
    expect(picker.match(/\btake\(.*/g)).toEqual(['take(sessionId: string): Promise<void> {', 'take(s.sessionId)}>'])
    expect(picker.match(/\blook\(\)|onClick=\{look\}/g)).toEqual(['look()', 'onClick={look}'])
  })

  it('in the window only the two buttons and the key of the dialog make a ticket', () => {
    expect(usesOf(['makeInJira', 'makeWithNote'])).toEqual(['renderer/src/tickets/newTicketStore.ts: makeInJira', 'renderer/src/tickets/newTicketStore.ts: makeWithNote'])
    // The one of main has the same name, and makes a ticket on disk alone: of a hit of a search, and of a task on the page of an epic.
    expect(usesOf(['makeTicket']).filter((u) => u.startsWith('renderer/src/') && !u.startsWith('renderer/src/preview/'))).toEqual([
      'renderer/src/search/OutsidePanel.tsx: getApi().search.makeTicket',
      'renderer/src/tickets/EpicTasks.tsx: getApi().search.makeTicket',
      'renderer/src/tickets/NewTicketDialog.tsx: makeTicket'
    ])
    const dialog = textOf('renderer/src/tickets/NewTicketDialog.tsx')
    expect(dialog.match(/\bsubmit\(.*/g)).toEqual([
      'submit()',
      // Enter in a field, and the button "Add to To do": both only for a ticket that is made only here.
      'submit()',
      'submit(true)}>'
    ])
    expect(dialog).toContain("if (where === 'here') void submit()")
    expect(dialog.indexOf('submit(true)')).toBeGreaterThan(dialog.indexOf("{where === 'here' ? ("))
    expect(dialog.indexOf('submit(true)')).toBeLessThan(dialog.indexOf('key="there"'))
    expect(dialog.match(/\bpress(?:\(|\}).*/g)).toEqual(['press(e: KeyboardEvent | MouseEvent): void {', 'press(e)', 'press}'])
  })

  it('in main one service each makes the call, and the start of the app only looks', () => {
    expect(usesOf(['note']).filter((u) => /calls\.note$/.test(u))).toEqual(['main/slack/notes.ts: d.calls.note'])
    expect(usesOf(['create']).filter((u) => /way\.create$/.test(u))).toEqual(['main/jira/newIssues.ts: way.create'])
    expect(usesOf(['lookOpen'])).toEqual(['main/index.ts: newIssues.lookOpen'])
  })

  it('the tool that creates is named in one place, and to be refused', () => {
    expect(files.filter((f) => textOf(f).includes('createJiraIssue')).sort()).toEqual(['main/jira/issueWays.ts', 'main/watcher/writingTools.ts'])
  })
})

// Only the user's own click approves a plan (docs/architecture/plans.md) or allows a call (docs/architecture/questions.md): these are the two
// ways to say yes to Claude Code from the app. So this looks at the source: whoever takes hold of `approve` or `allowOnce`, of their channels,
// or writes the word that allows something to Claude Code, stands here by name. A new one is a decision, not a side effect.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'

const SRC = join(import.meta.dirname, '../src')
const NAMES = ['approve', 'plansApprove', 'allowOnce', 'questionsAllow']
const isIt = (n: ts.Node | undefined): boolean => n !== undefined && 'text' in n && NAMES.includes(n.text as string)

function usesIn(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(join(SRC, file), 'utf8'), ts.ScriptTarget.Latest, true)
  const uses: string[] = []
  const visit = (n: ts.Node): void => {
    const isUse =
      (ts.isPropertyAccessExpression(n) && isIt(n.name)) ||
      (ts.isElementAccessExpression(n) && isIt(n.argumentExpression)) ||
      (ts.isBindingElement(n) && isIt(n.propertyName ?? n.name)) ||
      (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && isIt(n.expression)) ||
      (ts.isStringLiteralLike(n) && ['plans:approve', 'questions:allowOnce', 'allow'].includes(n.text))
    if (isUse) uses.push(`${file}: ${n.getText().replace(/\s+/g, '')}`)
    ts.forEachChild(n, visit)
  }
  visit(source)
  return uses
}

it('a click on its own button is the only thing that approves a plan or allows a call, and each of the two answers is written in one place', () => {
  const uses = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).flatMap(usesIn)
  expect(uses.sort()).toEqual([
    'main/plans/planDesk.ts: \'allow\'',
    'main/plans/planIpc.ts: IPC.plansApprove',
    'main/plans/planIpc.ts: desk.approve',
    // The other of the two: "Allow once" on the card of one question.
    'main/questions/questionDesk.ts: \'allow\'',
    // Without a click: the app's own `update_summary`, by its whole name and no other (`asksNobody()`, docs/architecture/questions.md).
    'main/questions/questionDesk.ts: \'allow\'',
    'main/questions/questionIpc.ts: IPC.questionsAllow',
    'main/questions/questionIpc.ts: desk.allowOnce',
    // Neither of them: the one call that the user clicked for, which its guard let through (`byGuard`, docs/architecture/slack-replies.md).
    'main/server/eventServer.ts: \'allow\'',
    // Which window may ask for a plan's yes, and for both: not in the moment after it came to the front by itself. It makes no call.
    'main/windows/gate.ts: IPC.plansApprove',
    'main/windows/gate.ts: IPC.plansApprove',
    'main/windows/gate.ts: IPC.questionsAllow',
    'preload/index.ts: IPC.plansApprove',
    'preload/index.ts: IPC.questionsAllow',
    // The card's own function, which only its two buttons call.
    "renderer/src/dashboard/PlanCard.tsx: approve(e.detail,'ask')",
    "renderer/src/dashboard/PlanCard.tsx: approve(e.detail,'edit')",
    'renderer/src/dashboard/PlanCard.tsx: getApi().plans.approve',
    // The preview's own, in memory: it reaches no Claude Code.
    'renderer/src/preview/previewApi.ts: demoQuestions.allowOnce',
    // The same for this card and its one button.
    'renderer/src/questions/QuestionCard.tsx: allowOnce(e)',
    'renderer/src/questions/QuestionCard.tsx: getApi().questions.allowOnce',
    "shared/ipc.ts: 'plans:approve'",
    "shared/ipc.ts: 'questions:allowOnce'"
  ])
  const card = readFileSync(join(SRC, 'renderer/src/dashboard/PlanCard.tsx'), 'utf8')
  expect(card.match(/onClick=\{\(e\) => approve\(e\.detail, '(ask|edit)'\)\}/g)).toHaveLength(2)
  const question = readFileSync(join(SRC, 'renderer/src/questions/QuestionCard.tsx'), 'utf8')
  expect(question.match(/onClick=\{\(e\) => !isWritten && allowOnce\(e\)\}/g)).toHaveLength(1)
})

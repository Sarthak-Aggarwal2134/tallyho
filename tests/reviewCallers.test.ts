// Only the user's own press sends a review to GitHub (docs/architecture/changes-tab.md). So this looks at the source: whoever takes hold
// of a step of that way stands here by name, and so does every place that starts `gh`. A new one is a decision, not a side effect.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = join(import.meta.dirname, '../src')
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
const textOf = (file: string): string => readFileSync(join(SRC, file), 'utf8')

function usesOf(names: string[], texts: string[] = []): string[] {
  return files
    .flatMap((file) => {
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
      visit(ts.createSourceFile(file, textOf(file), ts.ScriptTarget.Latest, true))
      return uses
    })
    .sort()
}

describe('a review for GitHub', () => {
  it('goes from the button to main, and nobody else in the window or in main sends one', () => {
    expect(usesOf(['sendReview', 'diffSend'], ['diff:send'])).toEqual([
      'main/diff/diffIpc.ts: IPC.diffSend',
      'main/diff/diffIpc.ts: sender.sendReview',
      // Which window may ask for it, when not, that the pull request is the last of its ticket, and the words when it is not. It makes no call.
      'main/windows/gate.ts: IPC.diffSend',
      'main/windows/gate.ts: IPC.diffSend',
      'main/windows/gate.ts: IPC.diffSend',
      'main/windows/gate.ts: IPC.diffSend',
      'preload/index.ts: IPC.diffSend',
      // `press()`, which only the button calls.
      'renderer/src/dashboard/changes/ReviewDialog.tsx: getApi().diff.sendReview',
      "shared/ipc.ts: 'diff:send'"
    ])
    expect(textOf('renderer/src/dashboard/changes/ReviewDialog.tsx').match(/\bpress\(.*/g)).toEqual(['press(e)}>'])
  })

  it('one place writes to GitHub, and every other call only reads', () => {
    expect(files.filter((f) => /'POST'|'PATCH'|'PUT'|'DELETE'|--method=|'-X'/.test(textOf(f)) && f.startsWith('main/diff/'))).toEqual(['main/diff/reviewSender.ts'])
    // `gh pr checks` lists the checks and starts none.
    // Each call of `gh`, by its first words. Of the first two of `pr view` one reads the commit again, and one the review and the checks of the ticket's
    // own pull request for the board (`standsNow()`), which goes along with a look that the app takes anyway.
    const calls = ['ghHosts', 'pullReader', 'reviewSender'].flatMap((f) => [...textOf(`main/diff/${f}.ts`).matchAll(/\bgh\(\[([^\]]*)/g)].map((m) => m[1]!.split(',').slice(0, 3).join(',').replaceAll(/\s+/g, ' ').trim()))
    expect(calls).toEqual(["'auth', 'status', '--hostname'", "'pr', 'view', url", "'pr', 'view', url", "'pr', 'checks', url", "'pr', 'view', ...named", "'pr', 'diff', at.url", "...HTTP_READ, '--hostname', at.host", "'api', '--method', 'POST'"])
    // A token is never asked for.
    expect(files.filter((f) => /show-token|'token'/.test(textOf(f)) && f.startsWith('main/diff/'))).toEqual([])
    expect(files.filter((f) => f.startsWith('main/diff/') && /\bgh\(\[/.test(textOf(f))).sort()).toEqual(['main/diff/ghHosts.ts', 'main/diff/pullReader.ts', 'main/diff/reviewSender.ts'])
    expect(textOf('main/diff/pullReader.ts')).toContain("const HTTP_READ = ['api', '--method', 'GET']")
  })

  it('the real gh is looked for in one place, so no test and no preview can reach it', () => {
    expect(files.filter((f) => /\bcreateGh\(/.test(textOf(f))).sort()).toEqual(['main/diff/gh.ts', 'main/index.ts'])
    expect(files.filter((f) => /findBinary\('gh'/.test(textOf(f)))).toEqual(['main/index.ts'])
  })
})

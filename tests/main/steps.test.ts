// The steps of a path: each stands where Claude says, with its name on the line, or it is not there. Where one ends, whether it changed and what its
// code is now comes from the files.
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { StoryStep } from '@shared/board'
import type { CodeGraph } from '@shared/codeGraph'
import type { DiffHunk } from '@shared/diff'
import { createStepLook, readStep, type ChangeLook, type StepWhere } from '../../src/main/board/steps'

let top: string
let where: StepWhere
const put = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(join(top, path)), { recursive: true })
  await writeFile(join(top, path), text)
}
const MAIL = `import { post } from 'mail-kit'

export async function sendMail(mail: Mail): Promise<void> {
  try {
    await post(mail)
  } catch (error) {
    putBack(mail)
  }
}

function putBack(mail: Mail): void {
  waiting.push(mail)
}
`
const KIT = 'def post(mail):\n    """Sends one."""\n    if full:\n        raise Refused(mail)\n    return 1\n\ndef other():\n    pass\n'
beforeEach(async () => {
  top = await realpath(await mkdtemp(join(tmpdir(), 'td-steps-')))
  await put('src/mail.ts', MAIL)
  await put('.venv/lib/python3.12/site-packages/mail_kit/client.py', KIT)
  await put('.venv/lib/python3.12/site-packages/mail_kit-1.4.0.dist-info/RECORD', 'mail_kit/client.py,,\n')
  where = { folder: top, repo: top, files: ['src/mail.ts'], env: {}, home: top }
})
afterEach(() => rm(top, { recursive: true, force: true, maxRetries: 5 }))

const part = (newStart: number, ...lines: string[]): DiffHunk => ({ oldStart: newStart, oldLines: 0, newStart, newLines: lines.filter((l) => l[0] !== '-').length, head: '', lines })
const git = (its: Record<string, Awaited<ReturnType<ChangeLook['of']>>> = {}, gone: string[] = []): ChangeLook => ({ of: async (file) => its[file] ?? [], gone: async () => new Set(gone) })
const changed = git({ 'src/mail.ts': [part(11, ...MAIL.split('\n').slice(10, 13).map((l) => `+${l}`))] })
const look = (name: unknown, file: unknown, line: unknown, library?: unknown): Promise<object | undefined> => createStepLook(where, changed)({ name, file, line, library })

describe('a step', () => {
  it('is found with its name on its line, where it ends, and whether git has changed something in it', async () => {
    expect(await look('sendMail', 'src/mail.ts', 3)).toEqual({ name: 'sendMail', file: 'src/mail.ts', line: 3, to: 9, print: expect.stringMatching(/^[0-9a-f]{12}$/), whole: expect.any(String), wasThere: true })
    expect(await look('putBack', 'src/mail.ts', 11)).toMatchObject({ name: 'putBack', file: 'src/mail.ts', line: 11, to: 13, isChanged: true, wasThere: false })
  })

  it('has the line on which its name really stands, when that is near', async () => {
    expect(await look('sendMail()', 'src/mail.ts', 5)).toMatchObject({ line: 3 })
    expect(await look('Desk.putBack', 'src/mail.ts', 11)).toMatchObject({ name: 'putBack', line: 11 })
    await put('src/desk.ts', `class Desk {\n  putBack() {}\n}\n`)
    expect(await look('Desk.putBack', 'src/desk.ts', 2)).toMatchObject({ name: 'Desk.putBack' })
    for (const odd of ['any words.putBack', 'one\ntwo\u202e.putBack', 'Table.putBack']) expect(await look(odd, 'src/desk.ts', 2)).toMatchObject({ name: 'putBack' })
    // Near to both, and the nearer one counts.
    expect(await look('putBack', 'src/mail.ts', 8)).toMatchObject({ line: 7 })
  })

  it('that is not there is none', async () => {
    for (const [name, file, line] of [['sendMail', 'src/mail.ts', 12], ['send', 'src/mail.ts', 3], ['sendMail', 'src/none.ts', 3], ['sendMail', 'src/mail.ts', 99], ['sendMail', 'src/mail.ts', undefined], ['', 'src/mail.ts', 3], ['()', 'src/mail.ts', 3], [7, 'src/mail.ts', 3], ['a b', 'src/mail.ts', 3], ['sendMail', '../x', 3], [`x${'y'.repeat(200)}`, 'src/mail.ts', 3]]) {
      expect(await look(name, file, line), JSON.stringify([name, file, line])).toBeUndefined()
    }
  })

  it('of a library has the installed package, and never counts as changed', async () => {
    const is = { name: 'post', file: 'mail_kit/client.py', line: 1, to: 5, print: expect.any(String), whole: expect.any(String), library: { name: 'mail_kit', version: '1.4.0' } }
    expect(await look('post', 'mail_kit/client.py', 1, 'Mail Kit')).toEqual(is)
    expect(await look('post', '.venv/lib/python3.12/site-packages/mail_kit/client.py', 1)).toEqual(is)
    expect(await look('post', join(top, '.venv/lib/python3.12/site-packages/mail_kit/client.py'), 1)).toEqual(is)
    expect(await look('refuse', 'mail_kit/client.py', 1, 'mail-kit')).toBeUndefined()
  })

  it('of the own code is no library, whatever Claude calls it', async () => {
    expect(await look('sendMail', 'src/mail.ts', 3, 'mail-kit')).not.toHaveProperty('library')
  })

  it('is nothing of git, by whatever name or link', async () => {
    await put('.git/config', '[remote]\n\turl = https://user:SECRET@example.com/x\n')
    await symlink(join(top, '.git'), join(top, 'meta'))
    for (const file of ['.git/config', '.GIT/config', 'meta/config']) expect(await look('url', file, 2), file).toBeUndefined()
    expect(await readStep({ name: 'url', file: 'meta/config', line: 2, before: 'ran', now: 'ran' }, where)).toEqual({ is: 'unread' })
  })

  it('is found by no link out of the folder', async () => {
    await symlink('/etc', join(top, 'src/etc'))
    expect(await look('root', 'src/etc/passwd', 1)).toBeUndefined()
  })

  it('counts as changed when a line in it is gone', async () => {
    const its = createStepLook(where, git({ 'src/mail.ts': [part(5, '     await post(mail)', '-    more()')] }))
    expect(await its({ name: 'sendMail', file: 'src/mail.ts', line: 3 })).toMatchObject({ isChanged: true })
    expect(await its({ name: 'putBack', file: 'src/mail.ts', line: 11 })).not.toHaveProperty('isChanged')
  })

  it('in a new file has changed and was not there, but where its first line went from another file nobody can tell that', async () => {
    const step = { name: 'putBack', file: 'src/mail.ts', line: 11 }
    expect(await createStepLook(where, git({ 'src/mail.ts': 'new' }))(step)).toMatchObject({ isChanged: true, wasThere: false })
    const moved = await createStepLook(where, git({ 'src/mail.ts': 'new' }, ['function putBack(mail: Mail): void {']))(step)
    expect(moved).toMatchObject({ isChanged: true })
    expect(moved).not.toHaveProperty('wasThere')
  })

  it('says when nobody can tell whether it changed', async () => {
    expect(await createStepLook(where, git({ 'src/mail.ts': 'unknown' }))({ name: 'putBack', file: 'src/mail.ts', line: 11 })).toEqual({ name: 'putBack', file: 'src/mail.ts', line: 11, to: 13, print: expect.any(String), whole: expect.any(String), isUnsure: true })
    await put('src/mail.rb', 'def send\n  a\nend\ndef other\n  b\nend\n')
    const its = await createStepLook(where, git({ 'src/mail.rb': [part(4, ' def other', '+  b', ' end')] }))({ name: 'send', file: 'src/mail.rb', line: 1 })
    expect([its!.isUnsure, its!.isChanged]).toEqual([true, undefined])
  })
})

describe('its code', () => {
  const step = (over: Partial<StoryStep>): StoryStep => ({ name: 'post', file: 'mail_kit/client.py', line: 1, to: 5, library: { name: 'mail_kit' }, before: 'ran', now: 'ran', ...over })
  const told = async (over: Partial<StoryStep>, graph?: CodeGraph): Promise<string[]> => {
    const code = await readStep(step(over), where, graph)
    return code.is !== 'lines' ? [code.is] : code.rows.map((r) => `${r.at}${r.isKey ? '>' : ' '}${r.text}`)
  }

  it('is all of it as it is, with the lines that matter marked', async () => {
    expect(await told({ key: { line: 3, to: 4 } })).toEqual(['1 def post(mail):', '2     """Sends one."""', '3>    if full:', '4>        raise Refused(mail)', '5     return 1'])
  })

  it('goes along when lines came before it, and is gone when its name is', async () => {
    const its = (await look('putBack', 'src/mail.ts', 11)) as StoryStep
    await put('src/mail.ts', `${'// more\n'.repeat(40)}${MAIL}`)
    expect(await told({ ...its, library: undefined, key: { line: 12, to: 12 } })).toEqual(['51 function putBack(mail: Mail): void {', '52>  waiting.push(mail)', '53 }'])
    // Which line it was nobody knows once there are others in it.
    await put('src/mail.ts', MAIL.replace('  waiting.push', '  log()\n  waiting.push'))
    expect(await told({ ...its, library: undefined, key: { line: 12, to: 12 } })).toEqual(['11 function putBack(mail: Mail): void {', '12   log()', '13   waiting.push(mail)', '14 }'])
    await put('src/mail.ts', 'nothing\n')
    expect(await told({ ...its, library: undefined })).toEqual(['gone'])
  })

  it('that is long has its head and what is around the lines that matter, and no line is endless', async () => {
    await put('src/long.ts', ['function long() {', ...Array.from({ length: 200 }, (_, i) => `  a${i + 2}()${i === 98 ? 'x'.repeat(5000) : ''}`), '}'].join('\n'))
    const rows = await told({ name: 'long', file: 'src/long.ts', line: 1, to: 202, library: undefined, key: { line: 100, to: 101 } })
    expect([rows[0], rows[1], rows.at(-1), rows.length]).toEqual(['1 function long() {', '2   a2()', '109   a109()', 21])
    expect(rows.filter((r) => r.includes('>'))).toHaveLength(2)
    expect(Math.max(...rows.map((r) => r.length))).toBeLessThan(500)
    expect((await told({ name: 'long', file: 'src/long.ts', line: 1, to: 202, library: undefined })).length).toBe(44)
  })

  it('of a file that a board names and that is none of the packages is never read', async () => {
    await put('secret.py', 'def post(): pass\n')
    expect(await told({ file: '../../../../secret.py' })).toEqual(['unread'])
    expect(await told({ file: 'secret.py' })).toEqual(['unread'])
    expect(await told({ file: '../secret.py', library: undefined })).toEqual(['unread'])
    // By a link out it is none either.
    const out = await mkdtemp(join(tmpdir(), 'td-out-'))
    await writeFile(join(out, 'a.ts'), 'function post() {}\n')
    await symlink(join(out, 'a.ts'), join(top, 'src/link.ts'))
    expect(await told({ file: 'src/link.ts', library: undefined })).toEqual(['unread'])
    await rm(out, { recursive: true })
  })

  it('is not there any more only when the file was read and has no such name; else it cannot be read', async () => {
    const own = { name: 'putBack', line: 11, print: 'x', library: undefined }
    expect(await told({ ...own, file: 'src/none.ts' })).toEqual(['unread'])
    await put('src/far.ts', `${'\n'.repeat(900)}putBack()\n`)
    expect(await told({ ...own, file: 'src/far.ts' })).toEqual(['unread'])
    await put('src/far.ts', 'other()\n')
    expect(await told({ ...own, file: 'src/far.ts' })).toEqual(['gone'])
  })

  it('of a library is that of the place that Claude named, by its version, also in a package inside of another', async () => {
    const kit = async (dir: string, version: string, calls: string): Promise<void> => {
      await put(`${dir}/kit/i.js`, `function route() {\n  ${calls}()\n}\n`)
      await put(`${dir}/kit/package.json`, `{"version":"${version}"}`)
    }
    await kit('svc/node_modules', '1.0.0', 'one')
    await kit('apps/web/deep/node_modules', '2.0.0', 'two')
    await kit('node_modules/.pnpm/kit@3.0.0/node_modules', '3.0.0', 'three')
    where = { ...where, files: ['apps/web/deep/a.ts', 'svc/b.ts'] }
    const at = async (file: string): Promise<unknown[]> => {
      const its = await createStepLook(where, git())({ name: 'route', file, line: 1 })
      const code = its && (await readStep({ ...its, before: 'ran', now: 'ran' }, where))
      return [its?.library?.version, code?.is === 'lines' ? code.rows[1]!.text.trim() : code?.is]
    }
    expect(await at('svc/node_modules/kit/i.js')).toEqual(['1.0.0', 'one()'])
    expect(await at(join(top, 'apps/web/deep/node_modules/kit/i.js'))).toEqual(['2.0.0', 'two()'])
    expect(await at('node_modules/.pnpm/kit@3.0.0/node_modules/kit/i.js')).toEqual(['3.0.0', 'three()'])
    // Two that lie beside each other, and nobody said which. And one in a folder that is not looked at.
    expect(await at('kit/i.js')).toEqual([undefined, undefined])
    await kit('tools/node_modules', '4.0.0', 'four')
    expect(await at('tools/node_modules/kit/i.js')).toEqual([undefined, undefined])
    // Another version is installed since.
    const its = await createStepLook(where, git())({ name: 'route', file: 'svc/node_modules/kit/i.js', line: 1 })
    await kit('svc/node_modules', '1.1.0', 'one')
    expect(await readStep({ ...its!, before: 'ran', now: 'ran' }, where)).toEqual({ is: 'unread' })
  })

  const graph: CodeGraph = {
    source: { dir: '', path: '', stamp: '' },
    nodes: [
      { id: 'f', label: 'mail.ts', file: 'src/mail.ts', line: 1 },
      { id: 'send', label: 'sendMail()', file: 'src/mail.ts', line: 3 },
      { id: 'back', label: 'putBack()', file: 'src/mail.ts', line: 11 },
      ...Array.from({ length: 9 }, (_, i) => ({ id: `u${i}`, label: `use${i}()`, file: `src/u${9 - i}.ts`, line: i }))
    ],
    edges: [{ source: 'send', target: 'back', relation: 'calls' }, { source: 'f', target: 'back', relation: 'contains' }, { source: 'back', target: 'back', relation: 'calls' }, ...Array.from({ length: 9 }, (_, i) => ({ source: `u${i}`, target: 'send', relation: 'calls' }))]
  }
  it('has who uses it and what it uses, where the graph knows it, and says nothing where it does not', async () => {
    const own = { name: 'putBack', file: 'src/mail.ts', line: 11, library: undefined }
    expect(await readStep(step(own), where, graph)).toMatchObject({ usedBy: { count: 1, some: [{ name: 'sendMail', file: 'src/mail.ts', line: 3 }] } })
    expect(await readStep(step(own), where, graph)).not.toHaveProperty('uses')
    const send = await readStep(step({ ...own, name: 'sendMail', line: 3 }), where, graph)
    expect(send).toMatchObject({ uses: { count: 1, some: [{ name: 'putBack' }] }, usedBy: { count: 9 } })
    expect(send.is === 'lines' && send.usedBy!.some.map((u) => u.file)).toEqual(['src/u1.ts', 'src/u2.ts', 'src/u3.ts', 'src/u4.ts', 'src/u5.ts', 'src/u6.ts', 'src/u7.ts', 'src/u8.ts'])
    // One that is new since the graph was made: that nobody uses it would be made up.
    const none = await readStep(step(own), where, { ...graph, nodes: graph.nodes.filter((n) => n.id !== 'back') })
    expect(none).not.toHaveProperty('usedBy')
    expect(await readStep(step({}), where, graph)).not.toHaveProperty('usedBy')
  })
})

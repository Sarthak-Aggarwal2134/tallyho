// No use goes without a word: what no link explains is counted, also when others are known.
import { describe, expect, it } from 'vitest'
import { type Users, usersWords } from '@shared/codeIndex'
import { indexOf, linksIn, usersIn } from './world'

const at = (uses: Users['sure']): string[] => uses.flatMap((u) => u.lines.map((l) => `${u.file}:${l}`))
const saidOf = (u: Users): string[] => [...at(u.sure), ...at(u.unsure), ...u.throughBase.flatMap((b) => at(b.users)), ...(u.search?.places ?? []).map((p) => `${p.file}:${p.line}`)]
/** The line that is marked with <<. */
const marked = (files: Record<string, string>): string => Object.entries(files).flatMap(([p, t]) => t.split('\n').flatMap((l, n) => (l.includes('<<') ? [`${p}:${n + 1}`] : [])))[0]!

describe('a use that no link explains is said, when another one is known', () => {
  it.each<[string, string, Record<string, string>]>([
    ['a mixin calls what only the class below has', 'a.py#C.step', { 'a.py': 'class Mixin:\n    def go(self):\n        self.step()  # <<\n\nclass C(Mixin):\n    def step(self): ...\n', 'test_a.py': 'from a import C\n\ndef test():\n    C().step()\n' }],
    ['a fixture puts it there', 'a.py#App.stop', { 'a.py': 'class App:\n    def stop(self): ...\n', 'conftest.py': 'import pytest\nfrom a import App\n\n@pytest.fixture(autouse=True)\ndef app(request):\n    request.instance.app = App()\n', 'test_a.py': 'from a import App\n\nclass TestApp:\n    def test_one(self):\n        self.app.stop()  # <<\n\ndef test_two():\n    App().stop()\n' }],
    ['isinstance with a name for two classes', 'a.py#A.send', { 'a.py': 'class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\nBOTH = (A, B)\n\ndef go(x):\n    if isinstance(x, BOTH):\n        x.send()  # <<\n\nA().send()\n' }],
    ['its place in a text, with a test that calls it', 'pkg/scale.py#Scaler', { 'pkg/__init__.py': '', 'pkg/scale.py': 'class Scaler: ...\n', 'pkg/defaults.py': "SCALER = 'pkg.scale:Scaler'  # <<\n", 'test_scale.py': 'from pkg.scale import Scaler\n\nScaler()\n' }],
    ['its place in Terraform, with a test that calls it', 'app.py#handler', { 'app.py': 'def handler(e, c): ...\n', 'main.tf': 'resource "aws_lambda_function" "f" {\n  handler = "app.handler" # <<\n}\n', 'test_app.py': 'from app import handler\n\nhandler(1, 2)\n' }],
    ['JavaScript: a method that a mixin calls', 'a.js#C.step', { 'a.js': 'class Mixin { go() { this.step() } } // <<\nclass C extends Mixin { step() {} }\nnew C().step()\n' }],
    ['a field of a class of the repo that nobody sets there', 'a.py#A.send', { 'a.py': 'class A:\n    def send(self): ...\n\nclass Box: ...\n\ndef fill(b):\n    b.a = A()\n\ndef go(b: Box):\n    b.a.send()  # <<\n\nA().send()\n' }]
  ])('%s', async (_, id, files) => expect(saidOf(await usersIn(files, id))).toContain(marked(files)))
})

it('a member that a class of the repo does not have is unknown, and unsure by its name; of two types that could be meant, the one that has it counts', async () => {
  const index = await indexOf({ 'a.py': 'class Mixin:\n    def go(self): self.step()\nclass C:\n    def step(self): ...\n', 'b.ts': 'interface Ok { value: { send(): void } }\ninterface Err { why: string }\nexport function go(r: Ok | Err) { if ("value" in r) r.value.send() }\n' })
  expect(linksIn(index, 'calls')).toEqual(['a.py#Mixin.go calls? a.py#C.step', 'b.ts#go calls b.ts#Ok.value.send'])
})

describe('the answer says how much of it nobody can explain, and stays short', () => {
  const files = {
    'lib/a.py': 'class A:\n    def run(self): ...\nclass B:\n    def run(self): ...\nA().run()\nB().run()\n# run it\n',
    'use.py': 'from lib.a import A\nA().run()\nprint("run")\n',
    ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`far${String(i).padStart(2, '0')}.txt`, 'run\n'.repeat(5)]))
  }
  it('the nearest places come first; what is another definition, or leads to one, is explained', async () => {
    const u = await usersIn(files, 'lib/a.py#A.run')
    expect(at(u.sure)).toEqual(['lib/a.py:5', 'use.py:2'])
    // Two of B, one remark, one text, and two hundred far away.
    expect(u.search).toMatchObject({ name: 'run', total: 204, open: 202, inFiles: 42 })
    expect(u.search!.places).toEqual([{ file: 'lib/a.py', line: 7 }, { file: 'use.py', line: 3 }, { file: 'far00.txt', line: 1 }, { file: 'far00.txt', line: 2 }, { file: 'far00.txt', line: 3 }])
    expect(usersWords(u)).toBe('2 sure uses, and 202 more places with the word "run" that no link explains: lib/a.py:7, use.py:3, far00.txt:1, far00.txt:2, far00.txt:3, and more.')
  })

  it('says each kind of use apart, and nothing of what there is none of', async () => {
    const six = Object.fromEntries(['aix', 'darwin', 'linux', 'windows', 'freebsd', 'plan9'].map((o) => [`m_${o}.py`, `class C${o}:\n    def many(self): ...\n`]))
    const u = await usersIn({ ...six, 'use.py': 'from m_aix import Caix\nCaix().many()\ndef go(x):\n    x.many()\n    x.many()\n' }, 'm_aix.py#Caix.many')
    expect([u.open, u.search?.open]).toEqual([2, 0])
    expect(usersWords(u)).toBe('1 sure use, and 2 calls that fit more than 5 definitions of this name.')
    expect(usersWords(await usersIn({ 'a.py': 'def alone(): ...\nalone()\n' }, 'a.py#alone'))).toBe('1 sure use. The word "alone" stands nowhere else in 1 file.')
  })
})

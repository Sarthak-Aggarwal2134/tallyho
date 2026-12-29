// "No use found" is only said when the name stands nowhere else in the folder, and nothing calls it by contract.
import { describe, expect, it } from 'vitest'
import { isNoUseFound, noUseWords, type Users } from '@shared/codeIndex'
import { indexOf, usersIn } from './world'

const GO = { 'go.mod': 'module x.com/y\n' }
const placesOf = (u: Users): string[] => (u.search?.places ?? []).map((p) => `${p.file}:${p.line}`)

describe('something that is used is never called unused', () => {
  it.each<[string, Record<string, string>, string]>([
    ['Go: through an interface', { ...GO, 'a.go': 'package a\ntype Sender interface { Send() }\ntype Mail struct{}\nfunc (m *Mail) Send() {}\nfunc use(s Sender) { s.Send() }\nfunc main() { use(&Mail{}) }\n' }, 'a.go#Mail.Send'],
    ['TypeScript: through an interface that the class does not name', { 'a.ts': 'interface P { load(): void }\nclass K { load() {} }\nexport function go(p: P) { p.load() }\ngo(new K())\n' }, 'a.ts#K.load'],
    ['TypeScript: of what a factory gives back', { 'a.ts': 'export interface P { load(): void }\nexport function make(): P {\n  return { load() {} }\n}\nmake().load()\n' }, 'a.ts#make.load'],
    ['a method that is handed on, of something without a type', { 'a.py': 'class C:\n    def lonely(self): pass\ndef go(c, bus):\n    bus.on("x", c.lonely)\n' }, 'a.py#C.lonely'],
    ['by its name in a text', { 'a.py': "class C:\n    def lonely(self): pass\ndef go(c):\n    getattr(c, 'lonely')()\n" }, 'a.py#C.lonely'],
    ['from a file of another language', { 'app.py': 'def handler(e, c): pass\n', 'main.tf': 'resource "aws_lambda_function" "f" {\n  handler = "app.handler"\n}\n' }, 'app.py#handler'],
    ['a constructor', { 'a.py': 'class C:\n    def __init__(self): pass\nC()\n' }, 'a.py#C.__init__'],
    ['scripts that share a global', { 'a.js': 'function start() {}\n', 'b.js': 'start()\n' }, 'a.js#start'],
    ['Terraform: in a line with a syntax error', { 'v.tf': 'variable "region" {}\n', 'main.tf': 'output "a" {\n  value = = var.region\n}\n' }, 'v.tf#var.region'],
    ['Terraform: of a block that an override file has too', { 'main.tf': 'resource "x" "y" {}\noutput "o" { value = x.y.id }\n', 'main_override.tf': 'resource "x" "y" { z = 1 }\n' }, 'main.tf#x.y'],
    ['Terraform: in a file without rules', { 'v.tf': 'variable "region" {}\n', 'main.tf.json': '{"output":{"o":{"value":"${var.region}"}}}' }, 'v.tf#var.region'],
    ['the sixth of the functions that fit', { ...GO, 'use.go': 'package a\nfunc Go() { open() }\n', ...Object.fromEntries(['aix', 'darwin', 'linux', 'windows', 'freebsd', 'plan9'].map((o) => [`open_${o}.go`, 'package a\nfunc open() {}\n'])) }, 'open_plan9.go#open'],
    ['Python: over a base that is a variable', { 'a.py': 'class X:\n    def go(self): self.close()\n    def close(self): pass\nclass Y: pass\nimport sys\n_Base = X if sys.argv else Y\nclass Own(_Base):\n    def close(self): pass\nOwn().go()\n' }, 'a.py#Own.close']
  ])('%s', async (_, files, id) => {
    const users = await usersIn(files, id)
    expect(isNoUseFound(users)).toBe(false)
    expect(noUseWords(users) ?? '').not.toMatch(/^No use found/)
  })
})

describe('what no link leads to is looked for by its name', () => {
  it('each place is shown but its own definition; what it is of another one is said, and comes last', async () => {
    const files = {
      'a.py': 'class C:\n    def lonely(self): pass\n',
      'b.py': 'class D:\n    def lonely(self): pass\nD().lonely()\n# lonely, as in C.lonely\nlonelyish = 1\n',
      'notes.md': 'Ask “lonely” first.\r\nnot_lonely\n'
    }
    const users = await usersIn(files, 'a.py#C.lonely')
    expect(users.search).toMatchObject({ name: 'lonely', files: 3, total: 4, inFiles: 2, unread: [] })
    expect(users.search!.places).toEqual([{ file: 'b.py', line: 4 }, { file: 'notes.md', line: 1 }, { file: 'b.py', line: 2, isOf: 'b.py#D.lonely' }, { file: 'b.py', line: 3, isOf: 'b.py#D.lonely' }])
    expect(isNoUseFound(users)).toBe(false)
    expect(noUseWords(users)).toBe('No link leads to it. The word "lonely" stands in 4 more places in 2 files, and 2 of them could be a use of it.')
  })

  it('the last part of an address', async () => {
    expect(placesOf(await usersIn({ 'v.tf': 'variable "region" {}\n', 'run.sh': 'terraform apply -var region=eu\n' }, 'v.tf#var.region'))).toEqual(['run.sh:1'])
  })

  it('shows some and counts them all', async () => {
    const users = await usersIn({ 'a.py': 'def lonely(): pass\n', 'b.txt': 'lonely\n'.repeat(100) }, 'a.py#lonely')
    expect([users.search!.places.length, users.search!.total, users.search!.inFiles]).toEqual([20, 100, 1])
  })

  it('and only then it is said that no use was found, with what was looked through', async () => {
    const users = await usersIn({ 'a.py': 'def lonely(): pass\n', 'b.py': 'import a\n', 'c.txt': 'alonely lonely2 _lonely\n' }, 'a.py#lonely')
    expect(isNoUseFound(users)).toBe(true)
    expect(noUseWords(users)).toBe('No use found. The word "lonely" was looked for in 3 files.')
    // Nobody looked: nothing is said.
    expect(isNoUseFound({ ...users, search: undefined })).toBe(false)
    const partly: Users = { ...users, search: { ...users.search!, unread: [{ file: 'x/', why: 'submodule' }, { file: 'y.py', why: 'unreadable' }] } }
    expect(isNoUseFound(partly)).toBe(false)
    expect(noUseWords(partly)).toBe('No use found. The word "lonely" was looked for in 3 files. 2 could not be read: x/, y.py.')
  })

  it('nothing is said of no use when a link leads to it', async () => {
    const users = await usersIn({ 'a.py': 'def used(): pass\nused()\n' }, 'a.py#used')
    expect([users.search?.total, noUseWords(users), isNoUseFound(users)]).toEqual([0, undefined, false])
  })
})

describe('a name that stands nowhere as it is can still be there', () => {
  const wordsOf = async (files: Record<string, string>, id: string, others?: Record<string, Uint8Array>): Promise<string> => {
    const users = await usersIn(files, id, others)
    expect(isNoUseFound(users)).toBe(false)
    return noUseWords(users) ?? ''
  }
  const open = 'class C:\n    def on_open(self): ...\n'
  it.each<[string, Record<string, string>, string, string]>([
    ["getattr(self, 'on_' + what)", { 'a.py': `${open}    def handle(self, what):\n        getattr(self, 'on_' + what)()\n` }, 'a.py#C.on_open', 'a.py:4'],
    ['an f-string', { 'a.py': `${open}    def handle(self, what):\n        getattr(self, f"on_{what}")()\n` }, 'a.py#C.on_open', 'a.py:4'],
    ['a format', { 'a.go': 'package a\nimport "fmt"\nfunc on_open() {}\nfunc name(s string) string { return fmt.Sprintf("on_%s", s) }\n' }, 'a.go#on_open', 'a.go:4'],
    ['a template', { 'a.ts': 'export class C { onOpen(): void {} }\nexport const name = (what: string): string => `on${what}`\n' }, 'a.ts#C.onOpen', 'a.ts:2'],
    ["'on' + what", { 'a.ts': "export class C { onOpen(): void {} }\nexport const name = (what: string): string => 'on' + what\n" }, 'a.ts#C.onOpen', 'a.ts:2'],
    ['the first two parts of three', { 'a.py': 'def on_user_open(): ...\n', 'b.py': 'go("on_user_%s" % 1)\n' }, 'a.py#on_user_open', 'b.py:1']
  ])('built from parts: %s', async (_, files, id, place) => {
    expect(await wordsOf(files, id)).toMatch(new RegExp(`^No link leads to it, and the word "\\w+" stands nowhere else in \\d files?\\. It is perhaps built from parts at ${place}\\.$`))
  })
  it.each<[string, Record<string, string>, string, string]>([
    ['<my-button>', { 'src/MyButton.ts': 'export class MyButton {}\n', 'src/App.vue': '<template><my-button /></template>\n' }, 'src/MyButton.ts#MyButton', 'src/App.vue:1'],
    ['PHP, where capitals do not count', { 'a.php': '<?php\nfunction lonelyOne() {}\n', 'b.php': '<?php\nLONELYONE();\n' }, 'a.php#lonelyOne', 'b.php:2'],
    ['a variable of the environment for a field', { 'a.py': 'class Settings:\n    api_key = 1\n', 'x.env': 'API_KEY=1\n' }, 'a.py#Settings.api_key', 'x.env:1']
  ])('written in another way: %s', async (_, files, id, place) => {
    expect(await wordsOf(files, id)).toMatch(new RegExp(`It is perhaps written in another way at ${place}\\.$`))
  })
  it('but not where only a part of it stands, or another word before a bracket', async () => {
    const users = await usersIn({ 'a.ts': "export class C { onOpen(): void {} }\nexport const on = 'on', close = { on }\nif (on) {}\nexport const more = ['on', 'only' + on, 'person' + on]\n" }, 'a.ts#C.onOpen')
    expect(noUseWords(users)).toBe('No use found. The word "onOpen" was looked for in 1 file.')
  })

  it.each<[string, BufferEncoding, boolean]>([['little', 'utf16le', false], ['big', 'utf16le', true]])('in UTF-16, %s end first', async (_, encoding, isSwapped) => {
    const bytes = Buffer.from("\ufefflonely()\n", encoding)
    if (isSwapped) bytes.swap16()
    const users = await usersIn({ 'lib.ts': 'export function lonely(): void {}\n' }, 'lib.ts#lonely', { 'x.txt': bytes })
    expect(placesOf(users)).toEqual(['x.txt:1'])
  })
  it('after a sign that a text writes with a letter', async () => {
    const files = { 'a.py': 'def lonely(): ...\n', 'n.ipynb': JSON.stringify({ cells: [{ source: 'from a import *\nlonely()' }] }), 'other.txt': 'unlonely \\slonely\n' }
    expect(placesOf(await usersIn(files, 'a.py#lonely'))).toEqual(['n.ipynb:1'])
  })
  it('a target of go-fuzz has its own form, and is called by it', async () => {
    const files = { ...GO, 'a_fuzz.go': '//go:build gofuzz\n\npackage a\n\nfunc FuzzParse(data []byte) int { return 0 }\nfunc FuzzNot(data string) int { return 0 }\n' }
    expect([(await usersIn(files, 'a_fuzz.go#FuzzParse')).calledBy, (await usersIn(files, 'a_fuzz.go#FuzzNot')).calledBy]).toEqual(['library', undefined])
  })
  it('what was not looked at is said with it', async () => {
    const users = await usersIn({ 'a.py': 'def lonely(): pass\n' }, 'a.py#lonely')
    const search = { ...users.search!, unread: [{ file: 'local.py', why: 'ignored' as const }, { file: 'x.py', why: 'unreadable' as const }, { file: 'node_modules/', why: 'ignored' as const }] }
    expect(noUseWords({ ...users, search })).toBe('No use found. The word "lonely" was looked for in 1 file. 1 could not be read: x.py. Not looked at, as git ignores them: local.py, node_modules/.')
    expect(noUseWords({ ...users, search: { ...search, unread: [{ file: '.github/', why: 'left' }] } })).toBe('No use found. The word "lonely" was looked for in 1 file. Not looked at: .github/.')
  })
})

describe('what the language or a library calls by contract is said to be so', () => {
  const PY = {
    'a.py': `import http.server
import threading
import framework
from framework import hook
from contextlib import contextmanager
class Own:
    def __getitem__(self, key): pass
    def plain(self): pass
class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self): pass
class Deep(Handler):
    def do_PUT(self): pass
class View(framework.View):
    def shown(self): pass
class Late(gone.View):
    def late(self): pass
@hook
def hooked(): pass
app = framework.App()
@app.route("/")
def routed(): pass
@contextmanager
def opened(): yield 1
@framework.retry(3)
def dead(): pass
class Worker(threading.Thread):
    def run(self): pass
    def _never(self): pass
`,
    'test_a.py': 'import framework\n@framework.fixture\ndef made(): pass\ndef test_it(): pass\nclass TestAll:\n    def test_one(self): pass\ndef help_out(): pass\n',
    'tests/lines/__init__.py': 'class TestLines:\n    def test_two(self): pass\n'
  }
  it.each([
    ['a.py#Own.__getitem__', 'language'], ['a.py#Own.plain', 'perhaps'], ['a.py#Handler.do_GET', 'library'], ['a.py#Deep.do_PUT', 'library'], ['a.py#View.shown', 'perhaps'], ['a.py#Late.late', 'perhaps'],
    ['a.py#hooked', 'library'], ['a.py#routed', 'library'], ['a.py#opened', undefined], ['a.py#dead', 'perhaps'], ['a.py#Worker.run', 'library'], ['a.py#Worker._never', 'perhaps'], ['test_a.py#made', 'library'], ['test_a.py#test_it', 'library'], ['test_a.py#TestAll', 'library'], ['test_a.py#TestAll.test_one', 'library'], ['test_a.py#help_out', undefined], ['tests/lines/__init__.py#TestLines.test_two', 'library']
  ])('Python: %s by the %s', async (id, by) => {
    const users = await usersIn(PY, id)
    expect(users.calledBy).toBe(by)
    expect(isNoUseFound(users)).toBe(by === undefined)
  })

  it.each([
    ['UnmarshalJSON', 'func (r *R) UnmarshalJSON(b []byte) error { return nil }', 'language'],
    ['RoundTrip', 'func (r *R) RoundTrip(q *http.Request) (*http.Response, error) { return nil, nil }', 'language'],
    ['String', 'func (r R) String() string { return "" }', 'language'],
    ['Less', 'func (r R) Len() int { return 0 }\nfunc (r R) Swap(i, j int) {}\nfunc (r R) Less(i, j int) bool { return true }', 'language'],
    // Alone it is no `sort.Interface`, and with other types no Stringer.
    ['Len', 'func (r R) Len(x string) {}', undefined],
    ['Swap', 'func (r R) Swap(i, j int) {}', undefined],
    ['String', 'func (r R) String(a int) string { return "" }', undefined]
  ])('Go: %s of %s', async (name, code, by) => {
    expect((await usersIn({ ...GO, 'a.go': `package a\nimport "net/http"\ntype R struct{}\n${code}\n` }, `a.go#R.${name}`)).calledBy).toBe(by)
  })

  it('Go: main, init, and the tests', async () => {
    const files = { ...GO, 'main.go': 'package main\nfunc main() {}\nfunc init() {}\nfunc TestNot() {}\n', 'a_test.go': 'package main\nfunc TestIt(t *testing.T) {}\nfunc BenchmarkIt(b *testing.B) {}\n', 'lib/l.go': 'package lib\nfunc main() {}\n' }
    const by = async (id: string): Promise<string | undefined> => (await usersIn(files, id)).calledBy
    expect(await Promise.all(['main.go#main', 'main.go#init', 'main.go#TestNot', 'a_test.go#TestIt', 'a_test.go#BenchmarkIt', 'lib/l.go#main'].map(by))).toEqual(['language', 'language', undefined, 'language', 'language', undefined])
  })

  it('TypeScript: a class over one from outside, an object that is given to a library, and what each object has', async () => {
    const files = {
      'a.ts': "import { Base, defineConfig, type Hooks, mark } from 'some-package'\nexport class Own extends Base { render() {} }\nexport class Low extends Own { lower() {} }\nexport class Filled implements Hooks { filled() {} }\nexport default defineConfig({ plugins: [{ bundle() {} }] })\nexport const hooks: Hooks = { onEnd() {} }\nexport class Alone { toString() { return '' } alone() {} @mark() marked() {} }\n"
    }
    const by = async (id: string): Promise<string | undefined> => (await usersIn(files, id)).calledBy
    expect(await Promise.all(['a.ts#Own.render', 'a.ts#Low.lower', 'a.ts#Filled.filled', 'a.ts#bundle', 'a.ts#hooks.onEnd', 'a.ts#Alone.toString', 'a.ts#Alone.alone', 'a.ts#Alone.marked'].map(by))).toEqual(['perhaps', 'perhaps', 'perhaps', 'library', 'library', 'language', 'perhaps', 'perhaps'])
  })

  it('the further languages: main, a trait from outside, an annotation, and a class over one from outside', async () => {
    const files = {
      'a.rs': 'struct A;\nimpl std::fmt::Display for A { fn fmt(&self) {} }\nimpl A { fn own(&self) {} }\n#[test]\nfn checks() {}\nfn main() {}\n#[tracing::instrument]\nfn traced() {}\n',
      'A.java': 'class A extends Far {\n  void deep() {}\n  public void run() {}\n}\nclass B {\n  @Bean void bean() {}\n  @Override void over() {}\n  void alone() {}\n  @Transactional void moved() {}\n  @org.junit.Test(timeout = 1) void checked() {}\n}\n'
    }
    const by = async (id: string): Promise<string | undefined> => (await usersIn(files, id)).calledBy
    expect(await Promise.all(['a.rs#A.fmt', 'a.rs#A.own', 'a.rs#checks', 'a.rs#main', 'a.rs#traced', 'A.java#A.deep', 'A.java#A.run', 'A.java#B.bean', 'A.java#B.alone', 'A.java#B.moved', 'A.java#B.checked'].map(by))).toEqual(['library', undefined, 'library', 'language', 'perhaps', 'perhaps', 'library', 'library', undefined, 'perhaps', 'library'])
  })

  it('what works by being there: an output, a resource, an object, a job', async () => {
    const files = { 'main.tf': 'output "far" { value = 1 }\nresource "x" "alone" {}\nvariable "unused" {}\n', '.github/workflows/ci.yml': 'jobs:\n  nightly: {runs-on: x}\n' }
    const by = async (id: string): Promise<string | undefined> => (await usersIn(files, id)).calledBy
    expect(await Promise.all(['main.tf#output.far', 'main.tf#x.alone', 'main.tf#var.unused', '.github/workflows/ci.yml#nightly'].map(by))).toEqual(['language', 'language', undefined, 'language'])
  })

  it('a method that others can call, beside a library that could get hold of it: nobody can say, and that is said', async () => {
    const files = {
      ...GO,
      'a.go': 'package a\nimport "github.com/far/list"\ntype R struct{}\nfunc (R) Invalidates(o list.Item) bool { return false }\nfunc (R) hidden() {}\nfunc Alone() {}\n',
      'b.go': 'package a\nimport "strings"\ntype S struct{}\nfunc (S) Shout() {}\n',
      'lock.py': 'import cookies\nclass Lock:\n    def acquire(self): pass\n    def _own(self): pass\nclass Row(cookies.Jar): pass\n',
      'plain.py': 'class Lock:\n    def release(self): pass\n',
      'c.ts': "import { use } from 'far'\nexport class C { taken() {} #kept() {} }\nuse(new C())\n"
    }
    const by = async (id: string): Promise<string | undefined> => (await usersIn(files, id)).calledBy
    expect(await Promise.all(['a.go#R.Invalidates', 'a.go#R.hidden', 'a.go#Alone', 'b.go#S.Shout', 'lock.py#Lock.acquire', 'lock.py#Lock._own', 'lock.py#Row', 'plain.py#Lock.release', 'c.ts#C.taken', 'c.ts#C.#kept'].map(by))).toEqual(['perhaps', undefined, undefined, undefined, 'perhaps', undefined, 'perhaps', undefined, 'perhaps', undefined])
    // With a use of it that is beside the point.
    expect((await usersIn({ ...files, 'use.py': 'from lock import Lock\nLock().acquire()\n' }, 'lock.py#Lock.acquire')).calledBy).toBeUndefined()
    const users = await usersIn(files, 'a.go#R.Invalidates')
    expect(isNoUseFound(users)).toBe(false)
    expect(noUseWords(users)).toBe('A library could call it. No other use found. The word "Invalidates" was looked for in 6 files.')
  })

  it('has its own words', async () => {
    expect(noUseWords(await usersIn(PY, 'a.py#Own.__getitem__'))).toBe('Called by the language or a library. No other use found. The word "__getitem__" was looked for in 3 files.')
    // Where the word stands is said all the same.
    expect(noUseWords(await usersIn({ ...PY, 'c.txt': 'shown\n' }, 'a.py#View.shown'))).toBe('A library could call it. No link leads to it. The word "shown" stands in 1 more place in 1 file, and 1 of them could be a use of it.')
  })
})

it('a syntax error that the grammar fills in is said too, keeps its words, and takes nothing along that stands below', async () => {
  const index = await indexOf({ 'main.tf': 'output "a" {\n  value = = var.region\n}\noutput "b" { value = 1 }\n', 'v.tf': 'variable "region" {}\n', 'a.ts': 'export function a() {\n  return [1, 2\n}\nexport function b() {}\n' })
  expect(index.unread).toMatchObject([{ file: 'main.tf', why: 'syntax', lines: [[1, 3]] }, { file: 'a.ts', why: 'syntax' }])
  expect(index.definitions.map((d) => d.id)).toEqual(['main.tf#output.b', 'v.tf#var.region', 'a.ts#a', 'a.ts#b'])
  expect(index.words['region']).toEqual(['main.tf'])
})

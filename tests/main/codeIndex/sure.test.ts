// What is called sure is right. Each case was sure once, and led to the wrong place: now it is right, or unsure with the right one among the candidates.
import { describe, expect, it } from 'vitest'
import { indexOf } from './world'

const GO = { 'go.mod': 'module x.com/y\n' }
/** The calls of one line: `a.ts#f`, or with `?` all that it could be. */
const callsAt = async (files: Record<string, string>, file: string, line: number): Promise<string[]> =>
  (await indexOf(files)).links.filter((l) => l.file === file && l.line === line && l.kind === 'calls').map((l) => `${l.isSure ? '' : '? '}${l.to.join(' | ')}`)

type Case = [what: string, files: Record<string, string>, file: string, line: number, calls: string[]]

describe('Go', () => {
  it.each<Case>([
    ['of embedded types the shallower one has the method', { ...GO, 'a.go': 'package a\ntype Base struct{}\nfunc (Base) Close() {}\ntype Conn struct{ Base }\ntype Log struct{}\nfunc (Log) Close() {}\ntype S struct {\n\tConn\n\tLog\n}\nfunc Go(s *S) { s.Close() }\n' }, 'a.go', 11, ['a.go#Log.Close']],
    ['two embedded types that have it equally deep: nobody can say', { ...GO, 'a.go': 'package a\ntype A struct{}\nfunc (A) Close() {}\ntype B struct{}\nfunc (B) Close() {}\ntype S struct {\n\tA\n\tB\n}\nfunc Go(s *S) { s.Close() }\n' }, 'a.go', 10, ['? a.go#A.Close | a.go#B.Close']],
    ['an embedded type from outside that is less deep can have it', { ...GO, 'a.go': 'package a\nimport "x.org/far"\ntype Base struct{}\nfunc (Base) Close() {}\ntype Conn struct{ Base }\ntype S struct {\n\tConn\n\tfar.Thing\n}\nfunc Go(s *S) { s.Close() }\n' }, 'a.go', 10, ['? a.go#Base.Close']],
    ['two modules of one name: that of the file itself', Object.fromEntries(['ex1', 'ex2'].flatMap((d) => [[`${d}/go.mod`, 'module example.com/m\n'], [`${d}/util/u.go`, 'package util\nfunc F() {}\n'], [`${d}/main.go`, 'package main\nimport "example.com/m/util"\nfunc main() { util.F() }\n']])), 'ex2/main.go', 3, ['ex2/util/u.go#F']],
    ['two modules of one name, asked from a third: nobody can say', { ...Object.fromEntries(['ex1', 'ex2'].flatMap((d) => [[`${d}/go.mod`, 'module example.com/m\n'], [`${d}/util/u.go`, 'package util\nfunc F() {}\n']])), 'go.mod': 'module x.com/y\n', 'main.go': 'package main\nimport "example.com/m/util"\nfunc main() { util.F() }\n' }, 'main.go', 3, ['? ex1/util/u.go#F | ex2/util/u.go#F']],
    ['a variable that gets another function', { ...GO, 'a.go': 'package a\nfunc real() {}\nfunc fake() {}\nfunc Go(x bool) {\n\tf := real\n\tif x { f = fake }\n\tf()\n}\n' }, 'a.go', 7, ['? a.go#real | a.go#fake']],
    ['a variable that gets its function later', { ...GO, 'a.go': 'package a\nfunc real() {}\nfunc fake() {}\nfunc Go(x bool) {\n\tvar f func()\n\tif x { f = fake } else { f = real }\n\tf()\n}\n' }, 'a.go', 7, ['? a.go#fake | a.go#real']],
    ['one that is never set again is that function', { ...GO, 'a.go': 'package a\nfunc real() {}\nfunc Go() {\n\tf := real\n\tf()\n}\n' }, 'a.go', 5, ['a.go#real']]
  ])('%s', async (_, files, file, line, calls) => expect(await callsAt(files, file, line)).toEqual(calls))
})

describe('TypeScript', () => {
  it.each<Case>([
    ['a variable that gets another function', { 'a.ts': 'function a() {}\nfunction b() {}\nexport function go(x: boolean) {\n  let f = a\n  if (x) f = b\n  f()\n}\n' }, 'a.ts', 6, ['? a.ts#a | a.ts#b']],
    ['a `let` that is never set again, and one that gets its only value later', { 'a.ts': 'class A { x() {} }\nfunction a() {}\nexport function go() {\n  let f = a\n  let one\n  one = new A()\n  f(); one.x()\n}\n' }, 'a.ts', 7, ['a.ts#a', 'a.ts#A.x']],
    ['a variable that gets one of another class', { 'a.ts': 'class A { x() {} }\nclass B { x() {} }\nexport function go() {\n  let one = new A()\n  one = new B()\n  one.x()\n}\nlet two = new A()\ntwo = new B()\ntwo.x()\n' }, 'a.ts', 6, ['? a.ts#A.x | a.ts#B.x']],
    ['the same at the top of a file', { 'a.ts': 'class A { x() {} }\nclass B { x() {} }\nlet two = new A()\ntwo = new B()\ntwo.x()\n' }, 'a.ts', 5, ['? a.ts#A.x | a.ts#B.x']],
    ['one of two by a condition', { 'a.ts': 'function a() {}\nfunction b() {}\nexport function go(x: boolean) {\n  const f = x ? a : b\n  f()\n}\n' }, 'a.ts', 5, ['? a.ts#a | a.ts#b']],
    ['a parameter with a default can be another', { 'a.ts': 'function real() {}\nexport function go(cb = real) {\n  cb()\n}\n' }, 'a.ts', 3, ['? a.ts#real']],
    ['and so can one with a type, or in the middle of an object', { 'a.ts': 'function real() {}\nexport function go(cb: () => void = real, { b = real } = {}) {\n  cb(); b()\n}\n' }, 'a.ts', 3, ['? a.ts#real', '? a.ts#real']],
    ['a parameter without one is no function of its name', { 'a.ts': 'export function cb() {}\nexport function go(cb: () => void) {\n  cb()\n}\n' }, 'a.ts', 3, []],
    ['what is spread after a member takes its place', { 'a.ts': 'function a() {}\nfunction b() {}\nconst other = { send: b }\nconst o = { send: a, ...other }\no.send()\n' }, 'a.ts', 5, ['a.ts#b']],
    ['what is spread before it does not', { 'a.ts': 'function a() {}\nfunction b() {}\nconst other = { send: b }\nconst o = { ...other, send: a }\no.send()\n' }, 'a.ts', 5, ['a.ts#a']],
    ['something unknown that is spread after it could', { 'a.ts': 'function a() {}\nexport function go(other: any) {\n  const o = { send: a, ...other }\n  o.send()\n}\n' }, 'a.ts', 4, ['? a.ts#a']],
    ['an object that is spread into itself again', { 'a.ts': 'function a() {}\nexport function go() {\n  let o = { a, b: 1 }\n  o = { ...o, b: 2 }\n  o.a()\n}\n' }, 'a.ts', 5, ['a.ts#a']],
    ['a member that two joined types have is of both, and one that one of them has is of that', { 'a.ts': 'interface A { way(): void; one(): void }\ninterface B { way(): void }\nexport function go(x: A & B) {\n  x.way(); x.one()\n}\n' }, 'a.ts', 4, ['? a.ts#A.way | a.ts#B.way', 'a.ts#A.one']],
    ['a method that is replaced from outside', { 'a.ts': 'class C { send() {} }\nfunction fake() {}\nC.prototype.send = fake\nnew C().send()\n' }, 'a.ts', 4, ['a.ts#C', '? a.ts#C.send | a.ts#fake']],
    ['a method that one object gets anew', { 'a.ts': 'class C { send() {} }\nfunction fake() {}\nexport function go() {\n  const c = new C()\n  c.send = fake\n  c.send()\n}\n' }, 'a.ts', 6, ['? a.ts#C.send | a.ts#fake']],
    ['a method that is only bound to its object stays what it is', { 'a.ts': 'class C {\n  constructor() { this.send = this.send.bind(this) }\n  send() {}\n  go() { this.send() }\n}\n' }, 'a.ts', 4, ['a.ts#C.send']],
    ['a member of an object that is set again', { 'a.ts': 'function a() {}\nfunction b() {}\nexport function go() {\n  const o = { send: a }\n  o.send = b\n  o.send()\n}\n' }, 'a.ts', 6, ['? a.ts#a | a.ts#b']],
    ['a class with a namespace of its name is the class, and has the names of both', { 'a.ts': 'export class T { x() {} }\nexport namespace T { export function z() {} }\nnew T().x(); T.z()\n' }, 'a.ts', 3, ['a.ts#T', 'a.ts#T.x', 'a.ts#T.z']],
    ['a package of a test folder with the name of a library is not the library', { 'test/fixtures/x/package.json': '{"name":"express","main":"index.js"}', 'test/fixtures/x/index.js': 'export function Router() {}\n', 'src/app.ts': "import { Router } from 'express'\nRouter()\n", 'package.json': '{"name":"app","dependencies":{"express":"5"}}' }, 'src/app.ts', 2, []],
    ['a package that is only named alike: nobody can say', { 'test/fixtures/x/package.json': '{"name":"express","main":"index.js"}', 'test/fixtures/x/index.js': 'export function Router() {}\n', 'src/app.ts': "import { Router } from 'express'\nRouter()\n", 'package.json': '{"name":"app"}' }, 'src/app.ts', 2, ['? test/fixtures/x/index.js#Router']],
    ['a package of the workspace is meant by its name', { 'package.json': '{"name":"app","workspaces":["packages/*"]}', 'packages/lib/package.json': '{"name":"lib","main":"index.js"}', 'packages/lib/index.js': 'export function run() {}\n', 'packages/use/a.ts': "import { run } from 'lib'\nrun()\n", 'packages/use/package.json': '{"name":"use","dependencies":{"lib":"^1.0.0"}}' }, 'packages/use/a.ts', 2, ['packages/lib/index.js#run']],
    ['and so is one of a pnpm workspace, one that is linked, and the package itself', { 'pnpm-workspace.yaml': "packages:\n  - 'libs/**'\n  - \"!libs/old\"\n", 'libs/a/lib/package.json': '{"name":"lib","main":"index.js"}', 'libs/a/lib/index.js': "import { run as me } from 'lib'\nexport function run() { me() }\n", 'near/package.json': '{"name":"near","main":"n.js"}', 'near/n.js': 'export function n() {}\n', 'use/a.ts': "import { run } from 'lib'\nimport { n } from 'near'\nrun(); n()\n", 'use/package.json': '{"name":"use","dependencies":{"lib":"1","near":"file:../near"}}' }, 'use/a.ts', 3, ['libs/a/lib/index.js#run', 'near/n.js#n']]
  ])('%s', async (_, files, file, line, calls) => expect(await callsAt(files, file, line)).toEqual(calls))
})

const PY_BASE = 'class R: pass\nclass J(R): pass\nclass Base:\n    @property\n    def kind(self) -> type[R]: ...\n    @classmethod\n    def make(cls): return cls()\n    def send(self): pass\n    def me(self): return self\nclass Own(Base):\n    kind = J\n    def go(self):\n        self.kind()\n    def send(self): pass\nOwn.make().send()\nOwn().me().send()\nBase.make().send()\n'
describe('Python', () => {
  it.each<Case>([
    ['a parameter with a default can be another', { 'a.py': 'def real(): pass\ndef go(cb=real):\n    cb()\n' }, 'a.py', 3, ['? a.py#real']],
    ['a variable that another function sets, with nonlocal', { 'a.py': 'def real(): pass\ndef fake(): pass\ndef go():\n    f = real\n    def change():\n        nonlocal f\n        f = fake\n    change()\n    f()\n' }, 'a.py', 9, ['? a.py#real | a.py#fake']],
    ['a function that is set anew with global', { 'a.py': 'def real(): pass\ndef fake(): pass\ndef change():\n    global real\n    real = fake\nreal()\n' }, 'a.py', 6, ['? a.py#real | a.py#fake']],
    ['the last of two star imports wins', { 'm1.py': 'def f(): pass\n', 'm2.py': 'def f(): pass\n', 'a.py': 'from m1 import *\nfrom m2 import *\nf()\n' }, 'a.py', 3, ['m2.py#f']],
    ['__all__ leaves it out', { 'm1.py': 'def f(): pass\n', 'm3.py': "__all__ = ['g']\ndef f(): pass\ndef g(): pass\n", 'a.py': 'from m1 import *\nfrom m3 import *\nf()\n' }, 'a.py', 3, ['m1.py#f']],
    ['an __all__ that nobody can read could have it', { 'm1.py': 'def f(): pass\n', 'm3.py': '__all__ = names()\ndef f(): pass\n', 'a.py': 'from m3 import *\nf()\n' }, 'a.py', 2, ['? m3.py#f']],
    ['the name of a function is bound again', { 'a.py': 'def fast(): pass\ndef send(): pass\nsend()\nsend = fast\nsend()\n' }, 'a.py', 5, ['a.py#fast']],
    ['above that line it is still the function', { 'a.py': 'def fast(): pass\ndef send(): pass\nsend()\nsend = fast\nsend()\n' }, 'a.py', 3, ['a.py#send']],
    ['and so is what is made of it', { 'a.py': 'import functools\ndef send(): pass\nsend = functools.cache(send)\nsend()\n' }, 'a.py', 4, ['a.py#send']],
    ['a method that is set anew in its class', { 'a.py': 'def fast(self): pass\nclass C:\n    def send(self): pass\n    send = fast\nC().send()\n' }, 'a.py', 5, ['a.py#C', '? a.py#C.send | a.py#C.send~2']],
    ['defined in two branches', { 'a.py': 'import sys\nif sys.platform == "win32":\n    def send(): pass\nelse:\n    def send(): pass\nsend()\n' }, 'a.py', 6, ['? a.py#send | a.py#send~2']],
    ['imported in two branches', { 'a.py': 'def f(): pass\n', 'b.py': 'def f(): pass\n', 'c.py': 'import sys\nif sys.argv:\n    from a import f\nelse:\n    from b import f\nf()\n' }, 'c.py', 6, ['? a.py#f | b.py#f']],
    ['imported, or defined when that fails: also from another file', { 'pkg/__init__.py': 'try:\n    from .a import main\nexcept ImportError:\n    def main(): pass\n', 'pkg/a.py': 'def main(): pass\n', 'use.py': 'import pkg\npkg.main()\n' }, 'use.py', 2, ['? pkg/a.py#main | pkg/__init__.py#main']],
    ['imported, or None when that fails, is the function', { 'a.py': 'def f(): pass\n', 'c.py': 'try:\n    from a import f\nexcept ImportError:\n    f = None\nf()\n' }, 'c.py', 5, ['a.py#f']],
    ['`import redis` in a package is not pkg/redis.py', { 'pkg/__init__.py': '', 'pkg/redis.py': 'def connect(): pass\n', 'pkg/app.py': 'import redis\nredis.connect()\n' }, 'pkg/app.py', 2, ['? pkg/redis.py#connect']],
    ['beside a script it is', { 'jobs/redis.py': 'def connect(): pass\n', 'jobs/app.py': 'import redis\nredis.connect()\n' }, 'jobs/app.py', 2, ['jobs/redis.py#connect']],
    ['the class sets it itself, and one above only says its type', { 'a.py': PY_BASE }, 'a.py', 13, ['? a.py#Own.kind | a.py#Base.kind']],
    ['cls() of a class below is one of that', { 'a.py': PY_BASE }, 'a.py', 15, ['a.py#Base.make', 'a.py#Own.send']],
    ['and self is too', { 'a.py': PY_BASE }, 'a.py', 16, ['a.py#Own', 'a.py#Base.me', 'a.py#Own.send']],
    ['of the class itself it is that', { 'a.py': PY_BASE }, 'a.py', 17, ['a.py#Base.make', 'a.py#Base.send']],
    ['a method that is replaced from outside', { 'a.py': 'class C:\n    def send(self): pass\ndef fake(self): pass\nC.send = fake\nC().send()\n' }, 'a.py', 5, ['a.py#C', '? a.py#C.send | a.py#fake']],
    ['a decorator that gives back another function', { 'a.py': 'def real(): pass\ndef swap(f):\n    return real\n@swap\ndef send(): pass\nsend()\n' }, 'a.py', 6, ['? a.py#send | a.py#real']],
    ['a decorator that puts something around it leaves it what it is', { 'a.py': 'def log(f):\n    def inner(): f()\n    return inner\ndef same(f): return f\n@log\n@same\ndef send(): pass\nsend()\n' }, 'a.py', 8, ['a.py#send']]
  ])('%s', async (_, files, file, line, calls) => expect(await callsAt(files, file, line)).toEqual(calls))

  it('what one object gets anew counts in that file, and for nobody else', async () => {
    const files = { 'a.py': 'class C:\n    def send(self): pass\n', 'use.py': 'from a import C\nC().send()\n', 'b.py': 'from a import C\ndef fake(): pass\nclass Box:\n    def __init__(self):\n        self.c = C()\n        self.c.send = fake\n    def go(self):\n        self.c.send()\n', 'c.ts': 'export class D { send() {} }\nexport const d = new D()\n', 'd.ts': "import { d } from './c'\nfunction fake() {}\nd.send = fake\nd.send()\n", 'e.ts': "import { d } from './c'\nd.send()\n" }
    expect(await callsAt(files, 'use.py', 2)).toEqual(['a.py#C', 'a.py#C.send'])
    expect(await callsAt(files, 'b.py', 8)).toEqual(['? a.py#C.send | b.py#fake'])
    expect(await callsAt(files, 'd.ts', 4)).toEqual(['? c.ts#D.send | d.ts#fake'])
    expect(await callsAt(files, 'e.ts', 2)).toEqual(['c.ts#D.send'])
  })

  it('what a test puts in the place of a method counts in that test alone', async () => {
    const files = { 'a.py': 'class C:\n    def send(self): pass\n', 'use.py': 'from a import C\nC().send()\n', 'tests/test_a.py': 'from a import C\ndef fake(self): pass\nC.send = fake\nC().send()\n' }
    expect(await callsAt(files, 'use.py', 2)).toEqual(['a.py#C', 'a.py#C.send'])
    expect(await callsAt(files, 'tests/test_a.py', 4)).toEqual(['a.py#C', '? a.py#C.send | tests/test_a.py#fake'])
  })
})

describe('another name for what a property gives is none for the property', () => {
  it.each<Case>([
    ['Python: nobody knows what it gives', { 'a.py': 'class C:\n    @property\n    def handler(self): return self.app.find()\n    def go(self):\n        run = self.handler\n        run()\n' }, 'a.py', 6, []],
    ['Python: a function of the repo', { 'a.py': 'def work(): ...\nclass C:\n    @property\n    def handler(self): return work\n    def go(self):\n        run = self.handler\n        run()\n' }, 'a.py', 7, ['a.py#work']],
    ['TypeScript', { 'a.ts': 'const work = (): void => {}\nexport class C {\n  get handler() { return work }\n  go(): void {\n    const run = this.handler\n    run()\n  }\n}\n' }, 'a.ts', 6, ['a.ts#work']],
    ['a method is still one', { 'a.py': 'class C:\n    def handler(self): ...\n    def go(self):\n        run = self.handler\n        run()\n' }, 'a.py', 5, ['a.py#C.handler']]
  ])('%s', async (_, files, file, line, calls) => expect(await callsAt(files, file, line)).toEqual(calls))
})

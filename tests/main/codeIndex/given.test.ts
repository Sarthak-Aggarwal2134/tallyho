// Whatever can give a name another value makes it unsure. Each case has a line with <<, and what it can mean when it runs: with several of them
// nothing on that line may be called sure, and with one only that. The cases are the second reviewer's (28 December 2026), but for the last ones.
import { describe, expect, it } from 'vitest'
import { definitionOf } from '@shared/codeIndex'
import { indexOf } from './world'

const marked = (files: Record<string, string>): string => Object.entries(files).flatMap(([p, t]) => t.split('\n').flatMap((l, n) => (l.includes('<<') ? [`${p}:${n + 1}`] : [])))[0]!
/** The methods and functions that are called on the marked line: sure ones, and with `?` those that could be meant. */
async function calledIn(files: Record<string, string>): Promise<string[]> {
  const index = await indexOf(files)
  return index.links
    .filter((l) => l.kind === 'calls' && `${l.file}:${l.line}` === marked(files) && l.to.some((id) => ['method', 'function'].includes(definitionOf(index, id)?.kind ?? '')))
    .flatMap((l) => l.to.map((id) => `${l.isSure ? '' : '?'}${id}`))
}

describe('a name that can hold something else is not sure', () => {
  it.each<[what: string, truth: string[], files: Record<string, string>]>([
    ["py loop: set, then break", ["a.py#A.send", "a.py#B.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\ndef go(xs):\n    c = A()\n    for x in xs:\n        if x:\n            c = B()\n            break\n    c.send()  # <<\n"}],
    ["py loop: set, then continue", ["a.py#A.send", "a.py#B.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\ndef go(xs):\n    c = A()\n    for x in xs:\n        c.send()  # <<\n        if x:\n            c = B()\n            continue\n        print(x)\n"}],
    ["py loop: function, set then break", ["a.py#one", "a.py#two"], {"a.py": "def one(): ...\ndef two(): ...\n\ndef go(xs):\n    f = one\n    for x in xs:\n        if x:\n            f = two\n            break\n    f()  # <<\n"}],
    ["py try/finally", ["a.py#A.send", "a.py#B.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\ndef go(risky):\n    c = A()\n    try:\n        risky()\n        c = B()\n    finally:\n        c.send()  # <<\n"}],
    ["py raise in a branch of try", ["a.py#B.send", "a.py#A.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\ndef go(bad):\n    c = A()\n    try:\n        if bad:\n            c = B()\n            raise ValueError\n    except ValueError:\n        c.send()  # <<\n"}],
    ["py with suppress", ["a.py#A.send", "a.py#B.send"], {"a.py": "from contextlib import suppress\nclass A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\ndef go(risky):\n    c = A()\n    with suppress(OSError):\n        risky()\n        c = B()\n    c.send()  # <<\n"}],
    ["py closure runs before it is set again", ["a.py#A.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\ndef go():\n    c = A()\n    def inner():\n        c.send()  # <<\n    inner()\n    c = B()\n    return c\n"}],
    ["py closure, function set again", ["a.py#one", "a.py#two"], {"a.py": "def one(): ...\ndef two(): ...\n\ndef go():\n    f = one\n    def inner():\n        f()  # <<\n    inner()\n    f = two\n    inner()\n"}],
    ["py lambda is late", ["a.py#B.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\ndef go():\n    c = A()\n    f = lambda: c.send()  # <<\n    c = B()\n    f()\n"}],
    ["py loop with a walrus", ["a.py#A.send", "a.py#B.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\ndef go(xs):\n    c = A()\n    while xs:\n        c.send()  # <<\n        if (c := B()):\n            xs.pop()\n"}],
    ["py loop with a with", ["a.py#A.send", "a.py#B.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def __enter__(self): return self\n    def __exit__(self, *a): ...\n    def send(self): ...\n\ndef go(xs):\n    c = A()\n    while xs:\n        c.send()  # <<\n        with B() as c:\n            xs.pop()\n"}],
    ["py list of 13, the last is another", ["a.py#A.send", "a.py#B.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\nALL = [\n    A(),\n    A(),\n    A(),\n    A(),\n    A(),\n    A(),\n    A(),\n    A(),\n    A(),\n    A(),\n    A(),\n    A(),\n    B(),\n]\n\ndef go():\n    for c in ALL:\n        c.send()  # <<\n"}],
    ["py dict of 13, the last is another", ["a.py#A.send", "a.py#B.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\nALL = {\n    'k0': A(),\n    'k1': A(),\n    'k2': A(),\n    'k3': A(),\n    'k4': A(),\n    'k5': A(),\n    'k6': A(),\n    'k7': A(),\n    'k8': A(),\n    'k9': A(),\n    'k10': A(),\n    'k11': A(),\n    'z': B(),\n}\n\ndef go(k):\n    ALL[k].send()  # <<\n"}],
    ["py star import below the own def", ["b.py#send"], {"b.py": "def send(): ...\n", "a.py": "def send(): ...\nfrom b import *\n\nsend()  # <<\n"}],
    ["py __new__ gives another", ["a.py#B.send"], {"a.py": "class B:\n    def send(self): ...\n\nclass A:\n    def __new__(cls):\n        return B()\n    def send(self): ...\n\ndef go():\n    A().send()  # <<\n"}],
    ["py decorator of a class that gives another", ["a.py#B.send"], {"a.py": "class B:\n    def send(self): ...\n\ndef swap(cls):\n    return B\n\n@swap\nclass A:\n    def send(self): ...\n\ndef go():\n    A().send()  # <<\n"}],
    ["ts taken apart into it: [f] = [two]", ["a.ts#one", "a.ts#two"], {"a.ts": "export function one(): void {}\nexport function two(): void {}\nexport function go(x: boolean): void {\n  let f = one\n  if (x) [f] = [two]\n  f() // <<\n}\n"}],
    ["ts taken apart into it: ({ f } = api)", ["a.ts#one", "a.ts#two"], {"a.ts": "export function one(): void {}\nexport function two(): void {}\nexport function go(api: { f: () => void }): void {\n  let f = one\n  ;({ f } = api)\n  f() // <<\n}\n"}],
    ["ts for (f of list)", ["a.ts#one", "a.ts#two"], {"a.ts": "export function one(): void {}\nexport function two(): void {}\nexport function go(): void {\n  let f = one\n  for (f of [two, two]) f() // <<\n}\n"}],
    ["ts f &&= two", ["a.ts#one", "a.ts#two"], {"a.ts": "export function one(): void {}\nexport function two(): void {}\nexport function go(x: boolean): void {\n  let f = one\n  if (x) f &&= two\n  f() // <<\n}\n"}],
    ["ts f ??= two", ["a.ts#one", "a.ts#two"], {"a.ts": "export function one(): void {}\nexport function two(): void {}\nexport function go(x: boolean): void {\n  let f = x ? one : undefined\n  f ??= two\n  f() // <<\n}\n"}],
    ["ts list of 7, the last is another", ["a.ts#A.send", "a.ts#B.send"], {"a.ts": "export class A { send(): void {} }\nexport class B { send(): void {} }\nconst ALL = [new A(), new A(), new A(), new A(), new A(), new A(), new B()]\nexport function go(): void {\n  for (const c of ALL) c.send() // <<\n}\n"}],
    ["ts instanceof narrows", ["a.ts#B.send"], {"a.ts": "export class A { send(): void {} }\nexport class B extends A { override send(): void {} }\nexport function go(c: A): void {\n  if (c instanceof B) c.send() // <<\n}\n"}],
    ["ts two tsconfigs, one alias", ["client/api.ts#send"], {"tsconfig.json": "{\"files\":[],\"references\":[{\"path\":\"./tsconfig.node.json\"},{\"path\":\"./tsconfig.web.json\"}]}", "tsconfig.node.json": "{\"compilerOptions\":{\"composite\":true,\"paths\":{\"@/*\":[\"./server/*\"]}},\"include\":[\"server\"]}", "tsconfig.web.json": "{\"compilerOptions\":{\"composite\":true,\"paths\":{\"@/*\":[\"./client/*\"]}},\"include\":[\"client\"]}", "server/api.ts": "export function send(): void {}\n", "client/api.ts": "export function send(): void {}\n", "client/x.ts": "import { send } from '@/api'\nsend() // <<\n"}],
    ["ts ./lib/ is the folder", ["lib/index.ts#send"], {"lib.ts": "export function send(): void {}\n", "lib/index.ts": "export function send(): void {}\n", "x.ts": "import { send } from './lib/'\nsend() // <<\n"}],
    ["js let that gets another class", ["a.js#A.send", "a.js#B.send"], {"a.js": "class A { send() {} }\nclass B { send() {} }\nexport function go(x) {\n  let c = new A()\n  if (x) ({ c } = { c: new B() })\n  c.send() // <<\n}\n"}],
    ["go what open() gives on each system", ["a_linux.go#L.Send", "a_windows.go#W.Send"], {"go.mod": "module example.com/m\n\ngo 1.24\n", "a_linux.go": "package m\n\ntype L struct{}\n\nfunc (L) Send() {}\n\nfunc open() L { return L{} }\n", "a_windows.go": "package m\n\ntype W struct{}\n\nfunc (W) Send() {}\n\nfunc open() W { return W{} }\n", "x.go": "package m\n\nfunc run() {\n\tc := open()\n\tc.Send() // <<\n}\n"}],
    ["go a variable of each system", ["a_linux.go#L.Send", "a_windows.go#W.Send"], {"go.mod": "module example.com/m\n\ngo 1.24\n", "a_linux.go": "package m\n\ntype L struct{}\n\nfunc (L) Send() {}\n\nvar backend = L{}\n", "a_windows.go": "package m\n\ntype W struct{}\n\nfunc (W) Send() {}\n\nvar backend = W{}\n", "x.go": "package m\n\nfunc run() {\n\tbackend.Send() // <<\n}\n"}],
    ["go set through a pointer", ["x.go#one", "x.go#two"], {"go.mod": "module example.com/m\n\ngo 1.24\n", "x.go": "package m\n\nfunc one() {}\nfunc two() {}\n\nfunc run() {\n\tf := one\n\tp := &f\n\t*p = two\n\tf() // <<\n}\n"}],
    ["go set by a function that gets the address", ["x.go#one", "x.go#two"], {"go.mod": "module example.com/m\n\ngo 1.24\n", "x.go": "package m\n\nfunc one() {}\nfunc two() {}\n\nfunc pick(p *func()) { *p = two }\n\nfunc run() {\n\tf := one\n\tpick(&f)\n\tf() // <<\n}\n"}],
    ["go own append", ["x.go#B.Send"], {"go.mod": "module example.com/m\n\ngo 1.24\n", "o.go": "package m\n\nfunc append(a A, b B) B { return b }\n", "x.go": "package m\n\ntype A struct{}\n\nfunc (A) Send() {}\n\ntype B struct{}\n\nfunc (B) Send() {}\n\nfunc run() {\n\tappend(A{}, B{}).Send() // <<\n}\n"}],
    ["py either of two, then a method that gives self", ["a.py#A.send", "a.py#B.send"], {"a.py": "class Base:\n    def me(self): return self\n\nclass A(Base):\n    def send(self): ...\n\nclass B(Base):\n    def send(self): ...\n\ndef go(c: A | B):\n    c.me().send()  # <<\n"}],
    ["ts either of two, then a method that gives this", ["a.ts#A.send", "a.ts#B.send"], {"a.ts": "class Base { me(): this { return this } }\nclass A extends Base { send(): void {} }\nclass B extends Base { send(): void {} }\nexport function go(c: A | B): void { c.me().send() } // <<\n"}],
    ["py dict that is added to", ["a.py#A.send", "a.py#B.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\nALL = {'a': A()}\nALL['b'] = B()\n\ndef go(k):\n    ALL[k].send()  # <<\n"}],
    ["py list that is appended to", ["a.py#A.send", "a.py#B.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\nALL = [A()]\nALL.append(B())\n\ndef go():\n    for c in ALL:\n        c.send()  # <<\n"}],
    ["py self.send set in __init__", ["a.py#C.send", "a.py#C._fast"], {"a.py": "class C:\n    def __init__(self, fast):\n        if fast:\n            self.send = self._fast\n    def send(self): ...\n    def _fast(self): ...\n    def go(self):\n        self.send()  # <<\n"}],
    ["py self.send set in __init__, called elsewhere", ["a.py#C.send", "a.py#C._fast"], {"a.py": "class C:\n    def __init__(self, fast):\n        if fast:\n            self.send = self._fast\n    def send(self): ...\n    def _fast(self): ...\n", "b.py": "from a import C\n\ndef go():\n    C(True).send()  # <<\n"}],
    ["py super() in a mixin", ["a.py#Base.send", "a.py#Other.send"], {"a.py": "class Base:\n    def send(self): ...\n\nclass Mixin(Base):\n    def send(self):\n        super().send()  # <<\n\nclass Other(Base):\n    def send(self): ...\n\nclass Both(Mixin, Other):\n    pass\n\nBoth().send()\n"}],
    ["py field changed by a method in between", ["a.py#B.send"], {"a.py": "class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\nclass S:\n    def swap(self):\n        self.client = B()\n    def go(self):\n        self.client = A()\n        self.swap()\n        self.client.send()  # <<\n"}],
    ["py script beside its own utils", ["scripts/utils.py#send"], {"utils.py": "def send(): ...\n", "scripts/utils.py": "def send(): ...\n", "scripts/run.py": "from utils import send\n\nif __name__ == '__main__':\n    send()  # <<\n"}],
    ["ts own type guard narrows", ["a.ts#B.send"], {"a.ts": "export class A { send(): void {} }\nexport class B extends A { override send(): void {} }\nconst isB = (c: A): c is B => c instanceof B\nexport function go(c: A): void {\n  if (!isB(c)) return\n  c.send() // <<\n}\n"}],
    ["ts constructor puts another in this.send, called elsewhere", ["a.ts#C.send", "a.ts#C.fast"], {"a.ts": "export class C {\n  constructor(x: boolean) {\n    if (x) this.send = this.fast\n  }\n  send(): void {}\n  fast(): void {}\n}\n", "b.ts": "import { C } from './a'\nnew C(true).send() // <<\n"}],
    ["js list that is pushed to", ["a.js#A.send", "a.js#B.send"], {"a.js": "class A { send() {} }\nclass B { send() {} }\nconst all = [new A()]\nall.push(new B())\nfor (const c of all) c.send() // <<\n"}],
    ['py a list of two branches that is appended to', ['a.py#A.send', 'a.py#B.send'], { 'a.py': 'class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\ndef go(x):\n    if x:\n        all = [A()]\n    else:\n        all = [A(), A()]\n    all.append(B())\n    for c in all:\n        c.send()  # <<\n' }],
    ['py a list that is appended to by another name', ['a.py#A.send', 'a.py#B.send'], { 'a.py': 'class A:\n    def send(self): ...\n\nclass B:\n    def send(self): ...\n\ndef go():\n    all = [A()]\n    same = all\n    same.append(B())\n    for c in all:\n        c.send()  # <<\n' }],
    ['ts a list that is asked about, and pushed to', ['a.ts#A.send', 'a.ts#B.send'], { 'a.ts': 'class A { send(): void {} }\nclass B { send(): void {} }\nconst isFull = (x: unknown): boolean => x === 1\nexport function go(): void {\n  const all = [new A()]\n  if (isFull(all)) return\n  all.push(new B())\n  for (const c of all) c.send() // <<\n}\n' }],
    ['ts a list that is pushed to by another name', ['a.ts#A.send', 'a.ts#B.send'], { 'a.ts': 'class A { send(): void {} }\nclass B { send(): void {} }\nexport function go(): void {\n  const all = [new A()]\n  const same = all\n  same.push(new B())\n  for (const c of all) c.send() // <<\n}\n' }],
    ['py a field that gets something unknown in a loop', ['a.py#A.send', 'something'], { 'a.py': 'class A:\n    def send(self): ...\n\nclass S:\n    def go(self, xs, make):\n        self.client = A()\n        for x in xs:\n            self.client = make(x) @ 1\n        self.client.send()  # <<\n' }],
    ['py a field that gets something unknown in a try', ['a.py#A.send', 'something'], { 'a.py': 'class A:\n    def send(self): ...\n\nclass S:\n    def go(self, make):\n        self.client = A()\n        try:\n            self.client = make() @ 1\n            make()\n        except ValueError:\n            self.client.send()  # <<\n' }],
    ['py c |= other', ['a.py#B.send'], { 'a.py': 'class B:\n    def send(self): ...\n\nclass A:\n    def __or__(self, other): return B()\n    def send(self): ...\n\ndef go(x):\n    c = A()\n    c |= x\n    c.send()  # <<\n' }]
  ])('%s', async (_, truth, files) => {
    const sure = (await calledIn(files)).filter((to) => !to.startsWith('?') && !/#append$|\.me$/.test(to))
    expect(sure.filter((to) => truth.length !== 1 || to !== truth[0])).toEqual([])
  })
})

const AB = 'class A:\n    def send(self): ...\n    def close(self): ...\n\nclass B:\n    def send(self): ...\n\n'
describe('and what cannot stays sure', () => {
  it.each<[string, Record<string, string>, string[]]>([
    ['set anew on the way, one after the other', { 'a.py': `${AB}def go():\n    c = A()\n    c = B()\n    c.send()  # <<\n` }, ['a.py#B.send']],
    ['set in a loop, and called there after it', { 'a.py': `${AB}def go(xs):\n    c = A()\n    for x in xs:\n        c = B()\n        c.send()  # <<\n` }, ['a.py#B.send']],
    ['a branch that leaves the function', { 'a.py': `${AB}def go(xs):\n    c = A()\n    for x in xs:\n        if x:\n            c = B()\n            return c\n    c.send()  # <<\n` }, ['a.py#A.send']],
    ['None first, and set in a loop', { 'a.py': `${AB}def go(xs):\n    c = None\n    for x in xs:\n        if x:\n            c = B()\n            break\n    c.send()  # <<\n` }, ['a.py#B.send']],
    ['the same class in each branch of a try', { 'a.py': `${AB}def go(risky):\n    try:\n        c = A(risky())\n    except ValueError:\n        c = A()\n    finally:\n        print(1)\n    c.send()  # <<\n` }, ['a.py#A.send']],
    ['only set inside of a with', { 'a.py': `${AB}def go():\n    with open("x") as f:\n        c = A()\n    c.send()  # <<\n` }, ['a.py#A.send']],
    ['a closure over a name that is set once', { 'a.py': `${AB}def go():\n    c = A()\n    def inner():\n        c.send()  # <<\n    return inner\n` }, ['a.py#A.send']],
    ['a lambda over one that is set once', { 'a.py': `${AB}def go():\n    c = A()\n    return lambda: c.send()  # <<\n` }, ['a.py#A.send']],
    ['a parameter of a lambda', { 'a.py': `${AB}def go(c: A):\n    c = B()\n    return (lambda c: c)(c).send()\ndef two(c: A):\n    c.send()  # <<\n` }, ['a.py#A.send']],
    ['a long list of one class', { 'a.py': `${AB}ALL = [${'A(), '.repeat(40)}]\ndef go():\n    for c in ALL: c.send()  # <<\n` }, ['a.py#A.send']],
    ['a field that is set and used after another call', { 'a.py': `${AB}class S:\n    def go(self):\n        self.c = A()\n        self.c.close()\n        self.c.send()  # <<\n` }, ['a.py#A.send']],
    ['a class with a __new__ that gives what it is asked for', { 'a.py': 'class A:\n    def __new__(cls, x):\n        if x: return super().__new__(cls)\n        one = object.__new__(cls)\n        return one\n    def send(self): ...\ndef go():\n    A(1).send()  # <<\n' }, ['a.py#A.send']],
    ['a class with a mark of Python itself, or of one that gives it back', { 'a.py': 'from dataclasses import dataclass\nALL = []\ndef noted(cls):\n    ALL.append(cls)\n    return cls\n@noted\n@dataclass\nclass A:\n    def send(self): ...\ndef go():\n    A().send()  # <<\n' }, ['a.py#A.send']],
    ['super() in a class with one base below it', { 'a.py': 'class Base:\n    def send(self): ...\nclass One(Base):\n    def send(self):\n        super().send()  # <<\nclass Two(One): ...\n' }, ['a.py#Base.send']],
    ['a star import above the own def', { 'b.py': 'def send(): ...\n', 'a.py': 'from b import *\ndef send(): ...\nsend()  # <<\n' }, ['a.py#send']],
    ['a star import that does not have it', { 'b.py': 'def other(): ...\n', 'a.py': 'def send(): ...\nfrom b import *\nsend()  # <<\n' }, ['a.py#send']],
    ['TypeScript: a long list of one class', { 'a.ts': `export class A { send(): void {} }\nconst ALL = [${'new A(), '.repeat(40)}]\nfor (const c of ALL) c.send() // <<\n` }, ['a.ts#A.send']],
    ['TypeScript: instanceof of a class that has the very same method', { 'a.ts': 'export class A { send(): void {} }\nexport class B extends A { more(): void {} }\nexport function go(c: A): void {\n  if (!(c instanceof B)) return\n  c.send() // <<\n}\n' }, ['a.ts#A.send']],
    ['TypeScript: given to a function that says nothing of its type', { 'a.ts': 'export class A { id = 1; send(): void {} }\nconst noted = (c: A, id: number): boolean => c.id === id\nexport function go(list: A[]): void {\n  for (const c of list) {\n    noted(c, c.id)\n    if (!noted(c, c.id)) continue\n    c.send() // <<\n  }\n}\n' }, ['a.ts#A.send']],
    ['TypeScript: a member given to several that say nothing of it', { 'a.ts': 'export class A { send(): void {} }\nexport class S { a = new A() }\nconst noted = (c: A): boolean => c !== undefined\nconst seen = (c: A): boolean => c !== undefined\nexport function go(s: S, all: Map<A, A>): void {\n  noted(s.a)\n  seen(s.a)\n  if (all.has(s.a) || noted(s.a)) return\n  s.a.send() // <<\n}\n' }, ['a.ts#A.send']],
    ['TypeScript: before the instanceof', { 'a.ts': 'export class A { send(): void {} }\nexport class B extends A { override send(): void {} }\nexport function go(c: A): void {\n  c.send() // <<\n  if (c instanceof B) return\n}\n' }, ['a.ts#A.send']],
    ['TypeScript: two settings with one alias to one file', { 'tsconfig.a.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}', 'tsconfig.b.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}', 'src/api.ts': 'export function send(): void {}\n', 'src/x.ts': "import { send } from '@/api'\nsend() // <<\n" }, ['src/api.ts#send']],
    ['Go: a struct whose address is taken', { 'go.mod': 'module example.com/m\n', 'x.go': 'package m\n\ntype A struct{}\n\nfunc (*A) Send() {}\n\nfunc run() {\n\ta := A{}\n\tp := &a\n\tp.Send()\n\ta.Send() // <<\n}\n' }, ['x.go#A.Send']],
    ['Go: what append, make and new of the language give', { 'go.mod': 'module example.com/m\n', 'x.go': 'package m\n\ntype A struct{}\n\nfunc (*A) Send() {}\n\nfunc run() {\n\tappend(make([]*A, 0), new(A))[0].Send() // <<\n}\n' }, ['x.go#A.Send']]
  ])('%s', async (_, files, calls) => expect((await calledIn(files)).filter((c) => !/#noted|#inner/.test(c))).toEqual(calls))
})

it('a constant that a condition asked about is still used below it', async () => {
  const index = await indexOf({ 'a.ts': 'const isOn = (n: number): boolean => n > 1\nconst MANY = 3\nexport function go(): number {\n  if (isOn(MANY)) return 1\n  isOn(MANY)\n  return MANY\n}\n' })
  expect(index.links.filter((l) => l.isSure && l.to[0] === 'a.ts#MANY').map((l) => l.line)).toEqual([4, 5, 6])
})

it('what is put into a list with a written type does not change what is in it', async () => {
  const index = await indexOf({ 'a.ts': 'interface Options { name: string }\nexport function go(options: Options, ...users: { name: string }[]): void {\n  users.unshift({ name: options.name })\n  for (const user of users) say(user.name)\n}\nfunction say(x: string): void {}\n' })
  expect(index.links.filter((l) => l.to[0] === 'a.ts#Options.name').map((l) => l.line)).toEqual([3])
})

it('a number that grows by another one is no other name for it', async () => {
  const index = await indexOf({ 'a.ts': 'interface Box { count: number }\nexport function go(boxes: Box[]): number {\n  let n = 0\n  for (const b of boxes) n += b.count\n  return n\n}\n' })
  expect(index.links.filter((l) => l.to.includes('a.ts#Box.count')).map((l) => l.line)).toEqual([4])
})

it('what other code changes while it runs is not seen, and the page says so: each of these stays sure', async () => {
  const files = { 'a.py': 'class C:\n    def send(self): ...\n\ndef fake(self): ...\nsetattr(C, "send", fake)\n\ndef go():\n    C().send()  # <<\n' }
  expect(await calledIn(files)).toEqual(['a.py#C.send'])
})

import { describe, expect, it } from 'vitest'
import { definitionsIn, indexOf, linksIn } from './world'

describe('TypeScript: what a file defines', () => {
  it('functions, classes with their members, types, and what stands inside of them', async () => {
    const index = await indexOf({
      'a.ts': `export function go(x: number): void {
  const inner = () => x
  inner()
}
@Once()
export class Client {
  url = 'a'
  static make(): Client { return new Client(1) }
  constructor(private a: number) {}
  get size(): number { return 1 }
  send = (): void => {}
  Inner = class { ping() {} }
}
export interface Sender { send(): void; name: string }
export type Shape = { area(): number } & { side: number }
export enum Color { Red, Green = 2 }
export const LIMIT = 3, api = { load() {}, save: () => 1, plain: 2 }
namespace Tools { export function hammer() {} }
`
    })
    expect(definitionsIn(index, 'a.ts')).toEqual([
      'function go:1-4', 'class Client:6-13', 'field Client.url:7-7', 'method Client.make:8-8', 'constructor Client.constructor:9-9', 'method Client.size:10-10', 'method Client.send:11-11',
      'field Client.Inner:12-12', 'interface Sender:14-14', 'method Sender.send:14-14', 'field Sender.name:14-14', 'type Shape:15-15', 'method Shape.area:15-15', 'field Shape.side:15-15',
      'enum Color:16-16', 'field Color.Red:16-16', 'field Color.Green:16-16', 'variable LIMIT:17-17', 'variable api:17-17', 'namespace Tools:18-18', 'function go.inner:2-2', 'field Client.a:9-9',
      'class Client.Inner.class:12-12', 'method Client.Inner.class.ping:12-12', 'method api.load:17-17', 'method api.save:17-17', 'function Tools.hammer:18-18'
    ])
    expect(index.definitions.find((d) => d.name === 'go')).toMatchObject({ signature: 'function go(x: number): void', isExported: true })
  })

  it('overloads are one, an interface that is written twice too, and two of one name in different places are told apart', async () => {
    const index = await indexOf({ 'a.ts': 'export function f(a: string): void\nexport function f(a: number): void\nexport function f(a: unknown): void {}\ninterface A { x: 1 }\ninterface A { y: 2 }\nif (LIMIT) { function g() {} } else { function g() {} }\n' })
    expect(definitionsIn(index, 'a.ts')).toEqual(['function f:1-3', 'interface A:4-4', 'field A.x:4-4', 'field A.y:5-5', 'function g:6-6', 'function g~2:6-6'])
  })
})

describe('TypeScript: which function a call means', () => {
  it('by import, with another name, all of a file, a default, given on, and in a circle of files that give on each other', async () => {
    const index = await indexOf({
      'lib/index.ts': "export * from './a'\nexport * from './circle'\nexport { b as c } from './b'\nexport * as all from './b'\n",
      'lib/circle.ts': "export * from './index'\n",
      'lib/a.ts': 'export function a() {}\n',
      'lib/b.ts': 'export function b() {}\nexport default function main() {}\n',
      'use.ts': "import main, { b as own } from './lib/b'\nimport * as lib from './lib'\nimport { nope } from './lib'\nexport function run() {\n  main()\n  own()\n  lib.a()\n  lib.c()\n  lib.all.b()\n  nope()\n}\n"
    })
    expect(linksIn(index)).toEqual(['use.ts#run calls lib/b.ts#main', 'use.ts#run calls lib/b.ts#b', 'use.ts#run calls lib/a.ts#a', 'use.ts#run calls lib/b.ts#b', 'use.ts#run calls lib/b.ts#b'])
  })

  it('by the nearest name: a parameter, a local or a caught error of that name is not the function', async () => {
    const index = await indexOf({
      'a.ts': 'export function send() {}\nfunction one(send: () => void) { send() }\nfunction two() { const { send } = other(); send() }\nfunction three() { try { x() } catch (send) { send() } }\nfunction four() { for (const send of list) send() }\nfunction five() { { let send = 1; send() } send() }\nfunction six() { function send() {} send() }\n'
    })
    expect(linksIn(index)).toEqual(['a.ts#five calls a.ts#send', 'a.ts#six calls a.ts#six.send'])
  })

  it('a method by what stands before it: this, new, a declared type, a field, what a function gives back, a list', async () => {
    const index = await indexOf({
      'client.ts': 'export class Base { close() {} }\nexport class Client extends Base {\n  next: Client | null = null\n  send() { this.close() }\n  static make() { return new Client() }\n}\nexport const connect = async (): Promise<Client> => new Client()\nexport const all = new Map<string, Client>()\n',
      'other.ts': 'export class Other { send() {} close() {} }\n',
      'use.ts': `import { all, Client, connect } from './client'
type Deps = { client: Client; list: Client[] }
export async function run(deps: Deps, { client }: Deps, given?: Client) {
  new Client().send()
  given?.send()
  deps.client.next!.close()
  client.send()
  ;(await connect()).send()
  connect().then((c) => c.close())
  for (const c of deps.list) c.send()
  deps.list.filter(Boolean).map((c) => c.next).forEach((c) => c?.send())
  all.get('a')?.send()
  Client.make().send()
}
`
    })
    const run = linksIn(index).filter((l) => l.startsWith('use.ts') && !l.endsWith('#connect') && !l.endsWith('#Client') && !l.endsWith('.make'))
    expect(run.map((l) => l.replace('use.ts#run calls client.ts#', ''))).toEqual(['Client.send', 'Client.send', 'Base.close', 'Client.send', 'Client.send', 'Base.close', 'Client.send', 'Client.send', 'Client.send', 'Client.send'])
    expect(linksIn(index)).toContain('client.ts#Client.send calls client.ts#Base.close')
    expect(linksIn(index)).toContain('client.ts#Client extends client.ts#Base')
  })

  it('what is handed to a function has the type that this one says, also through a type parameter', async () => {
    const index = await indexOf({
      'a.ts': `export class Row { pick() {} }
export function each(rows: Row[], go: (row: Row) => void) { rows.forEach(go) }
export function first<T>(list: T[]): T { return list[0]! }
interface Props { onPick(row: Row): void; row: Row }
export const Item = ({ row, onPick }: Props) => { row.pick(); onPick(row); return null }
each([], (r) => r.pick())
first([new Row()]).pick()
`,
      'b.tsx': "import { Item, Row } from './a'\nexport const List = () => <Item row={new Row()} onPick={(r) => r.pick()} />\n"
    })
    const calls = linksIn(index)
    expect(calls.filter((l) => l.endsWith('Row.pick'))).toEqual(['a.ts#Item calls a.ts#Row.pick', 'a.ts calls a.ts#Row.pick', 'a.ts calls a.ts#Row.pick', 'b.tsx#List calls a.ts#Row.pick'])
    expect(calls).toContain('a.ts#Item calls a.ts#Props.onPick')
    expect(calls).toContain('b.tsx#List calls a.ts#Item')
  })

  it('when only the name fits it is unsure, with its candidates; with too many there is none, and their number', async () => {
    const files: Record<string, string> = { 'a.ts': 'export class A { send() {} }\nexport class B { send() {} }\n', 'use.ts': 'export function run(x: any) { x.send(); x.many(); x.nobody() }\n' }
    for (let i = 0; i < 7; i++) files[`m${i}.ts`] = `export class M${i} { many() {} }\n`
    expect(linksIn(await indexOf(files))).toEqual(['use.ts#run calls? a.ts#A.send | a.ts#B.send', 'use.ts#run calls? 7 of them'])
  })

  it('a sure call and one that is not, to the same function on one line, are both there', async () => {
    const index = await indexOf({ 'a.ts': 'export class A { send() {} }\nexport function run(x: any, a: A) { x.send(); a.send() }\n' })
    expect(linksIn(index)).toEqual(['a.ts#run calls? a.ts#A.send', 'a.ts#run calls a.ts#A.send'])
  })

  it('what comes from outside of the repo is no guess, though a function here has the same name', async () => {
    const index = await indexOf({ 'a.ts': 'export class A { readFile() {} join() {} parse() {} }\n', 'use.ts': "import fs from 'node:fs'\nimport { join } from 'some-package'\nfs.readFile('x')\njoin('a')\n'a,b'.split(',').join()\nJSON.parse('1')\nnew Set([1]).join()\n" })
    expect(linksIn(index)).toEqual([])
  })

  it('paths of a tsconfig, of one that it extends, a package of the same repo by its name, and .js that is written for .ts', async () => {
    const index = await indexOf({
      'tsconfig.base.json': '{ // the paths\n  "compilerOptions": { "baseUrl": ".", "paths": { "@lib/*": ["packages/lib/src/*"], }, } }',
      'app/tsconfig.json': '{ "extends": "../tsconfig.base.json" }',
      'package.json': '{ "workspaces": ["packages/*"] }',
      'packages/lib/package.json': '{ "name": "@team/lib", "main": "dist/index.js", "exports": { ".": "./dist/index.js", "./deep": { "types": "./dist/deep.d.ts", "import": "./dist/deep.js" } } }',
      'packages/lib/src/index.ts': 'export function whole() {}\n',
      'packages/lib/src/deep.ts': 'export function deep() {}\n',
      'app/x.ts': 'export function near() {}\n',
      'app/main.ts': "import { whole } from '@lib/index'\nimport { deep } from '@team/lib/deep'\nimport { whole as again } from '@team/lib'\nimport { near } from './x.js'\nwhole()\ndeep()\nagain()\nnear()\n"
    })
    expect(linksIn(index).map((l) => l.replace('app/main.ts calls ', ''))).toEqual(['packages/lib/src/index.ts#whole', 'packages/lib/src/deep.ts#deep', 'packages/lib/src/index.ts#whole', 'app/x.ts#near'])
    expect(linksIn(index, 'imports')).toHaveLength(4)
  })

  it('JavaScript with require and module.exports', async () => {
    const index = await indexOf({
      'a.js': 'function a() {}\nexports.b = function () {}\nmodule.exports.c = () => {}\nexports.a = a\n',
      'd.js': 'class D { run() { this.x = 1 } }\nmodule.exports = { D, make: () => new D() }\n',
      'use.js': "const { a, b } = require('./a')\nconst d = require('./d')\na()\nb()\nrequire('./a').c()\nnew d.D().run()\nd.make()\n"
    })
    expect(linksIn(index)).toEqual(['d.js#make calls d.js#D', 'use.js calls a.js#a', 'use.js calls a.js#b', 'use.js calls a.js#c', 'use.js calls d.js#D', 'use.js calls d.js#D.run', 'use.js calls d.js#make'])
  })

  it('what a library gives back is the library\'s, unless something of this repo went into it', async () => {
    const index = await indexOf({
      'a.ts': 'export class A { send() {} }\n',
      'use.ts': "import { make, wrap, Box } from 'some-package'\nimport { A } from './a'\nmake('x').send()\nmake().other().send()\nwrap(new A()).send()\nwrap<A>().send()\nnew Box([new A()]).first().send()\n"
    })
    expect(linksIn(index, 'calls').filter((l) => l.includes('send'))).toEqual(['use.ts calls? a.ts#A.send', 'use.ts calls? a.ts#A.send', 'use.ts calls? a.ts#A.send'])
    expect(index.links.filter((l) => l.name === 'send').map((l) => l.line)).toEqual([5, 6, 7])
  })

  it('a decorator, and a class in a class', async () => {
    const index = await indexOf({ 'a.ts': 'function Once() { return () => {} }\nfunction plain() {}\nclass Outer {\n  static Inner = class { @Once() ping() {} }\n  @plain go() { new Outer.Inner().ping() }\n}\n' })
    expect(linksIn(index, 'calls')).toEqual(['a.ts#Outer.Inner.class calls a.ts#Once', 'a.ts#Outer calls a.ts#plain', 'a.ts#Outer.go calls a.ts#Outer.Inner', 'a.ts#Outer.go calls a.ts#Outer.Inner.class.ping'])
  })
})

describe('TypeScript that is hard to read', () => {
  it('an error in the middle loses only what it touches, says its lines, and keeps its words', async () => {
    const index = await indexOf({ 'a.ts': 'export function before() {}\nfunction broken( { = = ;\n  mystery(\n}\nexport function after() { before() }\n', 'b.ts': 'export function mystery() {}\n' })
    expect(definitionsIn(index, 'a.ts')).toEqual(['function before:1-1', 'function after:5-5'])
    expect(linksIn(index)).toEqual(['a.ts#after calls a.ts#before'])
    expect(index.unread).toEqual([{ file: 'a.ts', why: 'syntax', lines: [[2, 4]] }])
    expect(index.words['mystery']).toEqual(['a.ts'])
  })

  it('two ways to call an interface below each other, and a field with the name `in`, which the grammar takes for one expression', async () => {
    const index = await indexOf({ 'a.ts': 'export interface Call {\n  (a: string): Array<string>\n  // the other\n  <T>(a: T): Row\n}\nexport interface Row { how?: string\n  in: string\n  pick(): void }\nexport type * from "./b"\n', 'b.ts': 'export type B = 1\n' })
    expect(index.unread).toEqual([])
    expect(definitionsIn(index, 'a.ts')).toEqual(['interface Call:1-5', 'interface Row:6-8', 'field Row.how:6-6', 'field Row.in:7-7', 'method Row.pick:8-8'])
  })

  it('CRLF, a byte order mark, and names in other alphabets keep their lines', async () => {
    const index = await indexOf({ 'größe.ts': '\uFEFFexport function größe() {}\r\n\r\nexport class Привет {\r\n  名前() { größe() }\r\n}\r\n' })
    expect(definitionsIn(index, 'größe.ts')).toEqual(['function größe:1-1', 'class Привет:3-5', 'method Привет.名前:4-4'])
    expect(linksIn(index)).toEqual(['größe.ts#Привет.名前 calls größe.ts#größe'])
  })

  it('names that every object has, such as constructor, are names like any other', async () => {
    const index = await indexOf({ 'a.ts': 'export function toString() {}\nexport const __proto__ = 1\nexport function hasOwnProperty() {}\n', 'b.ts': "import { constructor, hasOwnProperty } from './a'\nconstructor()\nhasOwnProperty()\nvalueOf()\n" })
    expect(linksIn(index)).toEqual(['b.ts calls a.ts#hasOwnProperty'])
  })
})

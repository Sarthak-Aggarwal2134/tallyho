// Who uses something that is reached through a type: an interface, what a factory gives back, a member of the props.
import { describe, expect, it } from 'vitest'
import { usersOf } from '@shared/codeIndex'
import { indexOf } from './world'

const MOD = { 'go.mod': 'module x.com/y\n' }
/** `use.ts:3` for each line, by the way that it was found. */
async function users(files: Record<string, string>, id: string): Promise<{ sure: string[]; unsure: string[]; through: Record<string, string[]>; filledBy: string[] }> {
  const index = await indexOf(files)
  expect(index.definitions.map((d) => d.id)).toContain(id)
  const u = usersOf(index, id)
  const lines = (uses: typeof u.sure): string[] => uses.flatMap((x) => x.lines.map((l) => `${x.file}:${l}`))
  return { sure: lines(u.sure), unsure: lines(u.unsure), through: Object.fromEntries(u.throughBase.map((b) => [b.base.id, lines(b.users)])), filledBy: u.filledBy.map((d) => d.id) }
}

describe('Go: a method is used through each interface that its type fills', () => {
  it('by the methods, wherever the interface stands; with an embedded one, and through an embedded type', async () => {
    const files = {
      ...MOD,
      'mail/mail.go': 'package mail\ntype base struct{}\nfunc (base) Close() error { return nil }\ntype Mail struct{ base }\nfunc (m *Mail) Send(to string) error { return nil }\n',
      'use/use.go': 'package use\ntype Closer interface { Close() error }\ntype Sender interface {\n\tCloser\n\tSend(to string) error\n}\nfunc Go(s Sender) {\n\ts.Send("a")\n\ts.Close()\n}\n'
    }
    expect(await users(files, 'mail/mail.go#Mail.Send')).toMatchObject({ sure: [], through: { 'use/use.go#Sender.Send': ['use/use.go:8'] } })
    expect(await users(files, 'mail/mail.go#base.Close')).toMatchObject({ through: { 'use/use.go#Closer.Close': ['use/use.go:9'] } })
    expect((await users(files, 'use/use.go#Sender.Send')).filledBy).toEqual(['mail/mail.go#Mail.Send'])
  })

  it('not when a method is missing, or takes or gives something else', async () => {
    const files = { ...MOD, 'a.go': 'package a\ntype Row struct{}\ntype S interface { Send(r Row) error; Close() }\ntype One struct{}\nfunc (One) Send(r Row) error { return nil }\ntype Two struct{}\nfunc (Two) Send(r One) error { return nil }\nfunc (Two) Close() {}\ntype Three struct{}\nfunc (Three) Send(r Row) {}\nfunc (Three) Close() {}\nfunc Go(s S) { s.Send(Row{}) }\n' }
    for (const type of ['One', 'Two', 'Three']) expect((await users(files, `a.go#${type}.Send`)).through, type).toEqual({})
  })

  it('not when a type has only the same name, in another package', async () => {
    const own = (name: string): Record<string, string> => ({ [`${name}/a.go`]: 'package p\ntype Row struct{}\ntype Sender interface { Send(rows []*Row) (*Row, error) }\ntype Mail struct{}\nfunc (Mail) Send(rows []*Row) (*Row, error) { return nil, nil }\nfunc Go(s Sender) { s.Send(nil) }\n' })
    const files = { ...MOD, ...own('one'), ...own('two'), 'far/f.go': 'package far\nimport "x.com/y/one"\ntype Far struct{}\nfunc (Far) Send(rows []*p.Row) (*p.Row, error) { return nil, nil }\n' }
    expect((await users(files, 'one/a.go#Mail.Send')).through).toEqual({ 'one/a.go#Sender.Send': ['one/a.go:6'] })
    expect((await users(files, 'far/f.go#Far.Send')).through).toEqual({ 'one/a.go#Sender.Send': ['one/a.go:6'] })
  })
})

describe('TypeScript: a member of an object stands for the one of the type that it is given for', () => {
  it('what a factory gives back, an object with a type, one that is handed over, and a function that is only named there', async () => {
    const files = {
      'a.ts': `export interface Store { load(): void; save(a: string): void; stop: () => void }
const save = () => {}
export function make(): Store {
  return { load() {}, save, stop: () => {} }
}
export const other: Store = { load: () => {}, save: () => {}, stop() {} }
export const later = async (): Promise<Store> => ({ load() {}, save, stop() {} })
`,
      'use.ts': "import { make, later, type Store } from './a'\nexport function go(s: Store) {\n  s.load()\n  s.stop()\n}\ngo({ load() {}, save: () => {}, stop() {} })\nmake().load()\n;(await later()).load()\n"
    }
    const own = await users(files, 'a.ts#make.load')
    expect(own.through).toEqual({ 'a.ts#Store.load': ['use.ts:3', 'use.ts:7', 'use.ts:8'] })
    expect((await users(files, 'a.ts#make.stop')).through).toEqual({ 'a.ts#Store.stop': ['use.ts:4'] })
    expect((await users(files, 'a.ts#Store.load')).filledBy).toEqual(['a.ts#make.load', 'a.ts#other.load', 'a.ts#later.load', 'use.ts#load'])
    // `save` by its short form is a use of both: the function, and the member that it is given for.
    expect((await users(files, 'a.ts#save')).sure).toEqual(['a.ts:4', 'a.ts:7'])
    expect((await users(files, 'a.ts#Store.save')).sure).toEqual(['a.ts:4', 'a.ts:7'])
  })

  it('through a type that is built on another, and the members of the classes below', async () => {
    const files = { 'a.ts': 'interface Top { run(): void }\ninterface Low extends Top { stay(): void }\nexport const low: Low = { run() {}, stay() {} }\nclass One implements Low { run() {} stay() {} }\nexport function go(t: Top, l: Low) { t.run(); l.run() }\nexport const one = new One()\n' }
    expect((await users(files, 'a.ts#low.run')).through).toEqual({ 'a.ts#Top.run': ['a.ts:5'] })
    expect((await users(files, 'a.ts#Top.run')).filledBy).toEqual(['a.ts#low.run', 'a.ts#One.run'])
  })

  it('a prop that is handed over, one that is taken out of the props, and a member that a type names', async () => {
    const files = {
      'row.tsx': 'export interface RowProps { onMenu(): void; label: string }\nexport function Row({ onMenu }: RowProps) { return <i onClick={onMenu} /> }\n',
      'use.tsx': "import { Row, type RowProps } from './row'\nexport const List = () => <Row label='a' onMenu={() => {}} />\nexport type Menu = RowProps['onMenu']\n"
    }
    expect((await users(files, 'row.tsx#RowProps.onMenu')).sure).toEqual(['row.tsx:2', 'use.tsx:2', 'use.tsx:3'])
  })
})

it('the end of an element that is drawn names it too', async () => {
  const files = { 'a.tsx': 'export function Box(p: { children: unknown }) { return p.children }\nexport const x = (\n  <Box>\n    <div>a</div>\n  </Box>\n)\n' }
  expect((await users(files, 'a.tsx#Box')).sure).toEqual(['a.tsx:3', 'a.tsx:5'])
})

describe('what is only read of something that nobody knows', () => {
  it('is unsure when it is the name of a function or a method, and nothing when it is the name of a field', async () => {
    const files = { 'a.py': 'class C:\n    def __init__(self): self.size = 1\n    def lonely(self): pass\n    @property\n    def text(self): return ""\ndef go(c, bus):\n    bus.on("x", c.lonely)\n    c.text\n    c.size\n' }
    expect((await users(files, 'a.py#C.lonely')).unsure).toEqual(['a.py:7'])
    expect((await users(files, 'a.py#C.text')).unsure).toEqual(['a.py:8'])
    expect((await users(files, 'a.py#C.size')).unsure).toEqual([])
  })

  it('in TypeScript too, also when it is taken out of it', async () => {
    const files = { 'a.ts': 'export class C { lonely() {} }\nexport function go(o: any, bus: any) {\n  bus.on("x", o.lonely)\n  const { lonely } = o\n  return lonely\n}\n' }
    expect((await users(files, 'a.ts#C.lonely')).unsure).toEqual(['a.ts:3', 'a.ts:4'])
  })

  it('a script shares its names with the others, so that a call of one from another script is unsure', async () => {
    const files = { 'a.js': 'function start() {}\nfunction toString() {}\n', 'b.js': 'start()\n', 'm.js': "import './x'\nexport function stop() {}\n", 'c.js': 'stop()\n' }
    expect((await users(files, 'a.js#start')).unsure).toEqual(['b.js:1'])
    expect((await users(files, 'm.js#stop')).unsure).toEqual([])
  })
})

it('Python: the names in __all__ are uses of them', async () => {
  const files = { 'pkg/__init__.py': 'from .a import run, stop\n__all__ = ["run", "gone"]\n__all__ += ["stop"]\n', 'pkg/a.py': 'def run(): pass\ndef stop(): pass\n' }
  expect((await users(files, 'pkg/a.py#run')).sure).toEqual(['pkg/__init__.py:1', 'pkg/__init__.py:2'])
  expect((await users(files, 'pkg/a.py#stop')).sure).toEqual(['pkg/__init__.py:1', 'pkg/__init__.py:3'])
})

it('one more than the candidates that are named is counted as open, and not cut away in silence', async () => {
  const systems = ['aix', 'darwin', 'linux', 'windows', 'freebsd', 'plan9']
  const index = await indexOf({ ...MOD, 'use.go': 'package a\nfunc Go() { open() }\n', ...Object.fromEntries(systems.map((o) => [`open_${o}.go`, 'package a\nfunc open() {}\n'])) })
  for (const o of systems) expect(usersOf(index, `open_${o}.go#open`)).toMatchObject({ unsure: [], open: 1 })
})

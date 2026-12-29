import { describe, expect, it } from 'vitest'
import { definitionsIn, indexOf, linksIn } from './world'

const calls = async (files: Record<string, string>, from = ''): Promise<string[]> => linksIn(await indexOf(files), 'calls').filter((l) => l.startsWith(from))

describe('Python: what a file defines', () => {
  it('functions, classes in classes, properties, fields wherever they are set, enums, and what stands inside of a function', async () => {
    const index = await indexOf({
      'a.py': `LIMIT = 3
LIMIT = 4

@cached(maxsize=1)
async def go(x):
    def inner():
        pass
    local = 1
    return inner

class Client(Base):
    url: str = "a"
    class Meta:
        def ping(self): pass
    def __init__(self, a):
        self.a = a
    @property
    def size(self): return 1
    @size.setter
    def size(self, v): self.b, self.c = v
    @staticmethod
    def make(): pass

class Color(Enum):
    RED = 1

if LIMIT:
    def either(): pass
else:
    def either(): pass
`
    })
    expect(definitionsIn(index, 'a.py').sort()).toEqual(
      [
        'variable LIMIT:1-1', 'function go:5-9', 'function go.inner:6-7', 'class Client:11-22', 'field Client.url:12-12', 'class Client.Meta:13-14', 'method Client.Meta.ping:14-14', 'constructor Client.__init__:15-16',
        'field Client.a:16-16', 'method Client.size:18-20', 'field Client.b:20-20', 'field Client.c:20-20', 'method Client.make:22-22', 'enum Color:24-25', 'field Color.RED:25-25', 'function either:28-28', 'function either~2:30-30'
      ].sort()
    )
  })
})

describe('Python: which function a call means', () => {
  it('packages: relative and absolute, a module of a package, a name that __init__ gives on, all names, and two that import each other', async () => {
    const files = {
      'src/shop/__init__.py': 'from .orders import create\nfrom .prices import *\nfrom . import late\n',
      'src/shop/orders.py': 'from shop import prices\nfrom ..shop.prices import price as cost\ndef create():\n    prices.price()\n    cost()\n',
      'src/shop/prices.py': 'from . import orders\ndef price(): pass\ndef _hidden(): pass\n',
      'src/shop/late.py': 'def wait(): pass\n',
      'tests/test_shop.py': 'import shop\nimport shop.late\nimport shop.orders as o\nfrom shop import create, late\nfrom shop.prices import *\ncreate()\nshop.price()\nshop.late.wait()\nlate.wait()\no.create()\nprice()\n_hidden()\n'
    }
    expect(await calls(files, 'src')).toEqual(['src/shop/orders.py#create calls src/shop/prices.py#price', 'src/shop/orders.py#create calls src/shop/prices.py#price'])
    expect((await calls(files, 'tests')).map((l) => l.split('#')[1])).toEqual(['create', 'price', 'wait', 'wait', 'create', 'price'])
    expect(linksIn(await indexOf(files), 'imports')).toContain('src/shop/__init__.py imports src/shop/late.py')
  })

  it('a module of Python is not the file of the same name beside it, and an unknown package is outside', async () => {
    expect(await calls({ 'app/json.py': 'def loads(): pass\n', 'app/requests.py': 'def get(): pass\n', 'app/main.py': 'import json\nimport boto3\njson.loads("1")\nboto3.get()\n' })).toEqual([])
  })

  it('a method by what stands before it: self, a class above, super, an annotation, in quotes too, what a function gives back', async () => {
    const files = {
      'client.py': `from __future__ import annotations
from typing import Optional
class Base:
    def close(self): pass
    @classmethod
    def make(cls) -> "Client": ...
class Client(Base):
    def __init__(self, next: Optional["Client"] = None):
        self.next = next
    def send(self):
        self.close()
        super().close()
        self.next.send()
    def __enter__(self): return self
`,
      'use.py': `import client
from client import Client
def connect(): return Client()
def run(given: "Client | None", all: dict[str, list[Client]]):
    given.send()
    connect().send()
    client.Client.make().send()
    for name, some in all.items():
        for c in some: c.send()
    [c.close() for c in all["a"]]
    with Client() as opened: opened.send()
    both = [Client(), Client()]
    both[0].send()
    a, b = Client(), 1
    a.send()
    max(both, key=len).send()
`
    }
    const index = await indexOf(files)
    expect(linksIn(index).filter((l) => l.startsWith('client.py'))).toEqual(['client.py#Client extends client.py#Base', 'client.py#Client.send calls client.py#Base.close', 'client.py#Client.send calls client.py#Base.close', 'client.py#Client.send calls client.py#Client.send'])
    const own = linksIn(index, 'calls').filter((l) => l.startsWith('use.py#run')).map((l) => l.split('#')[2])
    expect(own.filter((x) => x === 'Client.send')).toHaveLength(8)
    expect(own.filter((x) => x === 'Base.close')).toHaveLength(1)
  })

  it('a name is what the lines above made of it: put anew, in a branch, in a loop, and found out with isinstance', async () => {
    const files = {
      'a.py': `class A:
    def go(self): pass
class B:
    def go(self): pass
def one():
    x = A()
    x.go()
    x = B()
    x.go()
def two(flag):
    x = A() if flag else B()
    x.go()
def three(x):
    if isinstance(x, A): x.go()
    elif not isinstance(x, B): return
    else: x.go()
def four(x):
    if not isinstance(x, B):
        raise ValueError
    x.go()
def five():
    last = None
    for i in range(3):
        if last: last.go()
        last = B()
def six(one):
    one()
`
    }
    const index = await indexOf(files)
    expect(linksIn(index, 'calls').filter((l) => l.includes('.go'))).toEqual([
      'a.py#one calls a.py#A.go', 'a.py#one calls a.py#B.go', 'a.py#two calls? a.py#A.go | a.py#B.go', 'a.py#three calls a.py#A.go', 'a.py#three calls a.py#B.go', 'a.py#four calls a.py#B.go', 'a.py#five calls a.py#B.go'
    ])
    // A parameter with the name of a function is not that function.
    expect(linksIn(index).filter((l) => l.startsWith('a.py#six'))).toEqual([])
  })

  it('type variables, a field that is read through another class, and what awaits', async () => {
    const files = {
      'a.py': `from typing import Generic, TypeVar, overload
from contextlib import contextmanager
T = TypeVar("T")
class Late(Generic[T]):
    def __get__(self, one, owner) -> T: ...
class Row:
    def pick(self): pass
class Table:
    row = Late[Row]()
    typed: Late[Row] = Late()
def first(all: list[T]) -> T: return all[0]
def build(cls: type[T]) -> T: return cls()
async def fetch() -> Row: ...
@contextmanager
def opened():
    yield Row()
async def run(t: Table):
    t.typed.pick()
    first([Row()]).pick()
    build(Row).pick()
    (await fetch()).pick()
    with opened() as r: r.pick()
`
    }
    expect((await calls(files, 'a.py#run')).filter((l) => l.endsWith('Row.pick'))).toHaveLength(5)
  })

  it('a method that nobody can place is unsure, and one of a text or of Python itself is none', async () => {
    const files = { 'a.py': 'class A:\n    def send(self): pass\n    def join(self): pass\nimport re\ndef run(x):\n    x.send()\n    ",".join([])\n    re.compile("a").join()\n    open("f").join()\n' }
    expect(await calls(files)).toEqual(['a.py#run calls? a.py#A.send'])
  })

  it('a class that is reached in two ways is asked after both, as Python does it', async () => {
    const files = { 'a.py': 'class Top:\n    def go(self): pass\n    def stay(self): pass\nclass Left(Top): pass\nclass Right(Top):\n    def go(self): pass\nclass Both(Left, Right):\n    def run(self):\n        self.go()\n        self.stay()\n        super().go()\n' }
    expect(await calls(files)).toEqual(['a.py#Both.run calls a.py#Right.go', 'a.py#Both.run calls a.py#Top.stay', 'a.py#Both.run calls a.py#Right.go'])
  })

  it('a class that sets what one above only says the type of: both lines are meant, so it is not sure', async () => {
    const index = await indexOf({ 'a.py': 'class Base:\n    @property\n    def kind(self) -> str: ...\n    def go(self): return self.kind\nclass One(Base):\n    kind = "one"\n    def say(self): return self.kind\n' })
    expect(linksIn(index, 'uses')).toEqual(['a.py#Base.go uses a.py#Base.kind', 'a.py#One.say uses? a.py#One.kind | a.py#Base.kind'])
  })
})

describe('Python that is hard to read', () => {
  it('an error in the middle, tabs, CRLF and names in other alphabets', async () => {
    const index = await indexOf({ 'a.py': 'def größe():\r\n\tpass\r\n\r\ndef broken(:\r\n\tx = = mystery\r\n\r\ndef after():\r\n\tgröße()\r\n', 'b.py': 'def mystery(): pass\n' })
    expect(definitionsIn(index, 'a.py')).toEqual(expect.arrayContaining(['function größe:1-2', 'function after:7-8']))
    expect(linksIn(index)).toEqual(['a.py#after calls a.py#größe'])
    expect(index.unread).toMatchObject([{ file: 'a.py', why: 'syntax' }])
    expect(index.words['mystery']).toEqual(['a.py'])
  })
})

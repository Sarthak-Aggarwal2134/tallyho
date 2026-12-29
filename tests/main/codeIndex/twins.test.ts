// Files with the same content share their facts, so nothing that was found out for one may answer for the other.
import { describe, expect, it } from 'vitest'
import { indexOf, linksIn } from './world'

describe('two files with the same content', () => {
  it('each means what lies beside it: Python', async () => {
    const main = 'from .util import Client\n\ndef go():\n    Client().send()\n'
    const index = await indexOf({
      'a/__init__.py': '', 'b/__init__.py': '', 'a/main.py': main, 'b/main.py': main,
      'a/util.py': 'class Client:\n    def send(self): pass\n', 'b/util.py': 'class Client:\n    def send(self, x=1): pass\n'
    })
    expect(linksIn(index)).toEqual(['a', 'b'].flatMap((x) => [`${x}/main.py#go calls ${x}/util.py#Client`, `${x}/main.py#go calls ${x}/util.py#Client.send`]))
  })

  it('each means what lies beside it: TypeScript, also when one asks the other in the middle of its own answer', async () => {
    // Both have the same terms: `busy` for the one must not stop the other.
    const step = "import { next } from './next'\nexport const make = () => next()\n"
    const index = await indexOf({
      'a/step.ts': step, 'a/next.ts': "import { make } from '../b/step'\nexport const next = () => make()\n",
      'b/step.ts': step, 'b/next.ts': 'export class Box { open() {} }\nexport const next = () => new Box()\n',
      'use.ts': "import { make } from './a/step'\nmake().open()\n"
    })
    expect(linksIn(index).filter((l) => l.startsWith('use.ts'))).toEqual(['use.ts calls a/step.ts#make', 'use.ts calls b/next.ts#Box.open'])
  })

  it('each means its own package: Go', async () => {
    const use = 'package p\nfunc Go() { open().Close() }\n'
    const index = await indexOf({ 'go.mod': 'module x.com/y\n', 'a/use.go': use, 'b/use.go': use, 'a/a.go': 'package p\ntype A struct{}\nfunc (A) Close() {}\nfunc open() A { return A{} }\n', 'b/b.go': 'package p\ntype B struct{}\nfunc (B) Close() {}\nfunc open() B { return B{} }\n' })
    expect(linksIn(index)).toEqual(['a/use.go#Go calls a/a.go#open', 'a/use.go#Go calls a/a.go#A.Close', 'b/use.go#Go calls b/b.go#open', 'b/use.go#Go calls b/b.go#B.Close'])
  })
})

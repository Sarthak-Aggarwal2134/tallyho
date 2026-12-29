// Terraform: blocks that have a name, and each place that reads one. Nothing is called; a name is its address, as `aws_vpc.main` or `var.region`.
import type { FileFacts, Term } from '../facts'
import { type FlatTree, type NodeAt, ROOT } from './flatTree'
import { Collector } from './scope'

/** What begins with one of these names is no block. */
const NO_BLOCK: ReadonlySet<string> = new Set(['each', 'count', 'self', 'path', 'terraform'])
/** So much of an address names the block, and the rest what is taken from it. */
const ADDRESS: Record<string, number> = { data: 3, var: 2, local: 2, module: 2, ephemeral: 3 }

class Reader extends Collector {
  read(): FileFacts {
    const { t } = this
    const body = t.child(ROOT, 'body')
    for (const n of t.named(body)) {
      if (t.type(n) === 'block') this.block(n)
      else if (t.type(n) === 'attribute') {
        // A file of values: `region = "eu"`.
        const name = t.child(n, 'identifier')
        this.refer('refers', { is: 'free', name: `var.${t.text(name)}` }, t.text(name), name, undefined)
        this.values(n, undefined, new Set())
      }
    }
    this.collectErrors()
    return this.facts
  }

  private labels(n: NodeAt): NodeAt[] {
    return this.t.named(n).filter((c) => this.t.type(c) === 'string_lit' || this.t.type(c) === 'identifier')
  }
  private plain(n: NodeAt): string {
    return this.t.text(n).replace(/^"|"$/g, '')
  }
  private attributes(n: NodeAt): Array<[string, NodeAt, NodeAt]> {
    const { t } = this
    return t.named(t.child(n, 'body')).filter((c) => t.type(c) === 'attribute').map((a) => [t.text(t.child(a, 'identifier')), t.child(a, 'identifier'), t.child(a, 'expression')])
  }
  /** The text of an expression that is nothing but one. */
  private literal(n: NodeAt | undefined): string | undefined {
    return n ? /^"([^"$%\\]*)"$/.exec(this.t.text(n).trim())?.[1] : undefined
  }

  private block(n: NodeAt): void {
    const { t, facts } = this
    const [word = 0, first = 0, second = 0] = this.labels(n)
    const type = t.text(word)
    const until = t.start(t.child(n, 'block_start')) || t.end(n)
    const own = (kind: 'resource' | 'data' | 'module' | 'input' | 'output' | 'provider', name: string): number => this.define(kind, name, n, word, undefined, until)
    let at: number | undefined
    if (type === 'locals') {
      for (const [name, node, value] of this.attributes(n)) {
        const local = this.define('variable', `local.${name}`, t.parent(node), node, undefined, Math.min(t.end(t.parent(node)), t.start(node) + 160))
        this.values(value, local, new Set())
      }
      return
    }
    if (type === 'resource' || type === 'ephemeral') at = own('resource', `${type === 'ephemeral' ? 'ephemeral.' : ''}${this.plain(first)}.${this.plain(second)}`)
    else if (type === 'data') at = own('data', `data.${this.plain(first)}.${this.plain(second)}`)
    else if (type === 'variable') at = own('input', `var.${this.plain(first)}`)
    else if (type === 'output') at = own('output', `output.${this.plain(first)}`)
    else if (type === 'provider') {
      const alias = this.literal(this.attributes(n).find(([name]) => name === 'alias')?.[2])
      at = own('provider', `provider.${this.plain(first)}${alias === undefined ? '' : `.${alias}`}`)
    } else if (type === 'module') {
      at = own('module', `module.${this.plain(first)}`)
      const attributes = this.attributes(n)
      const source = attributes.find(([name]) => name === 'source')
      const from = this.literal(source?.[2])
      if (source && from !== undefined) {
        const taken: Term = { is: 'import', at: this.import(from, '*', source[2]) }
        facts.definitions[at]!.value = taken
        // What it is given goes to the variables over there.
        for (const [name, node] of attributes) {
          if (!['source', 'version', 'providers', 'count', 'for_each', 'depends_on'].includes(name)) this.refer('refers', { is: 'member', of: taken, name: `var.${name}` }, name, node, at)
        }
      }
    }
    this.values(t.child(n, 'body'), at, new Set())
  }

  /** Each address in it. `inner`: names that a loop in here gives. */
  private values(n: NodeAt, by: number | undefined, inner: ReadonlySet<string>): void {
    const { t } = this
    for (let c = t.first(n); c; c = t.next(c)) {
      const type = t.type(c)
      if (type === 'variable_expr') this.address(c, by, inner)
      else if (type === 'for_tuple_expr' || type === 'for_object_expr') {
        const intro = t.child(c, 'for_intro')
        this.values(c, by, new Set([...inner, ...t.named(intro).filter((x) => t.type(x) === 'identifier').map((x) => t.text(x))]))
      } else if (type === 'block' && t.text(this.labels(c)[0] ?? 0) === 'dynamic') {
        const iterator = this.attributes(c).find(([name]) => name === 'iterator')?.[2]
        this.values(c, by, new Set([...inner, iterator ? t.text(iterator) : this.plain(this.labels(c)[1] ?? 0)]))
      } else if (t.first(c)) this.values(c, by, inner)
    }
  }

  private address(n: NodeAt, by: number | undefined, inner: ReadonlySet<string>): void {
    const { t } = this
    const top = t.text(n)
    if (inner.has(top) || NO_BLOCK.has(top)) return
    const parts = [top]
    let last = n
    for (let c = t.next(n); c; c = t.next(c)) {
      if (t.type(c) === 'index' || t.type(c) === 'splat') {
        // `module.vpc["a"].id`, `aws_vpc.main[*].id`
        const inside = t.child(t.child(c, 'full_splat', 'attr_splat'), 'get_attr')
        if (inside) parts.push(t.text(t.named(inside)[0] ?? 0))
        continue
      }
      if (t.type(c) !== 'get_attr') break
      parts.push(t.text(t.named(c)[0] ?? 0))
      if (parts.length <= (ADDRESS[top] ?? 2)) last = t.named(c)[0] ?? c
    }
    const attribute = this.attributeAround(n)
    if (attribute === 'provider' || attribute === 'providers') {
      this.refer('refers', { is: 'free', name: `provider.${parts.slice(0, 2).join('.')}` }, parts.slice(0, 2).at(-1)!, last, by, true)
      return
    }
    const size = ADDRESS[top] ?? 2
    if (parts.length < size) return
    const of: Term = { is: 'free', name: parts.slice(0, size).join('.') }
    this.refer('refers', of, parts[size - 1]!, last, by, true)
    if (top === 'module' && parts[2] !== undefined) this.refer('refers', { is: 'member', of, name: `output.${parts[2]}` }, parts[2], last, by, true)
  }

  private attributeAround(n: NodeAt): string {
    const { t } = this
    let at = n
    while (at && t.type(at) !== 'attribute') at = t.parent(at)
    return at ? t.text(t.child(at, 'identifier')) : ''
  }
}

export const readTerraform = (t: FlatTree, language: string): FileFacts => new Reader(t, language).read()

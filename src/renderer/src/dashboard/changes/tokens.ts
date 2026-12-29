// The colours of a language for the lines of a change, and which part of a changed line differs. Pure: the worker runs it, and a test.
import { markEdits, tokenize, type HunkData, type HunkTokens, type TokenNode } from 'react-diff-view'
import { refractor } from 'refractor'
import docker from 'refractor/docker'
import graphql from 'refractor/graphql'
import groovy from 'refractor/groovy'
import hcl from 'refractor/hcl'
import jsx from 'refractor/jsx'
import protobuf from 'refractor/protobuf'
import scala from 'refractor/scala'
import toml from 'refractor/toml'
import tsx from 'refractor/tsx'

for (const language of [docker, graphql, groovy, hcl, jsx, protobuf, scala, toml, tsx]) refractor.register(language)

/** `oldSource`: the whole file as it was. Without it only the parts are read, and a comment that begins above one is not known as such. */
export interface TokenRequest {
  hunks: HunkData[]
  language?: string | undefined
  oldSource?: string | undefined
}

/** What react-diff-view asks for is the list; since version 4 refractor gives the root of it. */
const highlighter = { highlight: (text: string, language: string) => refractor.highlight(text, language).children }

type Node = TokenNode & { value?: string; children?: Node[] }
/** Its text without spaces, and that of the parts that are marked as different. */
const textsOf = (nodes: readonly Node[], inEdit = false): { all: string; edited: string } =>
  nodes.reduce(
    (sum, n) => {
      const isIn = inEdit || n.type === 'edit'
      const text = (n.value ?? '').replace(/\s/g, '')
      const inside = textsOf(n.children ?? [], isIn)
      return { all: sum.all + text + inside.all, edited: sum.edited + (isIn ? text : '') + inside.edited }
    },
    { all: '', edited: '' }
  )
const withoutEdits = (nodes: readonly Node[]): Node[] => nodes.flatMap((n) => (n.type === 'edit' ? withoutEdits(n.children ?? []) : [n.children ? { ...n, children: withoutEdits(n.children) } : n]))
/** A line that is another one for the most part says nothing by what differs in it: its ground says that it is new or gone. Nor does a bracket. */
const calm = (line: TokenNode[]): TokenNode[] => {
  const { all, edited } = textsOf(line as Node[])
  return edited.length > all.length * 0.6 || !/[\p{L}\p{N}]/u.test(edited) ? withoutEdits(line as Node[]) : line
}

export function tokensOf({ hunks, language, oldSource }: TokenRequest): HunkTokens {
  const enhancers = [markEdits(hunks, { type: 'block' })]
  // An empty one counts as none in there.
  const source = oldSource ? { oldSource } : {}
  const tokens = language !== undefined && refractor.registered(language)
    ? tokenize(hunks, { highlight: true, refractor: highlighter as never, language, enhancers, ...source })
    : tokenize(hunks, { enhancers, ...source })
  return { old: tokens.old.map(calm), new: tokens.new.map(calm) }
}

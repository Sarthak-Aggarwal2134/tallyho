// What one file says by itself, before any other file is known. Kept by the content of the file, so nothing in here names its path.
import type { DefinitionKind, LinkKind } from '@shared/codeIndex'

/**
 * A value or a type as the code writes it, to be looked up once all files are known. Names are already followed inside of the file: a term says
 * which local, definition or import is meant, so a parameter that has the name of a function is never taken for it.
 */
export type Term =
  | { is: 'def'; at: number }
  | { is: 'local'; at: number }
  /** `space`: only the type of that name, as a file can have a type and a value of one name. */
  | { is: 'import'; at: number; space?: 'type' }
  /** Python: what `from x import *` brings under this name, if it does: `at` is that import. */
  | { is: 'star'; at: number; name: string }
  /** What a function says that its argument is, when it says so: `(c: A): c is B`. Of any other it is nothing. */
  | { is: 'guards'; of: Term }
  /** A name that this file does not define. */
  | { is: 'free'; name: string }
  | { is: 'member'; of: Term; name: string }
  /** What a call gives back. `types`: written between < >. */
  | { is: 'call'; of: Term; args?: Array<Term | undefined>; types?: Array<Term | undefined> }
  /** One of a type: `new Client()`, or a parameter that is declared as `Client`. */
  | { is: 'one'; of: Term; types?: Array<Term | undefined>; args?: Array<Term | undefined> }
  /** `self` and `this`, or with `isClass` what a class method gets: one of the class at `at`, or of one that is built on it. */
  | { is: 'self'; at: number; isClass?: true }
  /** The class of which `of` is one: Python's `type[Client]`. */
  | { is: 'class'; of: Term }
  /** The classes above this one, for `super`. */
  | { is: 'super'; at: number }
  /** An element of a list or a map; `at` of a fixed place in a tuple. */
  | { is: 'item'; of: Term; at?: number }
  /** What a loop gets from it. In some languages that is the key. */
  | { is: 'each'; of: Term; at?: number }
  | { is: 'await'; of: Term }
  /** One of these. With only one in it: something of the same type, and not that thing itself. */
  | { is: 'either'; of: Array<Term | undefined> }
  /** What the function's parameter number `at` is. */
  | { is: 'takes'; of: Term; at: number }
  /** `rest`: what is spread in it. `spread`: for each of those how many members stand before it, and whether it can be left out (`...(x && {…})`). */
  | { is: 'object'; members: Array<[name: string, value: Term | undefined]>; rest?: Term[]; spread?: Array<{ at: number; isMaybe?: true }> }
  /** `hasRest`: the last parameter takes all that are left, and what it takes is the list of them. */
  | FunctionTerm
  | { is: 'list'; of?: Term }
  /** `isOpen`: its entries are read like members, as of a `Record`. */
  | { is: 'map'; of?: Term; key?: Term; isOpen?: true }
  | { is: 'tuple'; of: Array<Term | undefined> }
  /** A type parameter; `bound`: what it is at least. */
  | { is: 'param'; name: string; bound?: Term }
  /** The first of which something is known. */
  | { is: 'first'; of: Term[] }
  /** Python: in a `with`. */
  | { is: 'entered'; of: Term }
  /** A literal, or another value of the language itself: nothing in it is of the repo. */
  | { is: 'outside' }

/** What a function takes and gives back, with the names of its type parameters. A class has these too. */
export interface Signature {
  takes?: Array<Term | undefined>
  gives?: Term
  params?: string[]
  hasRest?: true
}
export interface FunctionTerm extends Signature {
  is: 'function'
}

export interface RawDefinition extends Signature {
  name: string
  kind: DefinitionKind
  line: number
  end: number
  /** Index of the definition around it. */
  owner?: number
  /** Go: the type that a method belongs to can stand in another file of the package. */
  ownerName?: string
  signature: string
  isExported?: true
  /** Go: the types that a method takes and gives, as text, to be laid beside that of an interface. Where functions share a name: what it takes. */
  shape?: string
  /** Where functions share a name: the least and the most that it takes. */
  counts?: [least: number, most: number]
  /** What it holds, for a variable or a field, and what a type stands for. */
  value?: Term
  /** It gives back what it takes at this place, as a decorator that only takes note of something. */
  passes?: number
  /** TypeScript: it says of what it is given that it is one of this type. */
  guards?: Term
  /** The other ways to call it. */
  overloads?: Signature[]
  bases?: Term[]
  /** On the class itself and not on one of it. `getter`: reading it is a call. `embedded`: its members are those of the one around. */
  isStatic?: true
  isGetter?: true
  isEmbedded?: true
  /** Python: a field whose type nobody wrote. One of the same name in a class above, that has a type, is what is meant then. */
  isLoose?: true
  /** A member of an object: that of the type which the object is given for. */
  fills?: Term
  /** The decorators on it, as far as they are no part of the language. */
  marks?: Term[]
  /** What the reader can tell by itself: `main`, a name of the language, a mark of a library. */
  calledBy?: 'language' | 'library' | 'perhaps'
  /** TypeScript: namespaces of the same name, whose members are members of this one too. */
  spaces?: number[]
  /** Kubernetes: the labels of the pods that it makes, as `app=web`. */
  labels?: string[]
}

export interface RawReference {
  kind: LinkKind
  term: Term
  name: string
  line: number
  col: number
  /** Index of the innermost definition around it. */
  by: number | undefined
  /** Only a sure answer counts: a field that is read, of something that nobody knows, says nothing. */
  isQuiet: boolean
  /** Where functions share a name: how many things it is called with. */
  args?: number
}

export interface RawImport {
  /** As it is written: './client', 'pkg.sub', '..util'. */
  from: string
  /** The name over there, `*` for all of it, `default`; absent for an import that takes nothing. */
  name?: string
  /** Go: the name that it has here, when that is written. */
  as?: string
  line: number
  col?: number
  /** Index of the definition around it, where not the whole file takes it in. */
  by?: number
}

export interface Export {
  value?: Term
  type?: Term
}

export interface FileFacts {
  language: string
  definitions: RawDefinition[]
  references: RawReference[]
  imports: RawImport[]
  /** What each local holds. */
  locals: Array<Term | undefined>
  /** Locals that can hold something else than what they were given first, by their number, with all that is known of it. */
  again?: Record<number, Array<Term | undefined>>
  /** `Client.send = fake`: what stands at `of` can be `by`, or something that nobody knows. `isOwn`: only the name in this file. */
  replaces?: Array<{ of: Term; by?: Term; isOwn?: true }>
  exports: Record<string, Export>
  /** Everything of these imports is given on. */
  passesOn: number[]
  /** Python: the names in `__all__`. `isOpen`: there can be more. */
  all?: { names: string[]; isOpen?: true }
  /** Go: the name of the package. */
  package?: string
  /** For a file with settings that say where names lead: what of it matters, such as the paths of a tsconfig.json. */
  config?: unknown
  /** Lines with a syntax error. */
  errors: Array<[number, number]>
  /** The words in there, or in all of a file without rules, with a line break between them: one text takes a tenth of the room of a list. */
  words?: string
}

export const emptyFacts = (language: string): FileFacts => ({ language, definitions: [], references: [], imports: [], locals: [], exports: {}, passesOn: [], errors: [] })

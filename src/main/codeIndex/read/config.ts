// Files with settings that say where a name leads: tsconfig.json, package.json, go.mod. Read as data, and never run.
import type { GoMod } from '../link/go'
import type { PackageJson, TsConfig, Workspace } from '../link/typescript'

/** JSON as a tsconfig.json has it: with comments, and commas at the end. */
export function looseJson(text: string): unknown {
  const out: string[] = []
  // A comma waits until it is known that something comes after it.
  let hasComma = false
  const say = (piece: string): void => {
    if (hasComma) out.push(',')
    hasComma = false
    out.push(piece)
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '"') {
      const from = i
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++
      say(text.slice(from, i + 1))
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 1
    } else if (c === ',') hasComma = true
    else if (c === '}' || c === ']') {
      hasComma = false
      out.push(c)
    } else if (!/\s|\uFEFF/.test(c)) say(c)
  }
  try {
    return JSON.parse(out.join('')) as unknown
  } catch {
    return undefined
  }
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const strings = (x: unknown): string[] => (typeof x === 'string' ? [x] : Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : [])

/** Each file that `exports` can lead to, what is a source or a type first. */
function targets(x: unknown): string[] {
  if (typeof x === 'string') return [x]
  if (Array.isArray(x)) return x.flatMap(targets)
  if (!isRecord(x)) return []
  const order = ['source', 'types', 'import', 'module', 'default', 'require']
  const rank = (key: string): number => (order.indexOf(key) + 1 || order.length) - 1
  return Object.entries(x).sort(([a], [b]) => rank(a) - rank(b)).flatMap(([, y]) => targets(y))
}

export function readTsConfig(text: string): TsConfig | undefined {
  const json = looseJson(text)
  if (!isRecord(json)) return undefined
  const options = isRecord(json['compilerOptions']) ? json['compilerOptions'] : {}
  const from = strings(json['extends'])
  const paths = isRecord(options['paths']) ? Object.fromEntries(Object.entries(options['paths']).map(([key, value]) => [key, strings(value)])) : undefined
  return { kind: 'tsconfig', ...(from.length > 0 && { extends: from }), ...(typeof options['baseUrl'] === 'string' && { baseUrl: options['baseUrl'] }), ...(paths && { paths }) }
}

export function readPackageJson(text: string): PackageJson | undefined {
  const json = looseJson(text)
  if (!isRecord(json)) return undefined
  const { exports, imports } = json
  const isSplit = isRecord(exports) && Object.keys(exports).some((key) => key.startsWith('.'))
  const subs = isSplit ? Object.fromEntries(Object.entries(exports).filter(([key]) => key !== '.').map(([key, value]) => [key, targets(value)])) : undefined
  const needs = Object.fromEntries(['peerDependencies', 'optionalDependencies', 'devDependencies', 'dependencies'].flatMap((key) => (isRecord(json[key]) ? Object.entries(json[key]) : [])).filter((x): x is [string, string] => typeof x[1] === 'string'))
  const workspaces = strings(isRecord(json['workspaces']) ? json['workspaces']['packages'] : json['workspaces'])
  const own = isRecord(imports) ? Object.fromEntries(Object.entries(imports).map(([key, value]) => [key, targets(value)])) : undefined
  return {
    kind: 'package',
    ...(typeof json['name'] === 'string' && { name: json['name'] }),
    entries: [...strings(json['source']), ...targets(isSplit ? exports['.'] : exports), ...strings(json['types']), ...strings(json['typings']), ...strings(json['module']), ...strings(json['main'])],
    ...(subs && { exports: subs }),
    ...(own && { imports: own }),
    ...(Object.keys(needs).length > 0 && { needs }),
    ...(workspaces.length > 0 && { workspaces })
  }
}

/** The list below `packages:`, and nothing else of it. */
export function readWorkspace(text: string): Workspace | undefined {
  const list = /^packages:[^\S\n]*\r?\n((?:[^\S\n]*(?:-.*|#.*)?\r?(?:\n|$))+)/m.exec(text)?.[1]
  const folders = [...(list ?? '').matchAll(/^\s*-\s*(['"]?)([^'"#\r\n]+?)\1\s*(?:#.*)?$/gm)].map((m) => m[2]!)
  return folders.length === 0 ? undefined : { kind: 'workspace', folders }
}

export function readGoMod(text: string): GoMod | undefined {
  const module = /^[ \t]*module[ \t]+"?([^\s"]+)"?/m.exec(text)?.[1]
  return module === undefined ? undefined : { kind: 'gomod', module }
}

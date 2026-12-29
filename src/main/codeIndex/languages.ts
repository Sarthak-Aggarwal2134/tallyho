// The table of languages: which files are of one, its grammar, how a file of it is read, and which languages can use each other's names.
// Nothing in here knows a repo or a framework.
import { emptyFacts, type FileFacts } from './facts'
import { readCommon } from './read/common'
import { readGoMod, readPackageJson, readTsConfig, readWorkspace } from './read/config'
import type { FlatTree } from './read/flatTree'
import { readGo } from './read/go'
import { readPython } from './read/python'
import { readTerraform } from './read/terraform'
import { readTypeScript, repairTypeScript } from './read/typescript'
import { readHelm, readValues, readYaml } from './read/yaml'

export type Grammar = 'typescript' | 'tsx' | 'javascript' | 'python' | 'go' | 'terraform' | 'yaml' | 'java' | 'c-sharp' | 'rust' | 'ruby' | 'php' | 'cpp' | 'bash' | 'powershell'

export interface Language {
  name: string
  grammar?: Grammar
  read?(t: FlatTree, language: string): FileFacts
  /** For one without a grammar. */
  readText?(text: string): FileFacts
  /** What it says of names in other languages is not followed, so its words are kept. */
  hasWords?: true
  /** For a file with an error in it: the same text, as long as it was, in a way that the grammar can read. */
  repair?(source: string): string
}

const TYPESCRIPT: Language = { name: 'typescript', grammar: 'typescript', read: readTypeScript, repair: repairTypeScript }

const PYTHON: Language = { name: 'python', grammar: 'python', read: readPython }

const TERRAFORM: Language = { name: 'terraform', grammar: 'terraform', read: readTerraform }
const YAML: Language = { name: 'yaml', grammar: 'yaml', read: readYaml, hasWords: true }
/** Starlark is read as the Python that it is a part of. */
const BAZEL: Language = { name: 'bazel', grammar: 'python', read: readPython }

/** Read by an entry in a table (`SHAPES`). */
const common = (name: string, grammar: Grammar): Language => ({ name, grammar, read: readCommon })
const CPP = common('cpp', 'cpp')
const SHELL = common('shell', 'bash')

/** By more than the ending: these come first. */
const BY_NAME: ReadonlyArray<[RegExp, Language]> = [
  [/(?:^|\/)(?:BUILD|WORKSPACE)$/, BAZEL],
  [/(?:^|\/)templates\/.+\.(?:ya?ml|tpl|txt)$|\.tpl$/, { name: 'helm', readText: readHelm, hasWords: true }],
  [/(?:^|\/)values[^/]*\.ya?ml$/, { name: 'values', readText: readValues, hasWords: true }]
]

const BY_ENDING: Record<string, Language> = {
  py: PYTHON,
  pyi: PYTHON,
  go: { name: 'go', grammar: 'go', read: readGo },
  tf: TERRAFORM,
  tofu: TERRAFORM,
  tfvars: TERRAFORM,
  yaml: YAML,
  yml: YAML,
  java: common('java', 'java'),
  cs: common('csharp', 'c-sharp'),
  rs: common('rust', 'rust'),
  rb: common('ruby', 'ruby'),
  php: common('php', 'php'),
  // C is read as the C++ that it nearly is.
  c: CPP,
  h: CPP,
  cc: CPP,
  cpp: CPP,
  cxx: CPP,
  hh: CPP,
  hpp: CPP,
  hxx: CPP,
  sh: SHELL,
  bash: SHELL,
  zsh: SHELL,
  ps1: common('shell', 'powershell'),
  psm1: common('shell', 'powershell'),
  bzl: BAZEL,
  bazel: BAZEL,
  ts: TYPESCRIPT,
  mts: TYPESCRIPT,
  cts: TYPESCRIPT,
  tsx: { ...TYPESCRIPT, grammar: 'tsx' },
  js: { name: 'javascript', grammar: 'javascript', read: readTypeScript },
  mjs: { name: 'javascript', grammar: 'javascript', read: readTypeScript },
  cjs: { name: 'javascript', grammar: 'javascript', read: readTypeScript },
  jsx: { name: 'javascript', grammar: 'javascript', read: readTypeScript }
}

const baseOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const endingOf = (path: string): string => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''

/** Undefined for a file of which only the words are known. */
export function languageOf(path: string): Language | undefined {
  const ending = endingOf(path)
  return BY_NAME.find(([name]) => name.test(path))?.[1] ?? (Object.hasOwn(BY_ENDING, ending) ? BY_ENDING[ending] : undefined)
}

/** Settings that say where names lead, read by hand: they are small, and no grammar is needed. */
const CONFIGS: ReadonlyArray<[RegExp, (text: string) => unknown]> = [
  [/^[jt]sconfig[^/]*\.json$/, readTsConfig],
  [/^package\.json$/, readPackageJson],
  [/^go\.mod$/, readGoMod],
  [/^pnpm-workspace\.ya?ml$/, readWorkspace]
]
/** What decides how a file is read, beside what stands in it. */
export function kindOf(path: string): string {
  if (isConfig(path)) return baseOf(path)
  const entry = languageOf(path)
  return entry ? `${entry.name}.${entry.grammar ?? ''}` : ''
}
export const isConfig = (path: string): boolean => CONFIGS.some(([name]) => name.test(baseOf(path)))
export function readConfig(path: string, text: string): FileFacts {
  const config = CONFIGS.find(([name]) => name.test(baseOf(path)))?.[1](text)
  return { ...emptyFacts('config'), ...(config !== undefined && { config }) }
}

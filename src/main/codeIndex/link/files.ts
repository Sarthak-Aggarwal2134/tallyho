// How files that only name each other's parts are linked: Terraform, YAML of Kubernetes and others, Helm, and Bazel.
import { folderOf, join, type Repo, upFrom } from './repo'
import { allOf, type Evaluator, type Found, type Known, type LinkedFile, NONE, type Rules, UNKNOWN } from './values'

const found = (defs: readonly Known[] | undefined, e: Evaluator | undefined): Found => (defs && defs.length > 0 ? allOf(e, defs) : NONE)
const put = <K, V>(map: Map<K, V[]>, key: K, value: V): void => void (map.get(key)?.push(value) ?? map.set(key, [value]))

/** All files of a folder are one module, and a block is known in all of it by its address. */
export function createTerraformRules(repo: Repo, languages: ReadonlySet<string>): Rules {
  const folders = new Map<string, LinkedFile[]>()
  const blocks = new Map<string, Known[]>()
  for (const file of repo.ofLanguages(languages)) {
    const folder = folderOf(file.path)
    put(folders, folder, file)
    for (const d of file.definitions) put(blocks, `${folder}\0${d.raw.name}`, d)
  }
  let evaluator: Evaluator | undefined
  return {
    start: (e) => void (evaluator = e),
    filesOf(file, { from }) {
      if (!/^\.\.?(?:\/|$)/.test(from)) return 'outside'
      const at = join(folderOf(file.path), from)
      return at === undefined ? undefined : folders.get(at)
    },
    free: (file, name) => found(blocks.get(`${folderOf(file.path)}\0${name}`), evaluator),
    exported: (e, files, name) => found(files[0] && blocks.get(`${folderOf(files[0].path)}\0${name}`), e),
    constructors: []
  }
}

export function createYamlRules(repo: Repo, languages: ReadonlySet<string>): Rules {
  const named = new Map<string, Known[]>()
  const pods: Known[] = []
  for (const file of repo.ofLanguages(languages)) {
    for (const d of file.definitions) {
      if (d.raw.owner === undefined) put(named, d.raw.name, d)
      if (d.raw.labels) pods.push(d)
    }
  }
  let evaluator: Evaluator | undefined

  /** The same name stands in many folders of a repo with a folder for each place it runs in: the one that is near is meant. */
  const near = (file: LinkedFile, all: readonly Known[] = []): readonly Known[] => {
    const own = all.filter((d) => d.file === file)
    if (own.length > 0) return own
    const beside = all.filter((d) => folderOf(d.file.path) === folderOf(file.path))
    return beside.length > 0 ? beside : all
  }
  const chartOf = (file: LinkedFile): string | undefined => {
    for (const folder of upFrom(folderOf(file.path))) if (repo.paths.has(folder === '' ? 'Chart.yaml' : `${folder}/Chart.yaml`)) return folder
    return undefined
  }
  const inside = (folder: string, path: string): string => (folder === '' ? path : `${folder}/${path}`)

  return {
    start: (e) => void (evaluator = e),
    filesOf(file, { from }) {
      const at = from.startsWith('/') ? from.slice(1) : join(folderOf(file.path), from)
      if (at === undefined) return 'outside'
      const names = ['', '/kustomization.yaml', '/kustomization.yml', '/Kustomization', '/action.yml', '/action.yaml']
      const target = names.map((name) => repo.files.get(at + name)).find((x) => x !== undefined)
      return target ? [target] : 'outside'
    },
    free(file, name) {
      if (name.startsWith('.Values.')) {
        const chart = chartOf(file)
        const values = chart === undefined ? undefined : (repo.files.get(inside(chart, 'values.yaml')) ?? repo.files.get(inside(chart, 'values.yml')))
        let at: Known | undefined
        for (const key of values ? name.split('.').slice(2) : []) {
          const next = values!.definitions.find((d) => d.raw.name === key && (at === undefined ? d.raw.owner === undefined : d.raw.owner !== undefined && values!.definitions[d.raw.owner] === at))
          if (!next) break
          at = next
        }
        return found(at && [at], evaluator)
      }
      if (name.startsWith('labels ')) {
        const wanted = name.slice(7).split(',')
        const fitting = pods.filter((d) => wanted.every((label) => d.raw.labels!.includes(label)))
        const beside = near(file, fitting)
        // In another folder it can be meant for another place.
        return beside === fitting && !fitting.some((d) => folderOf(d.file.path) === folderOf(file.path)) ? { ...found(fitting, evaluator), state: 'partly' } : found(beside, evaluator)
      }
      const all = named.get(name)
      const chart = file.facts.language === 'helm' ? chartOf(file) : undefined
      const own = chart === undefined ? [] : (all ?? []).filter((d) => chartOf(d.file) === chart)
      return found(own.length > 0 ? own : near(file, all), evaluator)
    },
    exported: () => NONE,
    constructors: []
  }
}

/** Labels: `//pkg:name`, `:name`, `//pkg`, and `@own//…` for this repo by its own name. */
export function createBazelRules(repo: Repo, languages: ReadonlySet<string>): Rules {
  const targets = new Map<string, Known[]>()
  const packages = new Set<string>()
  let own: string | undefined
  for (const file of repo.ofLanguages(languages)) {
    const folder = folderOf(file.path)
    if (/(?:^|\/)BUILD(?:\.bazel)?$/.test(file.path)) packages.add(folder)
    if (/^(?:MODULE\.bazel|WORKSPACE(?:\.bazel)?)$/.test(file.path)) own ??= (file.facts.config as { name?: string } | undefined)?.name
    for (const d of file.definitions) if (d.raw.kind === 'target') put(targets, `${folder}:${d.raw.name}`, d)
  }
  let evaluator: Evaluator | undefined
  const packageOf = (file: LinkedFile): string => {
    for (const folder of upFrom(folderOf(file.path))) if (packages.has(folder)) return folder
    return ''
  }
  /** The package and the name in it; undefined for one of another repo. */
  const parse = (file: LinkedFile, label: string): [string, string] | undefined => {
    const m = /^(?:@{0,2}([\w.~+-]*))?(\/\/([^:]*))?(?::(.*))?$/.exec(label)
    if (!m || (m[1] && m[1] !== own)) return undefined
    const folder = m[2] === undefined ? packageOf(file) : m[3]!.replace(/\/$/, '')
    return [folder, m[4] ?? folder.split('/').at(-1)!]
  }
  const pathOf = ([folder, name]: [string, string]): string => (folder === '' ? name : `${folder}/${name}`)

  return {
    start: (e) => void (evaluator = e),
    filesOf(file, { from }) {
      const label = parse(file, from)
      if (!label) return 'outside'
      const target = targets.has(label.join(':')) ? undefined : repo.files.get(pathOf(label))
      return target ? [target] : 'outside'
    },
    free(file, name) {
      if (!/^[:/@]/.test(name)) return NONE
      const label = parse(file, name)
      return label ? found(targets.get(label.join(':')), evaluator) : NONE
    },
    exported(e, files, name) {
      const [file] = files
      const term = file && Object.hasOwn(file.facts.exports, name) ? file.facts.exports[name]!.value : undefined
      return term ? e.find(term, file!) : UNKNOWN
    },
    constructors: []
  }
}

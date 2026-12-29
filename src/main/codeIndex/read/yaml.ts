// YAML of Kubernetes, Kustomize, GitHub Actions and Compose, told apart by what stands in it; and the templates and values of Helm.
import type { FileFacts, RawDefinition } from '../facts'
import { type FlatTree, kept, type NodeAt, ROOT } from './flatTree'
import { Collector } from './scope'
import { emptyFacts } from '../facts'
import { plainText } from '@shared/sanitize'

/** Under one of these keys stands the name of an object of this kind. */
const NAMES: Record<string, string> = {
  configMapRef: 'ConfigMap',
  configMapKeyRef: 'ConfigMap',
  configMap: 'ConfigMap',
  secretRef: 'Secret',
  secretKeyRef: 'Secret',
  imagePullSecrets: 'Secret',
  secretName: 'Secret',
  serviceAccountName: 'ServiceAccount',
  claimName: 'PersistentVolumeClaim',
  storageClassName: 'StorageClass',
  serviceName: 'Service',
  priorityClassName: 'PriorityClass',
  ingressClassName: 'IngressClass'
}
/** What makes pods has their labels in a template. */
const MAKES_PODS: ReadonlySet<string> = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job', 'CronJob', 'Pod', 'Rollout'])

type Pair = [key: string, value: NodeAt, keyNode: NodeAt]

class Reader extends Collector {
  read(): FileFacts {
    const { t, facts } = this
    for (const d of t.named(ROOT)) {
      if (t.type(d) !== 'document') continue
      const top = this.pairs(d)
      const get = (key: string): NodeAt => top.find(([k]) => k === key)?.[1] ?? 0
      if (get('kind') && (get('apiVersion') || this.scalar(get('kind')) === 'Kustomization')) this.object(d, top)
      else if (get('jobs')) this.workflow(get('jobs'))
      else if (get('runs') && !get('services')) this.steps(this.at(get('runs'), 'steps'))
      else if (get('services')) this.compose(get('services'))
      if (get('resources') || get('bases') || get('components')) this.kustomize(top)
    }
    this.collectErrors()
    return facts
  }

  /** Through what the grammar puts around a value. */
  private inside(n: NodeAt): NodeAt {
    const { t } = this
    let at = n
    while (['document', 'block_node', 'flow_node'].includes(t.type(at))) {
      const next = t.named(at).filter((c) => !['anchor', 'tag', 'alias'].includes(t.type(c)))[0]
      if (!next) return 0
      at = next
    }
    return at
  }
  private pairs(n: NodeAt): Pair[] {
    const { t } = this
    const map = this.inside(n)
    if (t.type(map) !== 'block_mapping' && t.type(map) !== 'flow_mapping') return []
    return t.named(map).filter((c) => t.type(c) === 'block_mapping_pair' || t.type(c) === 'flow_pair').map((p) => [this.scalar(t.field(p, 'key')) ?? '', t.field(p, 'value'), t.field(p, 'key')])
  }
  private items(n: NodeAt): NodeAt[] {
    const { t } = this
    const list = this.inside(n)
    if (t.type(list) === 'flow_sequence') return t.named(list)
    return t.type(list) === 'block_sequence' ? t.named(list).map((i) => t.named(i)[0] ?? 0) : []
  }
  private at(n: NodeAt, ...path: string[]): NodeAt {
    let at = n
    for (const key of path) at = this.pairs(at).find(([k]) => k === key)?.[1] ?? 0
    return at
  }
  private scalar(n: NodeAt): string | undefined {
    const { t } = this
    const at = this.inside(n)
    if (t.type(at) === 'plain_scalar') return t.text(at)
    return /^(?:single|double)_quote_scalar$/.test(t.type(at)) ? t.text(at).slice(1, -1) : undefined
  }

  private name(kind: string, value: NodeAt, by: number | undefined): void {
    const name = this.scalar(value)
    if (name) this.refer('refers', { is: 'free', name: `${kind}/${name}` }, name, value, by)
  }

  private labelsOf(n: NodeAt): string[] {
    return this.pairs(n).flatMap(([key, value]) => {
      const text = this.scalar(value)
      return text === undefined ? [] : [`${key}=${text}`]
    })
  }

  private object(d: NodeAt, top: Pair[]): void {
    const { t, facts } = this
    const get = (key: string): NodeAt => top.find(([k]) => k === key)?.[1] ?? 0
    const kind = this.scalar(get('kind')) ?? ''
    const named = this.at(get('metadata'), 'name')
    const name = this.scalar(named)
    let at: number | undefined
    if (name && kind) {
      const labels = MAKES_PODS.has(kind) ? this.labelsOf(kind === 'Pod' ? this.at(get('metadata'), 'labels') : kind === 'CronJob' ? this.at(get('spec'), 'jobTemplate', 'spec', 'template', 'metadata', 'labels') : this.at(get('spec'), 'template', 'metadata', 'labels')) : []
      at = facts.definitions.length
      facts.definitions.push(objectOf(`${kind}/${name}`, `${kind} ${name}`, t.line(t.start(named)), t.line(t.end(d) - 1), labels))
    }
    const selector = kind === 'Service' ? this.at(get('spec'), 'selector') : kind === 'PodDisruptionBudget' || kind === 'ServiceMonitor' ? this.at(get('spec'), 'selector', 'matchLabels') : 0
    const wanted = selector ? this.labelsOf(selector) : []
    if (wanted.length > 0) this.refer('refers', { is: 'free', name: `labels ${wanted.sort().join(',')}` }, wanted[0]!.split('=')[1]!, selector, at)
    for (const [key, value] of top) if (key !== 'metadata') this.names(key, value, at)
  }

  /** Each place that names another object. */
  private names(key: string, n: NodeAt, by: number | undefined): void {
    const pairs = this.pairs(n)
    const kind = NAMES[key]
    if (pairs.length === 0) {
      const items = this.items(n)
      if (kind && items.length === 0) this.name(kind, n, by)
      for (const i of items) this.names(key, i, by)
      return
    }
    const own = pairs.find(([k]) => k === 'name')?.[1] ?? 0
    const said = this.scalar(pairs.find(([k]) => k === 'kind')?.[1] ?? 0)
    if (own && kind) this.name(kind, own, by)
    // `scaleTargetRef: {kind: Deployment, name: web}`, `roleRef`, and each of `subjects`.
    else if (own && said && (/Refs?$/.test(key) || key === 'subjects')) this.name(said, own, by)
    // The back of an Ingress.
    else if (own && key === 'service') this.name('Service', own, by)
    for (const [k, value] of pairs) if (value) this.names(k, value, by)
  }

  private kustomize(top: Pair[]): void {
    for (const [key, value] of top) {
      if (['resources', 'bases', 'components', 'patchesStrategicMerge', 'crds'].includes(key)) for (const i of this.items(value)) this.path(i)
      else if (key === 'patches') for (const i of this.items(value)) this.path(this.at(i, 'path'))
      else if (key === 'configMapGenerator' || key === 'secretGenerator') {
        for (const i of this.items(value)) {
          const named = this.at(i, 'name')
          const name = this.scalar(named)
          const kind = key.startsWith('config') ? 'ConfigMap' : 'Secret'
          if (name) this.facts.definitions.push(objectOf(`${kind}/${name}`, `${kind} ${name}`, this.t.line(this.t.start(named)), this.t.line(this.t.end(i) - 1), []))
        }
      }
    }
  }
  private path(n: NodeAt): void {
    const path = this.scalar(n)
    if (path && !path.includes('://') && !path.includes('\n')) this.import(path, '*', n)
  }

  private workflow(jobs: NodeAt): void {
    const { t } = this
    const all = this.pairs(jobs)
    const known = new Map(all.map(([name, , key]) => [name, this.define('job', name, t.parent(key), key, undefined, t.end(key))]))
    for (const [name, job] of all) {
      const by = known.get(name)
      const needs = this.at(job, 'needs')
      for (const n of this.items(needs).length > 0 ? this.items(needs) : [needs]) {
        const at = known.get(this.scalar(n) ?? '')
        if (at !== undefined) this.refer('refers', { is: 'def', at }, this.scalar(n)!, n, by)
      }
      this.used(this.at(job, 'uses'))
      this.steps(this.at(job, 'steps'))
    }
  }
  private steps(n: NodeAt): void {
    for (const s of this.items(n)) this.used(this.at(s, 'uses'))
  }
  /** `uses: ./.github/actions/build`, from the root of the repo. */
  private used(n: NodeAt): void {
    const path = n ? this.scalar(n) : undefined
    if (path?.startsWith('./')) this.import(`/${path.slice(2)}`, '*', n)
  }

  private compose(services: NodeAt): void {
    const { t } = this
    const all = this.pairs(services).filter(([, value]) => this.at(value, 'image') || this.at(value, 'build'))
    const known = new Map(all.map(([name, , key]) => [name, this.define('object', `services/${name}`, t.parent(key), key, undefined, t.end(key))]))
    for (const [name, value] of all) {
      const on = this.at(value, 'depends_on')
      const nodes = this.items(on).length > 0 ? this.items(on) : this.pairs(on).map(([, , key]) => key)
      for (const n of nodes) {
        const at = known.get(this.scalar(n) ?? '')
        if (at !== undefined) this.refer('refers', { is: 'def', at }, this.scalar(n)!, n, known.get(name))
      }
    }
  }
}

function objectOf(name: string, signature: string, line: number, end: number, labels: string[]): RawDefinition {
  return { name: plainText(name), kind: 'object', line, end, signature: plainText(signature).slice(0, 200), ...(labels.length > 0 && { labels }) }
}

export const readYaml = (t: FlatTree, language: string): FileFacts => new Reader(t, language).read()

/** The values of a Helm chart: each key by its path, `image.tag`. */
export function readValues(text: string): FileFacts {
  const facts = emptyFacts('values')
  const path: Array<{ indent: number; name: string; at: number }> = []
  let inText = -1
  for (const [i, line] of text.split('\n').entries()) {
    const indent = /^ */.exec(line)![0].length
    if (line.trim() === '' || /^\s*#/.test(line)) continue
    if (inText >= 0 && indent > inText) continue
    inText = -1
    const key = /^ *(['"]?)([\w.-]+)\1\s*:(?:\s|$)(.*)$/.exec(line)
    if (!key) continue
    while (path.length > 0 && path.at(-1)!.indent >= indent) path.pop()
    const owner = path.at(-1)
    const at = facts.definitions.length
    facts.definitions.push({ name: kept(key[2]!), kind: 'input', line: i + 1, end: i + 1, signature: kept(plainText(line).slice(0, 200)), ...(owner && { owner: owner.at }) })
    for (const outer of path) facts.definitions[outer.at]!.end = i + 1
    path.push({ indent, name: key[2]!, at })
    if (/^[|>][-+\d]*\s*(?:#.*)?$/.test(key[3]!)) inText = indent
  }
  return facts
}

/** A template of a Helm chart, as text: no grammar reads YAML with `{{ }}` in it. */
export function readHelm(text: string): FileFacts {
  const facts = emptyFacts('helm')
  const lines = text.split('\n')
  let by: number | undefined
  let depth = 0
  for (const [i, line] of lines.entries()) {
    const place = (at: number, name: string): Pick<FileFacts['references'][number], 'name' | 'line' | 'col'> => ({ name, line: i + 1, col: at + 1 })
    for (const m of line.matchAll(/\{\{-?\s*(define|block|if|range|with|end)\b(?:\s+"([^"]+)")?/g)) {
      if (m[1] === 'define' || m[1] === 'block') {
        by = facts.definitions.length
        depth = 0
        facts.definitions.push({ name: kept(m[2] ?? ''), kind: 'function', line: i + 1, end: lines.length, signature: kept(plainText(m[0]).slice(0, 200)) })
      } else if (m[1] !== 'end') depth++
      else if (depth > 0) depth--
      else if (by !== undefined) {
        facts.definitions[by]!.end = i + 1
        by = undefined
      }
    }
    const own = { by, isQuiet: false }
    for (const m of line.matchAll(/\b(?:include|template)\s+"([^"]+)"/g)) facts.references.push({ kind: 'calls', term: { is: 'free', name: kept(m[1]!) }, ...place(m.index + m[0].length - m[1]!.length - 1, kept(m[1]!)), ...own })
    for (const m of line.matchAll(/(?<![\w)])\$?\.Values((?:\.[A-Za-z_][\w-]*)+)/g)) {
      const path = kept(m[1]!.slice(1))
      facts.references.push({ kind: 'refers', term: { is: 'free', name: `.Values.${path}` }, ...place(m.index, path.split('.').at(-1)!), ...own })
    }
  }
  // Counted on from the last one, and not each time from the top.
  let [at, line] = [0, 1]
  const lineOf = (place: number): number => {
    for (let next = text.indexOf('\n', at); next >= 0 && next < place; next = text.indexOf('\n', at)) {
      line++
      at = next + 1
    }
    return line
  }
  for (const part of text.matchAll(/(?:^|\n---[^\n]*\n)([\s\S]*?)(?=\n---|$)/g)) {
    const kind = /^kind:\s*(\w+)\s*$/m.exec(part[1]!)?.[1]
    const name = /^metadata:[^\n]*\n(?:[ \t][^\n]*\n)*?[ ]{2}name:\s*([\w.-]+)\s*$/m.exec(part[1]!)
    if (!kind || !name) continue
    const own = lineOf(part.index + part[0].length - part[1]!.length + name.index + name[0].trimEnd().length)
    facts.definitions.push(objectOf(`${kind}/${name[1]}`, `${kind} ${name[1]}`, own, own, []))
  }
  return facts
}

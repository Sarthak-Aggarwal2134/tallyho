// Random orders of what a person does in Settings, against a simple model of what must be saved. Main is held until the script lets it
// answer, tells of a save before it answers (as the real one does), and may refuse. SEEDS=4000 for more.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { defaultSettings, type RepoSettings, type Settings } from '@shared/settings'
import { applySettingsPatch, type SettingsPatch } from '@shared/settingsPatch'
import { setApi } from '../../src/renderer/src/api'
import * as save from '../../src/renderer/src/settings/saveField'
import { settingsTold } from '../../src/renderer/src/settings/saveSettings'
import { toForm } from '../../src/renderer/src/settings/settingsForm'
import type { RemovedRepo } from '../../src/renderer/src/settings/whatWaits'
import { useUi } from '../../src/renderer/src/store'

const repo = (path: string): RepoSettings => ({ path, jiraProjectKeys: ['K'], setupCommand: 'old', branchTemplate: '{key}-{title}' })
const start: Settings = { ...defaultSettings, repos: [repo('/a'), repo('/b'), repo('/c')] }

/** Every text that a patch would save. */
const tokensIn = (x: unknown): string[] => (typeof x === 'string' ? [x] : typeof x === 'object' && x !== null ? Object.values(x).flatMap(tokensIn) : [])

/** Small and seeded. */
function rng(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Options {
  /** Whether typing may give the value that is saved. */
  back: boolean
  /** Whether a field of a repo is touched while its removal is on its way. */
  touchGoing: boolean
  /** Whether Save is pressed, or Settings left, while a removal is on its way. */
  saveGoing: boolean
  refuse: boolean
  /** Whether another part of the app changes settings meanwhile. */
  elsewhere: boolean
}

async function run(seed: number, o: Options): Promise<string[]> {
  // Every run ends with nothing on its way, so the modules begin the next one empty.
  useUi.setState(useUi.getInitialState(), true)
  let main = start
  const held: Array<(fail: boolean) => void> = []
  let free = false
  const patch = async (p: SettingsPatch): Promise<Settings> => {
    // At the moment of sending, or one that is saved later would hide it.
    for (const v of tokensIn(p)) if (waitingValues.has(v) && !pressed.has(v)) faults.push(`sent before Save: ${v}`)
    const fail = free ? false : await new Promise<boolean>((r) => held.push(r))
    if (fail) throw new Error('The disk is full')
    main = applySettingsPatch(main, p)
    settingsTold(structuredClone(main))
    return structuredClone(main)
  }
  setApi({ settings: { patch, read: async () => main } } as unknown as TdApi)
  const ui = () => useUi.getState()
  ui().setSettings(start)

  const next = rng(seed)
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 60; i++) await Promise.resolve()
  }
  const form = () => ui().settingsDraft ?? toForm(ui().settings!)

  const log: string[] = []
  const faults: string[] = []
  /** What the person typed last, by place. */
  const typed = new Map<string, string>()
  /** Values of waiting places that were in the form when Save was pressed. */
  const pressed = new Set<string>()
  const waitingValues = new Set<string>()
  const gone = new Set<string>()
  const going = new Set<string>()
  const undone = new Set<string>()
  let undo: { path: string; repo: RemovedRepo } | null = null
  let n = 0
  let idle = start.idleThresholdMin
  let branches = new Map(start.repos.map((r) => [r.path, r.branchTemplate]))

  const valueAt = (place: string): string | undefined => {
    const f = form()
    const [field, path] = place.split(' ') as [string, string | undefined]
    if (path === undefined) return f[field as 'editorCommand' | 'jql' | 'claudeBinary']
    return f.repos.find((r) => r.path === path)?.[field as 'keys' | 'setupCommand' | 'cleanupCommand']
  }
  const write = (place: string, v: string): void => {
    const [field, path] = place.split(' ') as [string, string | undefined]
    if (path === undefined) ui().editSettings({ [field]: v })
    else ui().editSettings({ repos: form().repos.map((r) => (r.path === path ? { ...r, [field]: v } : r)) })
  }
  const placeOf = (place: string) => {
    const [field, path] = place.split(' ') as [string, string | undefined]
    return path === undefined ? { field: field as 'editorCommand' | 'jql' | 'claudeBinary' } : { field: 'repos' as const, part: field, repo: path }
  }
  const savedValue: Record<string, string> = { editorCommand: '', jql: start.jiraJql, keys: 'K', setupCommand: 'old', cleanupCommand: '', claudeBinary: '' }
  const pressSave = (): void => {
    for (const v of [form().jql, form().claudeBinary, ...form().repos.flatMap((r) => [r.setupCommand, r.cleanupCommand])]) pressed.add(v)
    save.settleAll()
    void save.saveWaiting()
  }
  const usable = (): string[] => {
    const paths = form().repos.map((r) => r.path).filter((p) => o.touchGoing || !going.has(p))
    return ['editorCommand', 'jql', 'claudeBinary', ...paths.flatMap((p) => [`keys ${p}`, `setupCommand ${p}`, `cleanupCommand ${p}`])]
  }

  for (let step = 0; step < 25; step++) {
    const op = pick(['type', 'type', 'type', 'leave', 'save', 'page', 'discard', 'remove', 'undo', 'answer', 'answer', 'answer', 'refuse', 'elsewhere'])
    if (op === 'type') {
      const place = pick(usable())
      const field = place.split(' ')[0]!
      const isBack = o.back && next() < 0.3
      const v = isBack ? savedValue[field]! : field === 'editorCommand' ? `@t${++n}` : field === 'keys' ? `T${++n}` : field === 'claudeBinary' ? `/t${++n}` : `t${++n}`
      if (field !== 'editorCommand' && field !== 'keys' && !isBack) waitingValues.add(v)
      write(place, v)
      typed.set(place, v)
      log.push(`type ${place} = ${v}`)
      // Whoever goes on elsewhere leaves the field, and that saves it.
      if ((field === 'editorCommand' || field === 'keys') && next() < 0.8) {
        save.settle(placeOf(place))
        log.push(`leave ${place}`)
      }
    } else if (op === 'leave') {
      const place = pick(usable().filter((p) => p === 'editorCommand' || p.startsWith('keys')))
      save.settle(placeOf(place))
      log.push(`leave ${place}`)
    } else if ((op === 'save' || op === 'page') && going.size > 0 && !o.saveGoing) {
      continue
    } else if (op === 'save') {
      pressSave()
      log.push('Save')
    } else if (op === 'page') {
      save.settleAll()
      log.push('leave Settings')
    } else if (op === 'discard') {
      // Not while something is on its way: what is typed until then is another question.
      if (held.length > 0) continue
      void save.discardWaiting()
      for (const p of [...typed.keys()]) if (p !== 'editorCommand' && !p.startsWith('keys')) typed.delete(p)
      log.push('Discard')
    } else if (op === 'remove') {
      const paths = form().repos.map((r) => r.path).filter((p) => !going.has(p))
      if (paths.length === 0 || going.size > 0) continue
      const path = pick(paths)
      going.add(path)
      log.push(`Remove ${path}`)
      // The press leaves the field at hand first.
      save.settleAll()
      void save.removeRepo(path).then(
        (r) => {
          going.delete(path)
          if (!r) return
          gone.add(path)
          undo = { path, repo: r }
          log.push(`  (${path} is gone)`)
        }
      )
    } else if (op === 'elsewhere') {
      if (!o.elsewhere) continue
      // Another part of the app, or the file by hand: a number that nobody types here, and the branch names of one repo.
      const path = pick(start.repos).path
      idle = 5 + Math.floor(next() * 200)
      main = { ...main, idleThresholdMin: idle, ...(held.length === 0 && { repos: main.repos.map((r) => (r.path === path ? { ...r, branchTemplate: `x${++n}/{key}` } : r)) }) }
      branches = new Map(main.repos.map((r) => [r.path, r.branchTemplate]))
      settingsTold(structuredClone(main))
      log.push(`elsewhere: ${path}, idle ${idle}`)
    } else if (op === 'undo') {
      if (!undo || held.length > 0) continue
      const u: { path: string; repo: RemovedRepo } = undo
      undo = null
      log.push(`Undo ${u.path}`)
      void save.bringBackRepo(u.repo).then(() => void (gone.delete(u.path), undone.add(u.path)))
      // It is asked again until it works: what a refusal does here is not the question.
      await flush()
      held.shift()?.(false)
    } else if (op === 'answer' || (op === 'refuse' && o.refuse)) {
      const answer = held.shift()
      if (!answer) continue
      answer(op === 'refuse')
      log.push(op === 'refuse' ? 'main refuses' : 'main answers')
    }
    await flush()
  }
  free = true
  for (let i = 0; i < 60; i++) {
    held.shift()?.(false)
    await flush()
  }
  log.push('all is answered')

  for (const [place, v] of typed) {
    const path = place.split(' ')[1]
    if (path !== undefined && gone.has(path)) continue
    if (valueAt(place) !== v) faults.push(`lost: ${place} was typed as ${v}, and shows ${valueAt(place)}`)
  }
  for (const path of gone) if (main.repos.some((r) => r.path === path)) faults.push(`came back: ${path}`)
  save.settleAll()
  for (let i = 0; i < 12; i++) await flush()
  const shown = form()
  if ((main.editorCommand ?? '') !== shown.editorCommand) faults.push(`not saved: editorCommand ${shown.editorCommand}`)
  for (const r of shown.repos) {
    const inMain = main.repos.find((x) => x.path === r.path)
    if (inMain?.jiraProjectKeys.join(', ') !== r.keys) faults.push(`not saved: keys ${r.path} ${r.keys}`)
  }
  if (main.idleThresholdMin !== idle) faults.push(`not saved: idle ${idle} of elsewhere`)
  for (const r of main.repos) if (!gone.has(r.path) && !undone.has(r.path) && r.branchTemplate !== branches.get(r.path)) faults.push(`not saved: branch of elsewhere ${r.path}`)
  setApi(null)
  return faults.length > 0 ? [`seed ${seed}`, ...faults, ...log.map((l) => `    ${l}`)] : []
}

/** The shortest failing ones, and how many there are of each kind. */
async function many(o: Options, seeds: number): Promise<{ failed: number; kinds: Record<string, number>; first: string[]; all: string[] }> {
  const kinds: Record<string, number> = {}
  let failed = 0
  let first: string[] = []
  const all: string[] = []
  for (let s = 1; s <= seeds; s++) {
    const r = await run(s, o)
    if (r.length === 0) continue
    failed++
    all.push(`${r[0]}: ${r.filter((l) => /^(sent|lost|came|not saved)/.test(l)).join('; ')}`)
    for (const f of r.filter((l) => /^(sent|lost|came|not saved)/.test(l))) {
      const kind = f.split(':')[0]!
      kinds[kind] = (kinds[kind] ?? 0) + 1
    }
    if (first.length === 0 || r.length < first.length) first = r
  }
  return { failed, kinds, first, all: all.slice(0, 8) }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const SEEDS = Number(process.env['SEEDS'] ?? 400)
describe('random orders in Settings', () => {
  it.each<[string, Options]>([
    ['new values only', { back: false, touchGoing: false, saveGoing: false, refuse: false, elsewhere: false }],
    ['the same, and main refuses at times', { back: false, touchGoing: false, saveGoing: false, refuse: true, elsewhere: false }],
    ['the same, and another part of the app changes settings meanwhile', { back: false, touchGoing: false, saveGoing: false, refuse: true, elsewhere: true }],
    ['also typed back to what is saved', { back: true, touchGoing: false, saveGoing: false, refuse: false, elsewhere: false }],
    ['also Save, or Settings left, while a repo is being removed', { back: false, touchGoing: false, saveGoing: true, refuse: false, elsewhere: false }],
    ['also a field of a repo that is being removed', { back: false, touchGoing: true, saveGoing: false, refuse: false, elsewhere: false }],
    ['all of it together', { back: true, touchGoing: true, saveGoing: true, refuse: true, elsewhere: true }]
  ])('%s', async (_name, o) => {
    const r = await many(o, SEEDS)
    expect(r.failed === 0 ? '' : `${r.failed} of ${SEEDS} ${JSON.stringify(r.kinds)}\n${r.first.join('\n')}\n${r.all.join('\n')}`).toBe('')
  }, 60_000)
})

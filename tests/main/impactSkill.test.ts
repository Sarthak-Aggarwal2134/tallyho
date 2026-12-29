// The skill trace-impact: what it says fits what update_summary takes, and only the plugin of ticket sessions has it.
import { CODE_ASKS, CODE_TOOL } from '@shared/codeTool'
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import { EFFECTS, IDEA_KINDS, STEP_KINDS, SUMMARY_FIELDS, summaryInputSchema, WEIGHED, type ChangeStory, type Idea, type Way } from '@shared/summary'
import { TRACE_SKILL_ID, TRACE_SKILL_MD } from '../../src/main/claude/impactSkill'
import { writeGuardPlugin, writePlugin, writeWatcherPlugin } from '../../src/main/claude/plugin'
import { git } from '../../src/main/git/git'

const [, front = '', body = ''] = TRACE_SKILL_MD.split('---\n')
const wordsIn = (s: string): number => s.split(/\s+/).filter((w) => w !== '').length
const examples = [...body.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]!) as Record<string, unknown>)
const newDir = (): Promise<string> => mkdtemp(join(tmpdir(), 'skill-'))
const FILE = join('skills', 'trace-impact', 'SKILL.md')

/** What update_summary makes of these. */
const parsed = (more: object) => summaryInputSchema.parse({ ...Object.fromEntries(SUMMARY_FIELDS.map((f) => [f, { short: 'x' }])), ...more })
const taken = (entry: unknown): unknown => parsed({ affected: [entry] }).affected?.[0]

/** The sentences of the skill that carry a rule: without any one of them Claude can end at a wrong "safe", at an untrue story, or at a way that nobody weighed. */
const RULES = [
  'Find what relies on the code you changed, look at each place, and report it.',
  'In both cases stop here; a story without scenes still needs its `headline`.',
  'Read the diff, not your memory of it, and list what changed in it: functions, return values, errors, flags, settings, fields, and texts that others match on.',
  'Leave out what teammates merged.',
  'Name both, as the main here is often behind, but leave out one that does not exist.',
  'Where you have the tool `code`, ask it first: `ask` `users` with the name lists who uses it, with the line of each place.',
  'What it lists apart, as named and explained by no link, is one to look at too.',
  '"No use found" does not mean that nothing relies on it.',
  'It is no evidence for `safe`.',
  'Reading the code decides.',
  'Then search, also when you do not have the tool or it fails, for what it cannot see: the name in strings, settings, registrations, tests, docs and scripts, and other services that call this code or read what it writes.',
  'Open each place and compare before and after.',
  'Do it for normal input, and for empty, missing, old and failing input.',
  '- `changes`: something is different there, on purpose or not.',
  '- `safe`: you looked, and it stays the same. Never without evidence.',
  '- `unclear`: you could not check it from here, or you found it and did not look at it.',
  'Say so in `what`: how many you looked at, and what would settle it.',
  'A place of several callers is `safe` only when you looked at all of them.',
  'Send the whole list as `affected` with `update_summary`',
  'Callers that are one thing to the reader are one place.',
  'An empty list means that you looked and found nothing: say in `impact` what you searched for.',
  '- `place`: what it is and does, not the name of a function.',
  '- `what`: what is different there now, or why nothing is.',
  '- `evidence`: how you know, such as a test that ran, a file and line you read, or what you searched for.',
  'Bad, as it names a function and says "safe" without evidence. Look, or say that it is unclear:',
  'Then write `impact` from this list: the risks, and how to roll the change back.',
  'Tell it from the code you read, old and new, with no step that the code does not do.',
  'After a clean-up nobody would: send an empty list, and a headline that says so.',
  '- `side`: `both` for the steps that are the same before and now, which come first; then `before` for how it went on, and `after` for how it goes on now.',
  '`outcome`: `good` or `bad`, only where it ends well or badly.',
  '`file`: the changed file, on each step that it causes.',
  'the one that the code now goes, and the others that are real choices here',
  'Never make one up to fill the list: if there was only one real way, send an empty list.',
  '`isTaken`: true only for the way that the code now goes.',
  '- `weighed`: `working` only if this conversation shows that you considered the way before you decided. Everything else is `afterwards`, also when in doubt.',
  '`con`: why not, as the reason that decides it here and not a general drawback; of the way that was taken, what it costs.',
  'each one that the reader will meet again elsewhere, told by this change, in words for somebody who does not know the code',
  'If nothing needs explaining, send an empty list.'
]

describe('the text of the skill trace-impact', () => {
  it.each(RULES)('says: %s', (rule) => {
    expect(body).toContain(rule)
  })

  it('has nothing that Claude Code would fill in or run when it loads the skill', () => {
    expect(TRACE_SKILL_MD).not.toMatch(/\$ARGUMENTS|\$\{|\$\d|!`|```!/)
  })

  it('has a name and a short description of when to use it, and asks for no permission', () => {
    expect(TRACE_SKILL_MD.startsWith('---\n')).toBe(true)
    expect(front.trim().split('\n').map((l) => l.split(':')[0])).toEqual(['name', 'description'])
    expect(front).toContain('name: trace-impact\n')
    const description = /^description: (.*)$/m.exec(front)?.[1] ?? ''
    expect(description).toMatch(/\bUse it before\b.*\bimpact\b.*\baffected\b.*\bstory\b.*\bways\b.*\bideas\b.*\bagain when code changed\b/)
    // It is in the context of every session.
    expect(wordsIn(description)).toBeLessThanOrEqual(40)
    // YAML would read either as something else than plain words.
    expect(description).not.toMatch(/: | #|[<>]/)
  })

  it('is at most 105 lines, in the seven steps', () => {
    expect(body.trim().split('\n').length).toBeLessThanOrEqual(105)
    expect([...body.matchAll(/^## (\d)\. /gm)].map((m) => m[1])).toEqual(['1', '2', '3', '4', '5', '6', '7'])
  })

  it('names only fields and effects that update_summary knows, and all of them', () => {
    const known = ['place', 'effect', 'what', 'from', 'file', 'line', 'evidence']
    const whole = { place: 'a', effect: 'safe', what: 'b', from: 'c', file: 'd', line: 1, evidence: 'e' }
    expect(Object.keys(whole)).toEqual(known)
    expect(taken(whole)).toEqual(whole)
    const marked = new Set([...body.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!))
    const step = { side: 'both', kind: 'start', text: 'a', say: 'b', outcome: 'good', file: 'c' }
    const story = { headline: 'a', scenes: [{ when: 'b', steps: [step] }] }
    expect(parsed({ story }).story).toEqual(story)
    // Each of these is a value that the schema takes.
    const [sides, outcomes] = [['both', 'before', 'after'], ['good', 'bad']]
    const steps = [...sides.map((side) => ({ ...step, side })), ...outcomes.map((outcome) => ({ ...step, outcome }))]
    for (const s of steps) expect(parsed({ story: { headline: 'a', scenes: [{ when: 'b', steps: [s] }] } }).story?.scenes[0]?.steps).toEqual([s])
    const way = { name: 'a', gist: 'b', isTaken: true, weighed: 'working', pro: 'c', con: 'd', rightWhen: 'e' }
    const idea = { name: 'a', kind: 'twice', what: 'b', deeper: 'c', file: 'd', line: 1 }
    const ways = WEIGHED.map((weighed) => ({ ...way, weighed }))
    const ideas = IDEA_KINDS.map((kind) => ({ ...idea, kind }))
    expect(parsed({ ways, ideas })).toMatchObject({ ways, ideas })
    const all: string[] = [...known, ...EFFECTS, ...Object.keys(step), 'headline', 'scenes', 'when', 'steps', ...sides, ...outcomes, ...STEP_KINDS, ...Object.keys(way), ...WEIGHED, ...Object.keys(idea), ...IDEA_KINDS]
    for (const word of all) expect(marked, word).toContain(word)
    const others = [...marked].filter((w) => !all.includes(w))
    expect(others.sort()).toEqual(['affected', 'ask', 'code', 'git diff <commit>', 'git merge-base HEAD main origin/main', 'git show <commit>:<file>', 'git status --short -uall', 'git symbolic-ref refs/remotes/origin/HEAD', 'ideas', 'impact', 'main', 'story', 'update_summary', 'users', 'ways'])
  })

  it('says how much is taken, in the numbers of fitSummary(), as the schema does', () => {
    const properties = z.toJSONSchema(summaryInputSchema, { io: 'input' }).properties!
    const [ofPlaces, ofStory, ofWays, ofIdeas] = ['affected', 'story', 'ways', 'ideas'].map((f) => JSON.stringify(properties[f]))
    for (const words of [/at most 40 places, `?unclear`? and `?changes`? before `?safe`?, each text at most 300 characters/]) {
      expect(body).toMatch(words)
      expect(ofPlaces).toMatch(words)
    }
    for (const words of [/at most 3 situations/, /at most 4 (steps )?of `?both`?, 4 of `?before`? and 6 of `?after`?/, /headline.*one plain sentence.*at most 120 characters/, /when.*2 to 6 plain words.*at most 60 characters/, /text.*2 to 6 plain words.*at most 60 characters/, /say.*one plain sentence.*at most 160 characters/i]) {
      expect(body).toMatch(words)
      expect(ofStory).toMatch(words)
    }
    const [ofName, ofReason] = [/2 to 6 plain words.*at most 60 characters/, /each longer text (at most|of) 400 characters/i]
    for (const words of [/at most 6 in all/, ofName, /one line.*at most 120 characters/i, ofReason]) {
      expect(body.slice(body.indexOf('## 7.'))).toMatch(words)
      expect(ofWays).toMatch(words)
    }
    for (const words of [/at most 4/, ofName, /two (plain )?sentences/i, ofReason]) {
      expect(body.slice(body.indexOf('`ideas`:'))).toMatch(words)
      expect(ofIdeas).toMatch(words)
    }
  })

  it('the schema has the rules on evidence too: a session without the skill reads only that', () => {
    const { affected, story } = z.toJSONSchema(summaryInputSchema, { io: 'input' }).properties!
    for (const rule of ['safe: you looked, and it stays the same; needs evidence.', 'unclear: you could not check it, or did not look at all of it.', 'Without it, safe is saved as unclear', 'an empty one means that you looked and found nothing']) expect(JSON.stringify(affected)).toContain(rule)
    expect(JSON.stringify(story)).toContain('Only what the code really does. No scenes when nothing works differently')
  })

  it('the schema has the rules on ways and ideas too', () => {
    const { ways, ideas } = z.toJSONSchema(summaryInputSchema, { io: 'input' }).properties!
    for (const rule of ['Never make one up to fill it: with no other real way, send an empty list.', 'working: you considered it before you decided, and this conversation shows it. afterwards: you think of it only now. When in doubt, afterwards.', 'the reason that decides it here, not a general drawback', 'Only the way that the code now goes']) expect(JSON.stringify(ways)).toContain(rule)
    for (const rule of ['that the user will meet again elsewhere', 'told by this change', 'for somebody who does not know the code']) expect(JSON.stringify(ideas)).toContain(rule)
  })

  it('shows a good entry, and a bad one that says "safe" without evidence', () => {
    expect(examples).toHaveLength(4)
    // Nothing is cut or thrown away.
    for (const e of examples.slice(0, 2)) expect(taken(e)).toEqual(e)
    expect(examples[0]).toMatchObject({ effect: 'changes', evidence: expect.any(String) as string, from: expect.any(String) as string })
    expect(examples[1]).toMatchObject({ effect: 'safe' })
    expect(examples[1]).not.toHaveProperty('evidence')
  })

  it('shows a story that keeps its own rules', () => {
    const story = examples[2] as unknown as ChangeStory
    expect(parsed({ story }).story).toEqual(story)
    const steps = story.scenes.flatMap((s) => s.steps)
    // What is the same comes first, then how it went, then how it goes now.
    expect([...new Set(steps.map((s) => s.side))]).toEqual(['both', 'before', 'after'])
    expect(steps.map((s) => s.side)).toEqual(steps.map((s) => s.side).toSorted((a, b) => ['both', 'before', 'after'].indexOf(a) - ['both', 'before', 'after'].indexOf(b)))
    for (const words of [...story.scenes.map((s) => s.when), ...steps.map((s) => s.text)]) {
      expect(wordsIn(words), words).toBeGreaterThanOrEqual(2)
      expect(wordsIn(words), words).toBeLessThanOrEqual(6)
    }
    // In the first tries with the real Claude many steps came without the sentence that is shown while they play.
    expect(steps.filter((s) => (s.say ?? '') === '')).toEqual([])
    expect(body).toMatch(/`say`, on every step: one plain sentence/)
    expect(JSON.stringify(z.toJSONSchema(summaryInputSchema, { io: 'input' }).properties?.['story'])).toContain('On every step: one plain sentence')
    expect(steps.filter((s) => s.file !== undefined).map((s) => s.side)).toEqual(['after'])
    expect(body).toMatch(/no step that the code does not do/i)
    expect(body).toMatch(/clean-up.*empty list/i)
  })

  it('shows ways and an idea, in one call, that keep their own rules', () => {
    const { ways, ideas } = examples[3] as unknown as { ways: Way[]; ideas: Idea[] }
    const idea = ideas[0]!
    expect(parsed({ ways, ideas })).toMatchObject({ ways, ideas })
    expect(ways.filter((w) => w.isTaken)).toHaveLength(1)
    // One of each: what was weighed, and what Claude thinks of only now.
    expect(new Set(ways.filter((w) => !w.isTaken).map((w) => w.weighed))).toEqual(new Set(WEIGHED))
    expect(ways.filter((w) => (w.con ?? '') === '')).toEqual([])
    for (const { name } of [...ways, idea]) {
      expect(wordsIn(name), name).toBeGreaterThanOrEqual(2)
      expect(wordsIn(name), name).toBeLessThanOrEqual(6)
    }
    expect(idea.what.match(/[.](?= |$)/g)).toHaveLength(2)
  })

  it('asks the tool of the app that there is, by a question that it has, and no program of others', () => {
    expect(CODE_TOOL.endsWith('__code')).toBe(true)
    expect(CODE_ASKS).toContain('users')
    expect(TRACE_SKILL_MD).not.toMatch(/--graph|\/Users\//)
  })
})

describe('the git commands of the skill', () => {
  /** The first command in the text that begins so. */
  const command = (start: string): string[] => new RegExp(`\`${start}([^\`]*)\``).exec(body)![0]!.replaceAll('`', '').split(' ').slice(1)

  it('find the own change of a branch where the local main is behind, and every new file', async () => {
    const dir = await newDir()
    const [origin, repo] = [join(dir, 'origin'), join(dir, 'repo')]
    const as = ['-c', 'user.name=Sam Roe', '-c', 'user.email=sam@example.com']
    const commit = async (where: string, file: string, text: string): Promise<void> => {
      await writeFile(join(where, file), text)
      await git(where, ['add', '-A'])
      await git(where, [...as, 'commit', '-q', '-m', file])
    }
    await mkdir(origin)
    await git(origin, ['init', '-q', '-b', 'main'])
    await commit(origin, 'shared.ts', 'old')
    await git(dir, ['clone', '-q', origin, repo])
    await git(repo, ['checkout', '-q', '-b', 'ticket'])
    await commit(repo, 'own.ts', 'x')
    // A teammate's commit is merged into the branch, and the main here never hears of it.
    await commit(origin, 'theirs.ts', 'x')
    await git(repo, ['fetch', '-q'])
    await git(repo, [...as, 'merge', '-q', '-m', 'merge', 'origin/main'])
    await writeFile(join(repo, 'shared.ts'), 'new')
    await mkdir(join(repo, 'fresh'))
    await writeFile(join(repo, 'fresh', 'a.ts'), 'x')

    expect((await git(repo, command('git symbolic-ref'))).trim()).toBe('refs/remotes/origin/main')
    const base = (await git(repo, command('git merge-base'))).trim()
    expect((await git(repo, ['diff', '--name-only', base])).trim().split('\n')).toEqual(['own.ts', 'shared.ts'])
    expect(await git(repo, command('git status'))).toContain('?? fresh/a.ts')
    const show = command('git show').map((w) => w.replace('<commit>', base).replace('<file>', 'shared.ts'))
    expect(await git(repo, show)).toBe('old')
  })
})

describe('where the skill is', () => {
  it('is in the plugin of ticket sessions, under the name the prompt uses', async () => {
    const dir = await newDir()
    await writePlugin(dir, { port: 1 })
    expect(await readFile(join(dir, FILE), 'utf8')).toBe(TRACE_SKILL_MD)
    const manifest = JSON.parse(await readFile(join(dir, '.claude-plugin/plugin.json'), 'utf8')) as { name: string }
    expect(TRACE_SKILL_ID).toBe(`${manifest.name}:trace-impact`)
  })

  it('is written whole while another session starts', async () => {
    const dir = await newDir()
    await writePlugin(dir, { port: 1 })
    const file = join(dir, FILE)
    const before = (await stat(file)).ino
    let isWriting = true
    const seen = new Set<string>()
    const reading = (async () => {
      while (isWriting) seen.add(await readFile(file, 'utf8'))
    })()
    for (let i = 0; i < 40; i++) await Promise.all([writePlugin(dir, { port: i }), writePlugin(dir, { port: i })])
    isWriting = false
    await reading
    expect([...seen]).toEqual([TRACE_SKILL_MD])
    // A write in place keeps the inode, and a starting session could read half a file.
    expect((await stat(file)).ino).not.toBe(before)
    expect((await readdir(dir, { recursive: true })).filter((f) => f.includes('.tmp'))).toEqual([])
  })

  it('is not in the plugin of a check, nor in that of the guard', async () => {
    const [check, guarded, guard] = [await newDir(), await newDir(), await newDir()]
    await writeWatcherPlugin(check, { port: 1 })
    await writeWatcherPlugin(guarded, { port: 1, isGuarded: true })
    await writeGuardPlugin(guard, { port: 1 })
    for (const dir of [check, guarded, guard]) expect(await readdir(dir)).not.toContain('skills')
  })
})

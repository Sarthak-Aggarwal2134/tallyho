import { describe, expect, it } from 'vitest'
import { commitLine, formName, foundLine, keyHint, learnBranches, learnCommits, type BranchForm, type SeenBranch } from '../../src/shared/branchForm'

const PEOPLE = [
  ['mina', 'Mina Vale'],
  ['olaf', 'Olaf Brook'],
  ['tess', 'Tess Quill'],
  ['ravi', 'Ravi Stone']
] as const
const WORDS = ['login', 'retry', 'export', 'cart', 'search', 'banner', 'upload', 'quota', 'digest', 'timer']

/** A small random source with a seed, so that a company is the same in every run. */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Made {
  person: string
  number: number
  words: string[]
}
/** `count` branches of the four people; `name` writes one. */
function team(count: number, name: (m: Made) => string, seed = 1): SeenBranch[] {
  const next = random(seed)
  return Array.from({ length: count }, (_, i) => {
    const [person, author] = PEOPLE[i % PEOPLE.length]!
    const words = [WORDS[Math.floor(next() * WORDS.length)]!, WORDS[Math.floor(next() * WORDS.length)]!]
    return { name: name({ person, number: 1 + Math.floor(next() * 900) + i, words }), who: `${person}@example.test`, author }
  })
}

const NOISE: SeenBranch[] = [
  ...['main', 'develop', 'release/2.4', 'release-7', 'revert-41-retry', 'dependabot/npm/left-pad-2', 'renovate/all', 'gh-pages'].map((name) => ({ name, who: 'olaf@example.test', author: 'Olaf Brook' })),
  { name: 'auto/update-1', who: '49+dependabot[bot]@users.noreply.example.test', author: 'dependabot[bot]' },
  ...['pr-5', 'v2-1', 'utf-8', 'e2e-3-again'].map((name) => ({ name, who: 'tess@example.test', author: 'Tess Quill' }))
]
const mine = (...names: string[]): SeenBranch[] => names.map((name) => ({ name, who: 'ida@example.test', author: 'Ida Fern', mine: true }))

const PLAIN: BranchForm = { key: 'first', folders: [], upper: true, keyJoin: '-', wordJoin: '-', title: true, foreign: 'MR' }

const COMPANIES: { called: string; branches: SeenBranch[]; own?: SeenBranch[]; jira?: string[]; form: Partial<BranchForm> | undefined; name: string | undefined }[] = [
  { called: 'capitals first', branches: team(120, (m) => `MR-${m.number}-${m.words.join('-')}`), form: PLAIN, name: 'MR-12-fix-login' },
  { called: 'small letters', jira: ['MR'], branches: team(60, (m) => `mr-${m.number}-${m.words.join('-')}`), form: { key: 'first', upper: false }, name: 'mr-12-fix-login' },
  { called: 'underscores', branches: team(40, (m) => `OPS2-${m.number}_${m.words.join('_')}`), form: { key: 'first', keyJoin: '_', wordJoin: '_' }, name: 'MR-12_fix_login' },
  { called: 'the key alone', branches: team(30, (m) => `AB-${m.number}`), form: { key: 'first', title: false }, name: 'MR-12' },
  {
    called: 'folders by kind',
    branches: team(200, (m) => `${m.number % 3 === 0 ? 'bugfix' : m.number % 7 === 0 ? 'hotfix' : 'feature'}/SHOP-${m.number}-${m.words[0]}`),
    form: { key: 'first', folders: ['type'], type: 'feature' },
    name: 'feature/MR-12-fix-login'
  },
  { called: 'a folder of the person', branches: team(80, (m) => `${m.person}/MR-${m.number}-${m.words[0]}`), own: mine('ida/try-it', 'ida/MR-4-x'), form: { folders: ['name'], name: 'ida' }, name: 'ida/MR-12-fix-login' },
  { called: 'person, then kind', branches: team(50, (m) => `${m.person}/feat/mr-${m.number}`), own: mine('ida/feat/mr-3'), form: { folders: ['name', 'type'], title: false }, name: 'ida/feat/mr-12' },
  { called: 'a person who has no branch yet', branches: team(50, (m) => `${m.person}/MR-${m.number}-x`), form: undefined, name: undefined },
  { called: 'the key at the end', branches: team(45, (m) => `${m.words.join('-')}-MR-${m.number}`), form: { key: 'last' }, name: 'fix-login-MR-12' },
  { called: 'a fixed word', branches: team(35, (m) => `web/MR-${m.number}-${m.words[0]}`), form: { folders: [{ word: 'web' }] }, name: 'web/MR-12-fix-login' },
  { called: 'no key anywhere', branches: team(300, (m) => m.words.join('-')), form: { key: 'none', folders: [] }, name: 'fix-login' },
  { called: 'half and half', branches: [...team(30, (m) => `MR-${m.number}-x`), ...team(30, (m) => `feature/${m.words.join('-')}`, 2)], form: undefined, name: undefined },
  { called: 'too few', branches: team(9, (m) => `MR-${m.number}-x`), form: undefined, name: undefined },
  { called: 'none at all', branches: [], form: undefined, name: undefined }
]

describe('the form of a team, learnt from the names of its branches', () => {
  it.each(COMPANIES)('$called', ({ branches, own = [], jira, form, name }) => {
    const noise = branches.length >= 30 ? NOISE : []
    const { found } = learnBranches([...branches, ...noise, ...own], jira)
    if (form === undefined) return expect(found).toBeUndefined()
    expect(found!.form).toMatchObject(form)
    expect(formName(found!.form, 'MR-12', 'Fix login')).toBe(name)
  })

  it('takes issues of a number', () => {
    const numbered = learnBranches(team(30, (m) => `${m.number}-${m.words.join('-')}`)).found!.form
    expect(numbered.key).toBe('number')
    expect(formName(numbered, '12', 'Fix login')).toBe('12-fix-login')
    expect(formName(numbered, 'MR-12', 'Fix login')).toBeUndefined()
    const named = learnBranches(team(30, (m) => `issue-${m.number}`)).found!.form
    expect(formName(named, '#12', 'Fix login')).toBe('issue-12')
  })

  it('leaves the place of a key of another tracker empty, and never makes up a number', () => {
    const form = learnBranches(team(30, (m) => `feature/ENG-${m.number}-x`)).found!.form
    expect(formName(form, 'TD-4', 'Fix login')).toBe('feature/fix-login')
    const ofJira = learnBranches(team(30, (m) => `feature/ENG-${m.number}-x`), ['ENG']).found!.form
    expect(formName(ofJira, 'TD-4', 'Fix login')).toBeUndefined()
  })

  it('takes the key of the ticket, never the most frequent one', () => {
    const form = learnBranches(team(30, (m) => `SHOP-${m.number}-x`), ['SHOP', 'MR']).found!.form
    expect(formName(form, 'MR-12', 'Fix login')).toBe('MR-12-fix-login')
  })

  it('counts the user’s own only for their name', () => {
    expect(learnBranches(mine(...Array.from({ length: 20 }, (_, i) => `MR-${i}-x`))).found).toBeUndefined()
  })

  it('reads a random company of a known form back', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const next = random(seed)
      const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
      const form: BranchForm = {
        key: pick(['first', 'last'] as const),
        folders: pick([[], ['type'], [{ word: 'core' }]] as const).slice(),
        upper: next() < 0.5,
        keyJoin: pick(['-', '_'] as const),
        wordJoin: '-',
        title: true,
        foreign: 'ZK'
      }
      if (form.folders[0] === 'type') form.type = pick(['feature', 'feat', 'fix'])
      const branches = team(30 + Math.floor(next() * 270), (m) => formName(form, `ZK-${m.number}`, m.words.join(' '))!, seed)
      expect(learnBranches([...branches, ...NOISE]).found?.form, `seed ${seed}`).toEqual(form)
    }
  })
})

describe('the name of a form', () => {
  const form: BranchForm = { key: 'first', folders: ['type'], type: 'feature', upper: true, keyJoin: '-', wordJoin: '-', title: true }

  it('ends with a whole word when the title is too long, and cuts a word only where there is no other', () => {
    const form: BranchForm = { key: 'first', folders: [], upper: true, keyJoin: '-', wordJoin: '-', title: true }
    expect(formName(form, 'MR-12', 'The refund is lost when the shop that sold the card calls support')).toBe('MR-12-the-refund-is-lost-when-the-shop-that-sold-the-card')
    // Its last word just fits.
    expect(formName(form, 'MR-12', `${'a'.repeat(50)} abc and more`)).toBe(`MR-12-${'a'.repeat(50)}-abc`)
    expect(formName(form, 'MR-12', 'x'.repeat(90))).toBe(`MR-12-${'x'.repeat(54)}`)
  })

  it('is at most 60 characters, and the key is never cut', () => {
    const long = 'word '.repeat(30)
    for (const key of ['first', 'last'] as const) {
      const name = formName({ ...form, key }, 'ABCDEFGHIJ-1234567', long)!
      expect(name.length).toBeLessThanOrEqual(60)
      expect(name).toContain('ABCDEFGHIJ-1234567')
      expect(name).not.toMatch(/--|-$/)
    }
  })

  it('holds nothing that git refuses, whatever the title and the folders say', () => {
    expect(formName(form, 'MR-1', '../.lock ~^:?*[\\ @{ -x- ')).toBe('feature/MR-1-lock-x')
    for (const word of ['..', 'a.lock', '-x', 'a b', 'a/b', 'x'.repeat(31), '$(x)']) expect(formName({ ...form, folders: [{ word }] }, 'MR-1', 'x')).toBeUndefined()
    expect(formName(form, 'MR-1', 'ünïcode 日本')).toMatch(/^feature\/MR-1(-[a-z0-9]+)*$/)
    expect(formName(form, 'not a key', 'x')).toBeUndefined()
  })
})

describe('what is shown of it', () => {
  const l = (match: number, of: number, form: Partial<BranchForm> = {}) => ({ match, of, form: { ...PLAIN, foreign: undefined, ...form } })
  it('says how many, and never less than it has to be', () => {
    expect(foundLine(l(7, 10))).toBe('7 in 10 branches here begin with the Jira key.')
    expect(foundLine(l(51, 100))).toBe('more than half of the branches here begin with the Jira key.')
    expect(foundLine(l(99, 100))).toBe('9 in 10 branches here begin with the Jira key.')
    expect(foundLine(l(10, 10, { key: 'last' }))).toBe('10 in 10 branches here end with the Jira key.')
    expect(foundLine(l(8, 10, { folders: ['name', 'type'] }))).toBe('8 in 10 branches here begin with a name, then the kind of work, then the Jira key.')
    expect(foundLine(l(8, 10, { key: 'none' }))).toBe('8 in 10 branches here have no key in their name.')
  })
})

describe('how commit messages begin', () => {
  const of = (write: (n: number) => string): string[] => Array.from({ length: 20 }, (_, i) => write(i + 1))
  it.each([
    ['bracket', (n: number) => `[MR-${n}] fix the thing`, 'Commit messages in this repo begin like this: [SHOP-4] words.'],
    ['space', (n: number) => `MR-${n} fix the thing`, 'Commit messages in this repo begin like this: SHOP-4 words.'],
    ['colon', (n: number) => `MR-${n}: fix the thing`, 'Commit messages in this repo begin like this: SHOP-4: words.'],
    ['scoped', (n: number) => `fix(MR-${n}): the thing`, 'Commit messages in this repo begin like this: type(SHOP-4): words, with fix, feat or the like as the type.']
  ] as const)('%s', (form, write, line) => {
    expect(learnCommits(of(write))).toBe(form)
    expect(commitLine(form, 'shop-4')).toBe(line)
  })

  it('says nothing for half, for too few, or for a ticket without a key of its own', () => {
    expect(learnCommits([...of((n) => `MR-${n} x`), ...of(() => 'tidy up')])).toBeUndefined()
    expect(learnCommits(['MR-1 x'])).toBeUndefined()
    expect(commitLine('space', 'TD-3')).toBeUndefined()
    expect(commitLine(undefined, 'MR-3')).toBeUndefined()
  })
})

describe('the hint beside the tick for Jira', () => {
  const found = (over: Partial<BranchForm> = {}) => ({ form: { key: 'first' as const, folders: [], upper: true, keyJoin: '-' as const, wordJoin: '-' as const, title: true, ...over }, match: 7, of: 10 })

  it('is the sentence of what was found, where names here hold a Jira key', () => {
    expect(keyHint(found())).toBe('7 in 10 branches here begin with the Jira key.')
    expect(keyHint(found({ key: 'last' }))).toBe('7 in 10 branches here end with the Jira key.')
  })

  it('is nothing without such a key, for another tracker, or where the form is of other repos', () => {
    for (const key of ['none', 'number', 'issue'] as const) expect(keyHint(found({ key }))).toBeUndefined()
    expect(keyHint(found({ foreign: 'MR' }))).toBeUndefined()
    expect(keyHint({ ...found(), fromOthers: true })).toBeUndefined()
  })
})

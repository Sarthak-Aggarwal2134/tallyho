import { describe, expect, it } from 'vitest'
import { cleanPlan, MAX_PLAN_CHARS, MAX_PLAN_LINES, planBlocks, planParts, planWords, quotedTitle } from '@shared/planSteps'
import { cpuMs } from './cpuTime'
import { seeded } from './random'

const ASKED_FOR = `A small script that searches the notes, with a test.

## Steps

1. **Write the search script.** New file \`find-note.sh\`. Ignores case.
   - whole words only
   - \`\`\`
     1. not a step
     \`\`\`
2. **Write the test script**
   Checks three words.

3. **Add the README section**

## Open questions

1. Should it look in folders too?
`
const titles = (plan: string): string[] => planParts(plan).steps.map((s) => `${s.n} ${s.title}`)

describe('the steps of a plan', () => {
  it('the shape that the prompt asks for: the list under "Steps", what stands before it, and the questions after it', () => {
    const p = planParts(ASKED_FOR)
    expect(p.kind).toBe('list')
    expect(titles(ASKED_FOR)).toEqual(['1 Write the search script.', '2 Write the test script', '3 Add the README section'])
    expect(p.before).toContain('searches the notes')
    expect(p.steps[0]!.body).toBe('New file `find-note.sh`. Ignores case.\n- whole words only\n- ```\n  1. not a step\n  ```')
    expect(p.steps[1]!.body).toBe('Checks three words.')
    expect(p.after).toBe('## Open questions\n\n1. Should it look in folders too?')
  })

  it.each<[string, string, string[], string]>([
    ['a list without a heading', 'Goal.\n1) First\n2) Second\n\nThat is all.', ['1 First', '2 Second'], 'list'],
    ['a list that says 1 on every line', '1. First\n1. Second\n1. Third', ['1 First', '2 Second', '3 Third'], 'list'],
    ['a list that goes on after loose text', '## Steps\n1. **A**\n\nLoose words.\n\n2. **B**\n', ['1 A', '2 B'], 'list'],
    ['a list that begins later', '## Steps\n4. Four\n5. Five', ['4 Four', '5 Five'], 'list'],
    ['headings, below a title of the plan', '# Plan\nWhy.\n## Look\ntext\n### Detail\nmore\n## Change\ntext', ['1 Look', '2 Change'], 'headings'],
    ['several lists under several headings', '## Phase A\n1. a\n2. b\n## Phase B\n1. c\n2. d', ['1 Phase A', '2 Phase B'], 'headings'],
    ['"Steps" without a list, but headings', '## Steps\n### One\na\n### Two\nb', ['1 One', '2 Two'], 'headings'],
    ['no steps at all', 'Rename the flag, then run the tests.', [], 'whole'],
    ['numbers and headings in code only', '```\n1. a\n2. b\n# c\n# d\n```', [], 'whole'],
    ['HTML', '1. <b>Bold</b> <script>x()</script>\n2. <!-- a note -->', ['1 <b>Bold</b> <script>x()</script>', '2 <!-- a note -->'], 'list']
  ])('finds them in %s', (_name, plan, steps, kind) => {
    expect(titles(plan)).toEqual(steps)
    expect(planParts(plan).kind).toBe(kind)
  })

  it('loose text between two items belongs to the first of them', () => {
    expect(planParts('## Steps\n1. **A**\n\nLoose words.\n\n2. **B**\n').steps[0]!.body).toBe('Loose words.')
  })

  it('a plan with far too many steps is shown whole', () => {
    const plan = Array.from({ length: 300 }, (_, i) => `${i + 1}. step`).join('\n')
    expect(planParts(plan)).toMatchObject({ kind: 'whole', steps: [], before: plan })
  })

  it('every word of a plan is in one of the parts and is drawn, whatever its shape: nobody approves what they were not shown', () => {
    const pieces = ['# Plan', '## Steps', '### Deep', '1. **Bold** rest', '2. plain', '1. again', '  - point', '   3. inner', '```', '~~~ts', '| a | b |', 'loose', '', '', '    code', '**', '`x', '[a](http://b)', '10. ten', '* star', '1.', '##', '> said']
    for (let seed = 0; seed < 3000; seed++) {
      const random = seeded(seed)
      const plan = Array.from({ length: 1 + Math.floor(random() * 14) }, (_, i) => {
        const piece = pieces[Math.floor(random() * pieces.length)]!
        return piece === '' || /^(```|~~~|\*\*$|1\.$|##$)/.test(piece) ? piece : `${piece} w${i}`
      }).join('\n')
      const p = planParts(cleanPlan(plan).text)
      const drawn = [p.before, ...p.steps.flatMap((s) => [s.title, s.body]), p.after]
        .flatMap((part) => planBlocks(part))
        .flatMap((b) => planWords(b.text).map((w) => w.text))
        .join(' ')
      const words = plan.match(/\bw\d+\b|http:\/\/b|ts\b/g) ?? []
      expect(words.filter((w) => !drawn.includes(w)), `seed ${seed}\n${plan}`).toEqual([])
    }
  })
})

describe('the text of a plan', () => {
  it('loses characters that turn text around or hide it, and says so', () => {
    expect(cleanPlan('1. Delete \u202Egpj.exe\u{E0041}\n\tmore\u200B')).toEqual({ text: '1. Delete gpj.exe\n    more', isCut: false, hadHidden: true })
    expect(cleanPlan('1. Plain').hadHidden).toBe(false)
  })

  it('says so for every character that leaves nothing on screen, and not for an emoji', () => {
    const unseen = [0xad, 0x34f, 0x61c, 0x115f, 0x1160, 0x17b4, 0x180e, 0x200b, 0x200d, 0x200e, 0x2060, 0x2061, 0x2064, 0x206a, 0x2800, 0x3164, 0xfe00, 0xfe0f, 0xfeff, 0xffa0, 0xfff9, 0x1d173, 0xe0001, 0xe0100, 0xe01ef, 0x1b, 0x9b]
    expect(unseen.filter((c) => !cleanPlan(`1. Delete${String.fromCodePoint(c)} it`).hadHidden).map((c) => c.toString(16))).toEqual([])
    // A second sign behind an emoji belongs to nothing.
    expect(cleanPlan('1. Done \u2705\uFE0F\uFE0F').hadHidden).toBe(true)
    for (const plain of ['\u26A0\uFE0F Careful', '1\uFE0F\u20E3 one', '\u{1F468}\u200D\u{1F4BB} me', '\u2764\uFE0F\u200D\u{1F525}', 'caf\u00E9 \u00FCber \u65E5\u672C\u8A9E \uD55C\uAD6D\uC5B4 \u0939\u093F\u0928\u094D\u0926\u0940', 'a\tb\r\nc\u00A0d']) expect(cleanPlan(plain).hadHidden, plain).toBe(false)
  })

  it('is bounded, and what is over it is said', () => {
    expect(cleanPlan('a'.repeat(MAX_PLAN_CHARS))).toMatchObject({ isCut: false })
    const long = cleanPlan('a'.repeat(MAX_PLAN_CHARS + 1))
    expect([long.isCut, long.text.length]).toEqual([true, MAX_PLAN_CHARS])
    const lines = cleanPlan('a\n'.repeat(MAX_PLAN_LINES + 1))
    expect([lines.isCut, lines.text.split('\n').length]).toEqual([true, MAX_PLAN_LINES])
  })

  it('takes no time to read, however it is written', () => {
    const over = (piece: string): string => piece.repeat(MAX_PLAN_CHARS / piece.length)
    for (const plan of [...['**', '`', '1. **a', '# ', '```\n', '**a`', '- ', '* *', '1. a\n'].map(over), `# a${over(' ')}`.slice(0, -9) + 'b', `1. **a**${over(' ')}`.slice(0, -9) + 'b']) {
      expect(cpuMs(() => {
        const p = planParts(cleanPlan(plan).text)
        for (const part of [p.before, ...p.steps.flatMap((s) => [s.title, s.body]), p.after]) for (const b of planBlocks(part)) planWords(b.text)
      }), plan.slice(0, 9)).toBeLessThan(1000)
    }
  })

  it('is headings, points, code and words, and everything else stands there as it was written', () => {
    expect(planBlocks('### Why\nOne\ntwo\n\n- a\n  goes on\n  2. b\n```sh\nrun\n\n# it\n```\n| x | y |\n| - | - |\n<b>no</b> ![p](http://x)')).toEqual([
      { kind: 'heading', text: 'Why' },
      { kind: 'text', text: 'One\ntwo' },
      { kind: 'item', depth: 0, mark: '•', text: 'a\ngoes on' },
      { kind: 'item', depth: 1, mark: '2.', text: 'b' },
      { kind: 'code', text: 'sh\nrun\n\n# it' },
      { kind: 'code', text: '| x | y |\n| - | - |' },
      { kind: 'text', text: '<b>no</b> ![p](http://x)' }
    ])
    expect(planWords('Run **the `test` now** and ** or `')).toEqual([{ text: 'Run ' }, { text: 'the ', isBold: true }, { text: 'test', isCode: true, isBold: true }, { text: ' now', isBold: true }, { text: ' and ** or `' }])
  })

  it("a step's title in a message is one line, cut, and cannot end its quotes", () => {
    expect(quotedTitle('Say "yes" to `all`\nnow\u202E')).toBe(`"Say 'yes' to all now"`)
    expect(quotedTitle('x'.repeat(200))).toHaveLength(82)
  })
})

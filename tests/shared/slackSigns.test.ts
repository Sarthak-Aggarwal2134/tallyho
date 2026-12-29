// The signs for bold, italic and struck through in a message of Slack.
import { describe, expect, it } from 'vitest'
import { readSigns } from '@shared/slackSigns'
import { slackBody, slackParts } from '@shared/slackThread'

/** The words as they are shown, with the look of each run in letters before it: b(old), i(talic), s(truck). */
const read = (raw: string): string =>
  readSigns(slackParts(raw))
    .map((p) => {
      const look = `${p.bold ? 'b' : ''}${p.italic ? 'i' : ''}${p.strike ? 's' : ''}`
      return look === '' ? p.text : `[${look}:${p.text}]`
    })
    .join('')

describe('the signs of Slack', () => {
  it.each([
    ['*bold*', '[b:bold]'],
    ['_italic_', '[i:italic]'],
    ['~struck~', '[s:struck]'],
    ['say *two words* here', 'say [b:two words] here'],
    ['*Today*-2030-01-02', '[b:Today]-2030-01-02'],
    ['*Today*-<!date^1893456000^{date_long}|2030-01-01>', '[b:Today]-2030-01-01'],
    ['*Links:*\n*Owners:*', '[b:Links:]\n[b:Owners:]'],
    ['(*really*), "_yes_"!', '([b:really]), "[i:yes]"!'],
    ['*a* and *b*', '[b:a] and [b:b]'],
    ['*all _of_ it*', '[b:all ][bi:of][b: it]'],
    ['*_both_*', '[bi:both]'],
    ['*app_main_dev failed*', '[b:app_main_dev failed]'],
    ['• *point* one', '• [b:point] one']
  ])('%j reads as %j', (raw, shown) => expect(read(raw)).toBe(shown))

  it('goes around a name, a link and code, and leaves them whole', () => {
    expect(readSigns(slackParts('*see <https://a.test/x_y_z|the doc>* of *<@U1|jo_an_na>*'))).toEqual([
      { kind: 'text', text: 'see ', bold: true },
      { kind: 'link', text: 'the doc', url: 'https://a.test/x_y_z', bold: true },
      { kind: 'text', text: ' of ' },
      { kind: 'mention', text: '@jo_an_na', bold: true }
    ])
    expect(read('*https://a.test/a_b_c*')).toBe('[b:https://a.test/a_b_c]')
    expect(read('`*not here*` and *`npm test`*')).toBe('*not here* and [b:npm test]')
  })

  it('takes the spaces along when one pair fills another, as some apps write', () => {
    expect(read('*_ Hello Jane, there is an update _*')).toBe('[bi:Hello Jane, there is an update]')
  })

  it.each([
    '2 * 3 * 4',
    '2*3*4',
    'a_name_with_parts',
    '__init__ and __all__',
    '**twice**',
    '* a point\n* another',
    '*.ts and *.js',
    '*.ts,*.js',
    'src/*.ts, lib/*.ts',
    'rm ~/one ~/two',
    'about ~5 to ~10',
    '~5-~10',
    '*open and never closed',
    'closed* only',
    '*over\ntwo lines*',
    '_ alone _',
    '* *',
    '**',
    '_id,_name',
    '```*a* _b_```',
    '```\n*a*\n``` *'
  ])('%j stays as typed', (raw) => {
    const typed = slackParts(raw)
    expect(readSigns(typed)).toEqual(typed)
  })

  it('takes away signs alone: every other character is there, in its order', () => {
    const words = ['*', '_', '~', ' ', '\n', 'a', 'Bc', '7', '.', '-', '(', ')', '`', '<@U1|jo>', '<https://a.test/x|doc>', '\u{1F600}', 'é']
    let seed = 7
    const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n
    for (let run = 0; run < 4000; run++) {
      const raw = Array.from({ length: 1 + next(14) }, () => words[next(words.length)]!).join('')
      const parts = slackParts(raw)
      const shown = readSigns(parts)
      const rest = (s: string): string => s.replace(/[*_~\s]/g, '')
      expect(rest(shown.map((p) => p.text).join('')), JSON.stringify(raw)).toBe(rest(parts.map((p) => p.text).join('')))
      const whole = (list: typeof parts): string => JSON.stringify(list.filter((p) => p.kind !== 'text').map(({ kind, text }) => [kind, text]))
      expect(whole(shown), JSON.stringify(raw)).toBe(whole(parts))
      expect(shown.every((p) => p.text !== ''), JSON.stringify(raw)).toBe(true)
    }
  })

  it('is quick with a long text of nothing but signs', () => {
    for (const piece of [' *a', '*', ' _a ~b *c', '*a* ', '*_a_* ']) {
      const parts = slackParts(piece.repeat(60_000))
      const before = process.cpuUsage()
      readSigns(parts)
      const { user } = process.cpuUsage(before)
      expect(user / 1000, piece).toBeLessThan(1500)
    }
  })

  it('a message to read has none of them', () => {
    expect(slackBody('> *Today*-2030-01-02')).toEqual([
      { kind: 'text', text: 'Today', bold: true },
      { kind: 'text', text: '-2030-01-02' }
    ])
  })
})

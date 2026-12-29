import { describe, expect, it } from 'vitest'
import { createPromptWatch, isByUser, type ClaudeNow, type PromptWatch } from '../../src/main/sessions/promptWatch'

const OWN = '/plan Change nothing yet.'
/** Each entry is a write of its own. `told:` is a prompt that Claude Code tells of, `own` a paste of the app, `wait` some seconds. */
function after(entries: string[], claude: ClaudeNow = 'rests'): PromptWatch {
  let now = 0
  let escapeAt = -Infinity
  const w = createPromptWatch(() => now)
  for (const e of entries) {
    if (e === 'wait') now += 10_000
    else if (e === 'own') w.pasted(OWN, true)
    else if (e.startsWith('told:')) w.sent(e.slice(5))
    else {
      const isTwice = e === '\x1b' && now - escapeAt < 500
      escapeAt = e === '\x1b' && !isTwice ? now : -Infinity
      w.keys(e, claude, isTwice)
    }
  }
  return w
}

describe('what the user has typed', () => {
  it.each(['\x1b[I', '\x1b[O', '\x1b[?1;2c', '\x1b[12;1R', '\x1b[<35;10;5M\x1b[<35;11;5M', '\x1b[<32;10;5M', '\x1b[<64;10;5M', '\x1b[<65;10;5M', '\x1b[MC!!', '\x1b[M`!!', '\x1b]11;rgb:0/0/0\x1b\\', '\x1b[?0u', ''])('is not what the terminal sends by itself: %j', (data) => expect(isByUser(data)).toBe(false))
  it.each(['1', '\r', '\x1b', '\x1b[A', '\x1b[B', '\x1bOB', '\t', '\x1b[Z', ' ', '\x03', '\x1b[200~x\x1b[201~', '\x1b[I1'])('is each key, those too that only move in a question: %j', (data) => expect(isByUser(data)).toBe(true))
  // Claude Code's page "Fullscreen rendering": a click on an option of a permission prompt chooses it.
  it.each(['\x1b[<0;10;5M', '\x1b[<0;10;5m', '\x1b[<2;10;5M', '\x1b[<16;10;5M', '\x1b[<128;10;5M', '\x1b[M !!', '\x1b[M#!!', '\x1b[<35;9;5M\x1b[<0;10;5M'])('is a button of the mouse that goes down or up: %j', (data) => {
    expect(isByUser(data)).toBe(true)
    // For the prompt it is no text all the same.
    expect(after([data]).mayHoldText()).toBe(false)
  })
})

describe('whether the prompt is empty for certain', () => {
  it.each<[string, string[], ClaudeNow?]>([
    ['nothing', []],
    ['Enter on nothing', ['\r']],
    ['what the terminal sends by itself', ['\x1b[I', '\x1b[O', '\x1b[?1;2c', '\x1b[12;1R', '\x1b[<0;10;5M', '\x1b]11;rgb:0/0/0\x1b\\', '\x1bP>|xterm\x1b\\', '\x1b[?2026;2$y', '\x1b[?0u']],
    ['a line that was sent', [...'go on', '\r', 'told:go on']],
    ['a file from the list, and then the line was sent', [...'look at @src', '\r', ' please', '\r', 'told:look at @src/a.ts please']],
    ['a line with a new line in it', ['one\\', '\r', 'two', '\r', 'told:one\ntwo']],
    ['one that waited while Claude was at work', ['go on', '\r', 'told:go on'], 'works'],
    ['two that waited and went together', ['one', '\r', 'two', '\r', 'told:one\ntwo'], 'works'],
    ['the request of the app, told of without its command', ['own', '\r', 'told:Change nothing yet.'], 'works'],
    ['one after a change of the mode', ['\x1b[Z', 'go', '\r', 'told:go']],
    ['Ctrl+C', ['go', '\x03']],
    ['Ctrl+C after a file from the list', ['@src', '\r', 'wait', '\x03']],
    ['Escape twice on text', ['go on', '\x1b', '\x1b']],
    ['Escape twice in one', ['go on', '\x1b\x1b']],
    ['keys that answered a question', ['2', '\r', '\x1b[B', '\r', '\x1b'], 'asks']
  ])('yes after %s', (_name, entries, claude) => expect(after(entries, claude).mayHoldText()).toBe(false))

  it.each<[string, string[], ClaudeNow?]>([
    ['a line that nothing was told of', ['go', '\r']],
    ['a prompt that nobody typed', ['@src', '\r', 'told:<task-notification>@src</task-notification>']],
    ['another prompt than the one that was typed', ['look at @src', '\r', 'told:something of a schedule']],
    ['an earlier line that waited, with a file picked since', ['second', '\r', 'look at @src', '\r', 'told:second'], 'works'],
    ['the same words picked behind a line that waited', ['second', '\r', '@src', '\r', 'second', '\r', 'told:second'], 'works'],
    ['a line that was changed with the arrows', ['go', '\x1b[D', 'x', '\r', 'told:gxo']],
    ['what was typed after Enter', ['go', '\r', 'more', 'told:go']],
    ['Ctrl+C at work, which stops Claude and leaves the text', ['go', '\x03'], 'works'],
    ['Ctrl+C right behind Enter, which can bring the line back', ['go', '\r', '\x03']],
    ['Ctrl+C in the search, which gives back what was there', ['go', '\x12', 'x', '\x03']],
    ['Escape twice on nothing, which opens another list', ['\x1b', '\x1b']],
    ['Escape twice with the list of files open, which takes the first', ['see @sr', '\x1b', '\x1b']],
    ['Escape twice at work, which stops Claude', ['go', '\x1b', '\x1b'], 'works'],
    ['two slow presses of Escape', ['go', '\x1b', 'wait', '\x1b']],
    ['Ctrl+S', ['go', '\x13']],
    ['a line that was sent while text was put aside: that comes back', ['go', '\x13', 'on', '\r', 'told:on', 'two', '\r', 'told:two']],
    ['one Backspace on a paste', ['own', '\x7f']],
    ['words typed while a question was open', ['no, rather'], 'asks']
  ])('no after %s', (_name, entries, claude) => expect(after(entries, claude).mayHoldText()).toBe(true))

  it('a doubt is over with the next line that is told of', () => {
    expect(after(['@src', '\r', 'told:else', 'go', '\r', 'told:go']).mayHoldText()).toBe(false)
  })
  it('what was pasted before the question whether to trust the folder went nowhere; later its words are only words', () => {
    const w = after(['own'])
    w.reset()
    expect(w.mayHoldText()).toBe(false)
    const later = after(['go'])
    later.reset()
    expect(later.mayHoldText()).toBe(true)
  })
})

describe('whether the request of the app may stand there', () => {
  it.each<[string, string[], boolean, ClaudeNow?]>([
    ['pasted', ['own'], true],
    ['pasted, and other words behind it', ['own', ' and be brief'], true],
    ['pasted, and sent', ['own', '\r', `told:${OWN}`], false],
    ['sent, but Claude Code has not told of it', ['own', '\r'], true],
    ['cleared', ['own', '\x03'], false],
    ['put aside', ['own', '\x13'], false],
    ['put aside and brought back', ['own', '\x13', '\x13'], true],
    ['sent, and brought back by Escape or Up', ['own', '\r', `told:${OWN}`, '\x1b'], true],
    ['sent, and other words since', ['own', '\r', `told:${OWN}`, 'thanks'], false]
  ])('%s: %s', (_name, entries, may, claude) => expect(after(entries, claude).mayHold(OWN)).toBe(may))
})

// Any keys, against a plain model of Claude Code's prompt as its documents tell of it: whatever is said to be empty is empty there.
describe('random days', () => {
  const SEEDS = Number(process.env['SEEDS'] ?? 400)
  it(`says "empty" only of an empty prompt, and misses no request of the app, on ${SEEDS} days`, () => {
    let empties = 0
    for (let seed = 1; seed <= SEEDS; seed++) {
      let n = seed * 7919
      const next = (k: number): number => (n = (n * 48271) % 2147483647) % k
      let now = 0
      const w = createPromptWatch(() => now)
      let [text, aside, last] = ['', '', '']
      let works = false
      let queue: string[] = []
      const said: string[] = []
      /** The events, which come a moment later. */
      const events: string[] = []
      const send = (words: string): void => {
        works = true
        last = words
        events.push(words.trim())
      }
      const tell = (): void => {
        for (const e of events.splice(0)) w.sent(e)
      }
      const key = (k: string, isTwice = false): void => {
        said.push(JSON.stringify(k))
        w.keys(k, works ? 'works' : 'rests', isTwice)
      }
      const enter = (): void => {
        // No hook takes until somebody has typed the next line.
        tell()
        key('\r')
        if (/(?:^|\s)@\w*$/.test(text)) text = `${text}/a.ts`
        else if (text.endsWith('\\')) text = `${text.slice(0, -1)}\n`
        else if (text.trim() !== '') {
          if (works) queue.push(text)
          else send(text)
          // What was put aside comes back by itself.
          ;[text, aside] = [aside, '']
        }
      }
      for (let step = 0; step < 60; step++) {
        switch (next(13)) {
          case 0:
          case 1:
          case 2:
            for (const c of ['go', 'fix it', ' and', '@src', '\\', '7'][next(6)]!) {
              key(c)
              text += c
            }
            break
          case 3:
          case 4:
            enter()
            break
          case 5:
            key('\x7f')
            // A paste can go as one.
            text = text.endsWith(OWN) && next(2) ? text.slice(0, -OWN.length) : text.slice(0, -1)
            break
          case 6:
            key('\x03')
            if (works) works = false
            else text = ''
            break
          case 7: {
            key('\x1b')
            // Stopped before an answer, the words are back.
            if (works && text === '' && next(2)) text = last
            const isList = /(?:^\/|(?:^|\s)@)\S*$/.test(text)
            works = false
            if (next(2)) {
              key('\x1b', true)
              if (!isList) text = ''
            }
            break
          }
          case 8:
            // After the first one much stays in doubt, so not on every day.
            if (seed % 3) break
            key('\x13')
            if (text !== '') [text, aside] = ['', text]
            else [text, aside] = [aside, '']
            break
          case 9:
            key('\x1b[A')
            if (queue.length > 0) [text, queue] = [[...queue, text].join('\n'), []]
            else if (text === '') text = last
            break
          case 10:
            // The turn ends, and what waited goes, one by one or together.
            works = false
            if (queue.length > 0) {
              const all = next(2) ? queue.splice(0) : queue.splice(0, 1)
              send(all.join('\n'))
            }
            break
          case 11:
            now += 5000
            tell()
            break
          default:
            if (!w.mayHoldText()) {
              empties++
              expect(text, `day ${seed}: ${said.join(' ')}`).toBe('')
              w.pasted(OWN, true)
              said.push('OWN')
              text += OWN
            }
        }
        // An event is there before anything else happens, most of the time.
        if (next(4)) tell()
        if (!w.mayHoldText()) expect(text, `day ${seed}: ${said.join(' ')}`).toBe('')
        if (!w.mayHold(OWN)) expect(text.includes(OWN), `day ${seed}: ${said.join(' ')}`).toBe(false)
      }
    }
    expect(empties).toBeGreaterThan(SEEDS / 2)
  })
})

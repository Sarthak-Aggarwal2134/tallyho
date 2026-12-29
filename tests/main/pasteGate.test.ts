import { describe, expect, it } from 'vitest'
import { createPasteGate, isUserAnswer, readsLikeQuestion, stripAnsi } from '../../src/main/sessions/pasteGate'
import recorded from '../fixtures/terminal/trust-question.json'

const ON = '\x1b[?2004h'
const OFF = '\x1b[?2004l'
const PASTE = '\x1b[200~'
const END = '\x1b[201~'
const TRUST = 'Do you trust this folder?\r\n❯ 1. Yes, proceed\r\n  2. No, exit\r\n'

/** Terminal auto-replies xterm.js may send by itself while the trust dialog is on screen. */
const AUTO_REPLIES: Array<[string, string]> = [
  ['focus in', '\x1b[I'],
  ['focus out', '\x1b[O'],
  ['DA1 reply', '\x1b[?1;2c'],
  ['DA2 reply', '\x1b[>0;276;0c'],
  ['cursor position report', '\x1b[12;1R'],
  ['SGR mouse press', '\x1b[<0;10;5M'],
  ['SGR mouse release', '\x1b[<0;10;5m'],
  ['X10 mouse report', '\x1b[M !!'],
  ['XTVERSION reply (DCS)', '\x1bP>|xterm.js(6.0.0)\x1b\\'],
  ['OSC colour reply', '\x1b]11;rgb:0000/0000/0000\x1b\\'],
  ['APC string', '\x1b_hello\x1b\\'],
  ['SS3 arrow key (application mode)', '\x1bOA'],
  ['two replies in one write', '\x1b[>0;276;0c\x1b[I']
]

describe('isUserAnswer: only what the person typed or pasted counts, not what the terminal sends (I4)', () => {
  it.each(AUTO_REPLIES)('%s is not an answer', (_n, reply) => {
    expect(isUserAnswer(reply)).toBe(false)
  })
  it.each([
    ['Enter', '\r'],
    ['a digit', '1'],
    ['a letter after a focus report', '\x1b[Iy'],
    ['a pasted answer', '\x1b[200~yes\x1b[201~']
  ])('%s is an answer', (_n, keys) => {
    expect(isUserAnswer(keys)).toBe(true)
  })
})

describe('stripAnsi', () => {
  it('keeps only the text people read', () => {
    expect(stripAnsi('\x1b[1;38;5;208mDo you \x1b[0mtrust\x1b]0;title\x07 this\x1bP>|v\x1b\\ folder\x1bOA')).toBe('Do you trust this folder')
  })
})

describe('the question as Claude Code really draws it: the cursor jumps from word to word, and no space is written', () => {
  type Piece = { out?: string; key?: string }
  it.each([
    ['of a repository, as each ticket has one', recorded.worktree as Piece[]],
    ['of a plain folder', recorded.plain as Piece[]]
  ])('%s: shut from the question to Enter, and open for the prompt that follows', (_n, pieces) => {
    const g = createPasteGate()
    const seen: string[] = []
    for (const { out, key } of pieces) {
      if (out !== undefined) g.output(out)
      else {
        // Nothing may be pasted at any moment in which somebody could press a key.
        expect([g.asking(), g.open()]).toEqual([true, false])
        seen.push(`${JSON.stringify(key)} ${g.input(key!)}`)
      }
    }
    expect(seen).toEqual(['"\\u001b[B" false', '"\\r" true'])
    expect([g.asking(), g.open()]).toEqual([false, true])
  })
  it.each(['Trust this repository?', 'Trust this folder?', 'Trust this directory?', 'Trust this repository and your home folder?', 'To trust this folder, first make the window taller', 'Yes, trust every listed worktree', 'No, exit'])('knows "%s", with its spaces and without', (words) => {
    for (const text of [words, words.replaceAll(' ', ''), words.replaceAll(' ', '\x1b[1C')]) {
      const g = createPasteGate()
      g.output(ON + text)
      expect([g.asking(), g.open()], text).toEqual([true, false])
    }
    expect(readsLikeQuestion(words.replace(' ', '\n  '))).toBe(true)
  })
  it.each(['I trust the folder names', 'Entrust these files to me', 'No, exit codes differ from that'.replace('No, exit', 'No exit')])('but not "%s"', (words) => {
    const g = createPasteGate()
    g.output(ON + words)
    expect(g.asking()).toBe(false)
  })
})

describe('the question whether to go on with a long conversation, built from the documents and the texts in the program', () => {
  const TITLE = 'Resume this conversation?'
  const OPTIONS = '❯ Resume from summary (instant, recommended)\r\n  Resuming the full session uses a lot of your usage limits. Resuming from a summary uses less.\r\n  Resume full session as-is\r\n'
  const RULE = '─'.repeat(120)
  /** As the recorded prompt ends each drawing of the screen. */
  const PROMPT = (recorded.plain as Array<{ out?: string }>).slice(-2).map((p) => p.out!)
  const resumed = (...out: string[]): ReturnType<typeof createPasteGate> => {
    const g = createPasteGate({ canAskToResume: true })
    for (const o of [ON, ...out]) g.output(o)
    return g
  }

  it.each([
    ['its title', TITLE],
    ['its two answers', OPTIONS],
    ['all of it, under a line', `${RULE}\r\n${TITLE}\r\n${OPTIONS}enter to confirm · esc to cancel`]
  ])('shuts the gate by %s, with spaces and without', (_n, words) => {
    for (const text of [words, words.replaceAll(' ', ''), words.replaceAll(' ', '\x1b[1C')]) {
      const g = resumed(text)
      // It is no trust question: the words for that one would be wrong.
      expect([g.open(), g.asking()], text).toEqual([false, false])
      expect(g.input('\r')).toBe(true)
      expect(g.open()).toBe(true)
    }
  })

  it('also in pieces, wherever they are cut', () => {
    for (let cut = 1; cut < OPTIONS.length; cut += 7) expect(resumed(OPTIONS.slice(0, cut), OPTIONS.slice(cut)).open(), String(cut)).toBe(false)
  })

  it.each([
    ['one answer alone', 'Resume from summary'],
    ['the other alone', 'Resume full session as-is'],
    ['both far apart', `Resume from summary ${'x'.repeat(400)} Resume full session as-is`],
    ['the title as a statement', 'Resume this conversation later.']
  ])('but not by %s', (_n, words) => expect(resumed(words).open()).toBe(true))

  it.each([
    ['an arrow key', '\x1b[B'],
    ['a letter', 'x'],
    ['Esc', '\x1b'],
    ['a pasted line', `${PASTE}1\r${END}`],
    ['a focus report', '\x1b[I']
  ])('%s does not answer it, whatever is drawn again of it', (_n, keys) => {
    const g = resumed(TITLE + OPTIONS)
    expect(g.input(keys)).toBe(false)
    g.output('\x1b[1D\x1b[4B\r Resume from summary (instant, recommended)\r\n❯ Resume full session as-is')
    expect(g.open()).toBe(false)
  })

  it('a prompt that is drawn after the words shows that nothing asks: they are in the conversation', () => {
    for (const words of [TITLE, OPTIONS]) {
      expect(resumed(words, ...PROMPT).open()).toBe(true)
      // In one piece with much between them, too.
      expect(resumed(words + 'and so on '.repeat(200) + PROMPT.join('')).open()).toBe(true)
      // Drawn again at another size.
      expect(resumed(...PROMPT, words, ...PROMPT).open()).toBe(true)
    }
    // A prompt from before says nothing about a question that comes after it.
    expect(resumed(...PROMPT, TITLE).open()).toBe(false)
  })

  it.each(['❯ Resume\r\n  Start a new conversation', '❯ Start a new conversation', '❯ 1. Resume\r\n  2. Start a new conversation', '❯ Resume full session as-is'])('no lines and marker of the question itself count as a prompt: %s', (answers) => {
    expect(resumed(`${TITLE}\r\n${RULE}\r\n${answers}\r\n`).open()).toBe(false)
    expect(resumed(`${TITLE}\r\n${RULE}\r\n${answers}\r\n${RULE}\r\nenter to confirm`).open()).toBe(false)
  })

  it('after Enter, and once a prompt was sent, the words say nothing any more', () => {
    const answered = resumed(TITLE)
    answered.input('\r')
    const sent = resumed(TITLE)
    sent.sent('go on')
    for (const g of [answered, sent]) {
      expect(g.open()).toBe(true)
      g.output(TITLE + OPTIONS)
      expect(g.open()).toBe(true)
    }
  })

  it('a digit answers it, but drawn again it waits again: its answers may have no numbers', () => {
    const g = resumed(TITLE)
    expect(g.input('1')).toBe(true)
    expect(g.open()).toBe(true)
    g.output(TITLE)
    expect(g.open()).toBe(false)
  })

  it('a new conversation has nothing to resume, so there the words are only words', () => {
    const g = createPasteGate()
    g.output(ON + TITLE + OPTIONS)
    expect(g.open()).toBe(true)
  })

  it('Enter at the trust question before it is no answer to it', () => {
    const g = resumed(TRUST)
    g.input('\r')
    g.output(TITLE)
    expect(g.open()).toBe(false)
  })
})

describe('the paste gate (R4, R9, I4)', () => {
  it('opens only while bracketed paste is on', () => {
    const g = createPasteGate()
    expect(g.open()).toBe(false)
    g.output(`> ${ON}`)
    expect(g.open()).toBe(true)
    g.output(OFF)
    expect(g.open()).toBe(false)
  })

  it.each([
    ['?1004;2004h', '', '\x1b[?1004;2004h', true],
    ['?2004;1004h', '', '\x1b[?2004;1004h', true],
    ['?1004;2004l', ON, '\x1b[?1004;2004l', false],
    ['?12004h is not 2004', '', '\x1b[?12004h', false],
    ['?12004l is not 2004', ON, '\x1b[?12004l', true]
  ])('reads combined modes: %s', (_n, before, seq, open) => {
    const g = createPasteGate()
    g.output(before)
    g.output(seq)
    expect(g.open()).toBe(open)
  })

  it('reads a mode switch split across chunks: a split ?2004l closes the gate (the unsafe direction before)', () => {
    const g = createPasteGate()
    g.output(ON)
    for (const cut of [1, 2, 4, 7]) {
      g.output(ON)
      expect(g.open()).toBe(true)
      g.output(`text${OFF.slice(0, cut)}`)
      g.output(`${OFF.slice(cut)}more`)
      expect(g.open()).toBe(false)
    }
  })

  it('reads a combined mode split across chunks', () => {
    const g = createPasteGate()
    g.output('\x1b[?1004;20')
    expect(g.open()).toBe(false)
    g.output('04h')
    expect(g.open()).toBe(true)
  })

  it('holds while the trust dialog waits, and opens after a real answer', () => {
    const g = createPasteGate()
    g.output(`${TRUST}${ON}`)
    expect(g.open()).toBe(false)
    expect(g.input('\r')).toBe(true)
    expect(g.open()).toBe(true)
  })

  it.each(AUTO_REPLIES)('a %s while the dialog waits does not open the gate', (_n, reply) => {
    const g = createPasteGate()
    g.output(`${TRUST}${ON}`)
    expect(g.input(reply)).toBe(false)
    expect(g.open()).toBe(false)
  })

  it.each([
    ['Enter', '\r'],
    ['a digit, as older versions number the options', '2'],
    ['a digit after a focus report', '\x1b[I1'],
    ['a letter and Enter', 'y\r'],
    ['Enter right after a paste', `${PASTE}yes${END}\r`]
  ])('%s answers the trust dialog', (_n, keys) => {
    const g = createPasteGate()
    g.output(`${TRUST}${ON}`)
    expect(g.input(keys)).toBe(true)
    expect(g.asking()).toBe(false)
  })

  it.each([
    ['a letter', 'x'],
    ['a space', ' '],
    ['an arrow key', '\x1b[B'],
    ['Esc', '\x1b'],
    ['Ctrl+C', '\x03'],
    ['a pasted word', `${PASTE}yes${END}`],
    ['a pasted digit', `${PASTE}1${END}`],
    ['a paste with line breaks', `${PASTE}one\r2\rthree\r${END}`]
  ])('%s does not: the dialog still waits', (_n, keys) => {
    const g = createPasteGate()
    g.output(`${TRUST}${ON}`)
    expect(g.input(keys)).toBe(false)
    // Part of a screen drawn again, without the words.
    g.output('\x1b[2K  2. No, exit')
    expect(g.asking()).toBe(true)
    expect(g.open()).toBe(false)
  })

  it('nor does a paste that arrives in two pieces, wherever it is cut', () => {
    const paste = `${PASTE}1\r${END}`
    for (let cut = 1; cut < paste.length; cut++) {
      const g = createPasteGate()
      g.output(`${TRUST}${ON}`)
      expect(g.input(paste.slice(0, cut)), `before ${cut}`).toBe(false)
      expect(g.input(paste.slice(cut)), `after ${cut}`).toBe(false)
      expect(g.pasting()).toBe(false)
      expect(g.input('\r')).toBe(true)
    }
  })

  it('nor what was typed before it came up', () => {
    const g = createPasteGate()
    g.output(ON)
    g.input('1')
    g.output(TRUST)
    expect(g.input('x')).toBe(false)
    expect(g.open()).toBe(false)
  })

  it('finds the trust text when a colour escape inside it is split across chunks', () => {
    const g = createPasteGate()
    g.output(`${ON}Do you trust\x1b[3`)
    g.output('8;5;1m this folder?')
    expect(g.open()).toBe(false)
  })

  it('finds the trust text split across chunks', () => {
    const g = createPasteGate()
    g.output(`${ON}Do you tru`)
    g.output('st this fol')
    g.output('der?')
    expect(g.open()).toBe(false)
  })

  it('keeps watching after an answer: a redrawn trust dialog waits for the user again', () => {
    const g = createPasteGate()
    g.output(`${TRUST}${ON}`)
    g.input('2')
    expect(g.open()).toBe(true)
    g.output(`\x1b[2J\x1b[H${TRUST}`)
    expect(g.open()).toBe(false)
    expect(g.input('\x1b[I')).toBe(false)
    expect(g.open()).toBe(false)
    expect(g.input('\r')).toBe(true)
    expect(g.open()).toBe(true)
  })

  it('typing with no dialog waiting is not an answer to anything', () => {
    const g = createPasteGate()
    g.output(ON)
    expect(g.input('hello')).toBe(false)
    expect(g.open()).toBe(true)
  })
})

describe('whether the prompt may hold text: a command behind it would be a part of that text', () => {
  /** What the prompt may hold after these keys, each a write of its own; `APP` is a paste of the app. */
  const APP = Symbol('app')
  const after = (...keys: Array<string | typeof APP>): boolean => {
    const g = createPasteGate()
    g.output(ON)
    for (const k of keys) if (k === APP) g.filled('a draft')
      else g.input(k)
    return g.mayHoldText()
  }

  it.each<[string, Array<string | typeof APP>]>([
    ['what the app has pasted', [APP]],
    ['a word', ['h', 'i']],
    ['a paste of the user, with the line ends in it', [`${PASTE}one\rtwo${END}`]],
    ['a paste in pieces', [`${PASTE}one\r`, `two\r${END}`]],
    ['what was typed after a line was sent', ['hi\r', 'more']],
    ['more letters than were taken back', ['a', 'b', 'c', '\x7f']],
    ['a number that goes on', ['2', ' things']],
    ['one lone digit', ['2']],
    ['Enter behind a backslash, which only begins a new line', ['one\\\r']],
    ['the same, key by key', ['a', '\\', '\r']],
    ['text that was put aside and brought back', ['hi', '\x13', '\x13']]
  ])('yes after %s', (_name, keys) => expect(after(...keys)).toBe(true))

  it.each<[string, Array<string | typeof APP>]>([
    ['nothing', []],
    ['Enter', [APP, '\r']],
    ['Ctrl+C', ['hi', '\x03']],
    ['Ctrl+U', ['hi', '\x15']],
    ['Ctrl+S, which puts it aside', [APP, '\x13']],
    ['Ctrl+S with nothing there', ['\x13']],
    ['Escape twice', ['hi', '\x1b', '\x1b']],
    ['as many Backspaces as letters', ['h', 'i', '\x7f', '\x7f\x7f']],
    ['one Backspace after a paste, which can stand there as one piece', [APP, '\x7f']],
    ['a word taken back at once', ['hello', '\x1b\x7f']],
    ['the arrow keys', ['\x1b[A', '\x1bOB']],
    ...AUTO_REPLIES.map(([name, reply]): [string, string[]] => [name, [reply]])
  ])('no after %s', (_name, keys) => expect(after(...keys)).toBe(false))

  it('one Escape is no two, with a key between them', () => expect(after('hi', '\x1b', 'a', '\x1b')).toBe(true))

  it.each([[300, false], [60_000, true]])('two Escapes with %i ms between them: %s', (ms, holds) => {
    let now = 0
    const g = createPasteGate({ now: () => now })
    g.output(ON)
    for (const key of ['abc', '\x1b']) g.input(key)
    now = ms
    g.input('\x1b')
    expect(g.mayHoldText()).toBe(holds)
  })

  it('a digit that chose an answer of a question is none', () => {
    const g = createPasteGate()
    g.output(ON)
    g.input('1', 'asks')
    expect(g.mayHoldText()).toBe(false)
  })

  it('a prompt that was sent takes nothing away of what was typed after Enter: it may have waited in a queue', () => {
    const g = createPasteGate()
    g.output(ON)
    for (const key of ['second', '\r', 'and then this']) g.input(key)
    g.sent('second')
    expect(g.mayHoldText()).toBe(true)
  })

  it('keys at the trust question are its answer, and what was pasted before it went nowhere', () => {
    const g = createPasteGate()
    g.output(ON)
    g.filled('a draft')
    g.output(TRUST)
    g.input('yes')
    g.input('\r')
    expect(g.mayHoldText()).toBe(false)
  })
})

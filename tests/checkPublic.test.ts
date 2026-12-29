// The look for what must not go out sees each kind of thing it is there for, and lets the invented fixtures be.
// Every bad value here is put together at run time, so that this file is not a hit itself.
import { describe, expect, it } from 'vitest'
import { deflateSync } from 'node:zlib'
import { ALLOWED, look, parseWords } from '../scripts/check-public.mjs'

const rules = (path: string, text: string | Buffer, words: string[] = []): string[] => look(path, Buffer.from(text), words).map((h) => h.rule)

const chunk = (type: string, data: Buffer): Buffer => {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  return Buffer.concat([head, data, Buffer.alloc(4)])
}
const png = (...chunks: Buffer[]): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...chunks])
const webp = (type: string, data: Buffer): Buffer => {
  const head = Buffer.alloc(8)
  head.write(type, 0, 'latin1')
  head.writeUInt32LE(data.length, 4)
  const size = Buffer.alloc(4)
  size.writeUInt32LE(12 + data.length, 0)
  return Buffer.concat([Buffer.from('RIFF'), size, Buffer.from('WEBP'), head, data, Buffer.alloc(data.length % 2)])
}

const x = (n: number): string => 'Ab1'.repeat(n)

describe('the look for what must not go out', () => {
  it('knows keys and tokens by their forms', () => {
    const keys = [
      'sk-' + 'ant-api03-' + x(10),
      'gh' + 'p_' + x(12),
      'github' + '_pat_' + x(12),
      'xo' + 'xb-1234567890-' + x(5),
      'AK' + 'IA' + 'ABCDEFGHIJKLMNOP',
      'AI' + 'za' + x(12),
      'ATA' + 'TT3x' + x(10),
      '-----BEGIN ' + 'RSA PRIVATE KEY-----',
      'ey' + 'J' + x(8) + '.ey' + 'J' + x(8) + '.' + x(8),
      'https://hooks.slack.com/services/' + 'T0AAAAAAA/B0BBBBBBB/' + x(8)
    ]
    for (const key of keys) expect(rules('a.ts', `const k = '${key}'`), key).toContain('key')
    expect(rules('a.ts', "const task = 'ask-me-anything-about-the-task-list'")).toEqual([])
  })

  it('knows a mail address, but not an invented one', () => {
    expect(rules('a.ts', 'from: ' + 'jo' + '@' + 'some-firm.io')).toEqual(['mail'])
    for (const fine of ['a@example.com', 'a@b.test', 'a@evil.example', 'x@unq.gbl.spaces', '1+a@users.noreply.github.com', 'noreply@anthropic.com', 'vite@8.4.4', '"\\n@pytest.fixture"', 'https://me:secret@x.some-firm.io/a', 'https://user@wiki.some-firm.io'])
      expect(rules('a.ts', fine), fine).toEqual([])
  })

  it('knows the path of a home folder, but not an invented one', () => {
    expect(rules('a.md', 'see /Us' + 'ers/jo.smith/code')).toEqual(['home'])
    expect(rules('a.md', 'see /ho' + 'me/jsmith/code')).toEqual(['home'])
    expect(rules('a.md', '/Users/jane/code /home/a/x /Users/<name>/y')).toEqual([])
  })

  it('knows a private address and an internal host, and a tenant that is not invented', () => {
    expect(rules('a.ts', 'http://10.' + '1.2.3:8080')).toEqual(['host'])
    expect(rules('a.ts', 'http://192.' + '168.0.7')).toEqual(['host'])
    expect(rules('a.ts', 'https://wiki.' + 'corp/page')).toEqual(['host'])
    expect(rules('a.ts', 'https://somefirm.' + 'atlassian.net/browse/A-1')).toEqual(['host'])
    expect(rules('a.ts', 'https://team.atlassian.net http://127.0.0.1:3 https://x.slack.com settings.local.json')).toEqual([])
  })

  it('takes a lockfile that names another registry than the public one', () => {
    expect(rules('package-lock.json', '"resolved": "https://npm.some' + 'firm.com/zod.tgz"')).toContain('registry')
    expect(rules('package-lock.json', '"resolved": "https://registry.npmjs.org/zod/-/zod-4.tgz"')).toEqual([])
  })

  it('knows a file that holds secrets by its name', () => {
    expect(rules('.env', 'A=1')).toEqual(['file'])
    expect(rules('certs/me.p12', 'x')).toEqual(['file'])
    expect(rules('src/env.ts', 'x')).toEqual([])
  })

  it("looks for the caller's own words, in the text and in the name of a file, in any case", () => {
    const words = parseWords('# people\nZanzibar\n\n  Blue Firm  \n')
    expect(words).toEqual(['Zanzibar', 'Blue Firm'])
    const hits = look('docs/zanzibar.md', Buffer.from('one\nat BLUE FIRM today'), words)
    expect(hits.map((h) => [h.rule, h.line])).toEqual([
      ['word', 0],
      ['word', 2]
    ])
  })

  it('looks into what is not text', () => {
    expect(rules('a.wasm', Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from('/Us' + 'ers/jo.smith/build/x.c')]))).toEqual(['home'])
    expect(rules('a.bin', Buffer.from('\0\0Zanzibar\0'), ['zanzibar'])).toEqual(['word'])
  })

  it('takes a picture that says something of itself', () => {
    expect(rules('a.png', png(chunk('IHDR', Buffer.alloc(13)), chunk('eXIf', Buffer.from('MM')), chunk('IEND', Buffer.alloc(0))))).toEqual(['picture'])
    expect(rules('a.png', png(chunk('tEXt', Buffer.from('Author\0Jo'))))).toEqual(['picture'])
    expect(rules('a.webp', webp('EXIF', Buffer.from('MM\0*')))).toEqual(['picture'])
    expect(rules('a.webp', webp('XMP ', Buffer.from('<x/>')))).toEqual(['picture'])
    expect(rules('a.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0, 0xff, 0xda]))).toEqual(['picture'])
    expect(rules('a.svg', '<svg><metadata>Jo</metadata></svg>')).toEqual(['picture'])
    expect(rules('a.png', png(chunk('IHDR', Buffer.alloc(13)), chunk('IDAT', Buffer.from('x')), chunk('IEND', Buffer.alloc(0))))).toEqual([])
    expect(rules('a.webp', webp('VP8 ', Buffer.alloc(10)))).toEqual([])
    expect(rules('a.svg', '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>')).toEqual([])
  })

  it('reads the words in the text of a picture, also when it is packed', () => {
    const data = Buffer.concat([Buffer.from('Comment\0\0'), deflateSync(Buffer.from('by Zanzibar'))])
    expect(rules('a.png', png(chunk('zTXt', data)), ['zanzibar'])).toContain('word')
  })

  it('says for each thing that it lets be why', () => {
    for (const one of ALLOWED) expect(one.why.length, one.path).toBeGreaterThan(10)
  })
})

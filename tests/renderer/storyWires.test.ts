// "How it connects" and "All cases" without a window: what goes over each line and what of it is another one now, where the arrows run, and in which of the
// three parts a case stands.
import { describe, expect, it } from 'vitest'
import type { BoardNeighbour, BoardService } from '@shared/board'
import { casesOf, whenOf } from '../../src/renderer/src/dashboard/board/story/caseParts'
import { wireLines, wiresOf } from '../../src/renderer/src/dashboard/board/story/wires'

const peer = (over: Partial<BoardNeighbour> = {}): BoardNeighbour => ({ name: 'Store', kind: 'store', in: [], out: [], wrong: [], ...over })
const service = (over: Partial<BoardService>): BoardService => ({ name: 'Export', kind: 'service', before: [], now: [], facts: [], calledBy: [], calls: [], ...over })
const of = (n: BoardNeighbour, isCaller = false): ReturnType<typeof wiresOf>['calls'][number] => (isCaller ? wiresOf(service({ calledBy: [n] })).callers : wiresOf(service({ calls: [n] })).calls)[0]!

describe('what goes over a line', () => {
  it('has first what failed, then what is another one now, and then what is the same, with the old value beside it', () => {
    const { ways } = of(peer({ in: [{ name: 'a', before: '1', now: '1' }, { name: 'b', now: '2' }, { name: 'c', before: '', now: '3', fails: true }], out: [{ name: 'd', before: '4', now: '4' }] }))
    expect(ways).toEqual([
      { id: 'r0-in', way: 'in', isChanged: true, rows: [{ name: 'c', now: '3', was: '(empty)', fails: true, isChanged: true }, { name: 'b', now: '2', isChanged: true }, { name: 'a', now: '1' }] },
      { id: 'r0-out', way: 'out', isChanged: false, rows: [{ name: 'd', now: '4' }] }
    ])
  })

  it('has the call itself when that was another one, and a value that is gone only as it was', () => {
    const { ways } = of(peer({ how: 'put(b)', howBefore: 'put(a)', out: [{ name: 'd', before: '4' }] }))
    expect(ways.map((w) => w.rows)).toEqual([[{ name: 'the call', now: 'put(b)', was: 'put(a)', isChanged: true }], [{ name: 'd', was: '4', isChanged: true }]])
  })

  it('has no hidden characters and no line breaks of others, and an example that is missing is no change', () => {
    expect(of(peer({ in: [{ name: 'a\u202Eb', type: 'te\nxt', now: 'x\u202Ey', before: 'x\u202Ey' }, { name: 'c' }] })).ways[0]!.rows.map((r) => [r.name, r.type, r.now, r.isChanged])).toEqual([['ab', 'te xt', 'xy', undefined], ['c', undefined, undefined, undefined]])
  })

  it('is one arrow for each way that something goes, and one from who calls when nobody said what', () => {
    const ways = (n: BoardNeighbour): string[] => of(n).ways.map((w) => w.way)
    expect([ways(peer()), ways(peer({ out: [{ name: 'a', now: '1' }] })), ways(peer({ in: [{ name: 'a', now: '1' }] }))]).toEqual([['in'], ['out'], ['in']])
    // The whole line is new or gone: that says so for all of it.
    expect([of(peer({ mark: 'new' })).ways[0]!.isChanged, of(peer({ mark: 'gone' })).ways[0]!.isChanged, of(peer()).ways[0]!.isChanged]).toEqual([true, true, false])
  })

  it('has a verb that fits what it is and what goes there', () => {
    const value = [{ name: 'a', now: '1' }]
    const verb = (over: Partial<BoardNeighbour>, isCaller = false): string => of(peer(over), isCaller).verb
    expect([verb({ in: value }), verb({ out: value }), verb({ in: value, out: value }), verb({ kind: 'log' }), verb({ kind: 'queue', in: value }), verb({ kind: 'queue', out: value }), verb({ kind: 'person' }), verb({ kind: 'model' }), verb({ kind: 'outside' })]).toEqual(['Writes to', 'Reads from', 'Asks', 'Writes to', 'Puts into', 'Takes from', 'Tells', 'Asks', 'Calls'])
    expect([verb({ kind: 'clock' }, true), verb({ kind: 'person' }, true), verb({ kind: 'service' }, true), verb({ kind: 'service', mark: 'gone' }, true)]).toEqual(['Starts it', 'Uses it', 'Calls it', 'Calls it'])
  })
})

describe('the arrows', () => {
  const main = { left: 400, top: 100, width: 200, height: 200 }
  it('run behind what goes over them, to whoever gets it', () => {
    const [sent, back] = wireLines(main, [
      { id: 'r0-in', side: 'right', to: 'peer', card: { left: 900, top: 100, width: 100, height: 100 }, note: { left: 700, top: 100, width: 100, height: 40 } },
      { id: 'r0-out', side: 'right', to: 'main', card: { left: 900, top: 100, width: 100, height: 100 }, note: { left: 700, top: 150, width: 100, height: 40 } }
    ])
    expect(sent!.d).toBe('M604 140C652 140 652 120 700 120M800 120L896 120')
    expect(sent!.tip).toBe('M887 114L896 120L887 126')
    // It begins at the card, and its end is at the box in the middle.
    expect([back!.d, back!.tip]).toEqual(['M604 260C652 260 652 170 700 170M800 170L896 170', 'M613 254L604 260L613 266'])
  })

  it('come from the left too, go straight on without words, and never beside their card', () => {
    const [one] = wireLines(main, [{ id: 'l0-in', side: 'left', to: 'main', card: { left: 0, top: 180, width: 100, height: 40 }, note: null }])
    expect([one!.d, one!.tip]).toEqual(['M396 200L104 200', 'M387 194L396 200L387 206'])
    const [low] = wireLines(main, [{ id: 'l0-in', side: 'left', to: 'main', card: { left: 0, top: 180, width: 100, height: 40 }, note: { left: 200, top: 300, width: 100, height: 40 } }])
    expect(low!.d).toBe('M396 200C348 200 348 320 300 320M200 320C152 320 152 212 104 212')
    expect(wireLines({ ...main, width: 0 }, [])).toEqual([])
  })
})

describe('the cases', () => {
  it('stand in three parts: another one now, what can go wrong now, and as before, each only when it has one', () => {
    const cases = [{ when: 'a', before: 'x' }, { when: 'b', before: 'x', now: 'y' }, { when: 'c', now: 'z', isRisk: true as const }, { when: 'd', before: 'x', now: ' x ' }]
    expect(casesOf(cases).map((p) => [p.title, p.rows.map((r) => r.at)])).toEqual([['Different now', [1]], ['Can go wrong now', [2]], ['The same as before', [0, 3]]])
    expect(casesOf([cases[0]!]).map((p) => p.title)).toEqual(['The same as before'])
    expect(casesOf([])).toEqual([])
  })

  it('begin with who they are about, once', () => {
    expect([whenOf('fails once', 'The storage'), whenOf('The storage fails once', undefined), whenOf('A guest books', undefined)]).toEqual(['When the storage fails once', 'The storage fails once', 'A guest books'])
  })
})

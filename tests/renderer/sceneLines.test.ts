import { describe, expect, it } from 'vitest'
import { formOf, placeLine, reachable, stepLine, type Box, type StepBox } from '../../src/renderer/src/dashboard/change/sceneLines'

const box = (left: number, top: number, width = 60, height = 60): Box => ({ left, top, width, height })
const step = (left: number, top: number, words = 20): StepBox => ({ ball: box(left, top), whole: box(left - 40, top, 140, 60 + words) })

describe('the lines of a scene', () => {
  it('lying, go straight in a row and bend to the other one, and touch no circle', () => {
    expect(stepLine(step(0, 0), step(200, 0), true)).toBe('M66 30L194 30')
    expect(stepLine(step(0, 100), step(200, 0), true)).toBe('M66 130C130 130 130 30 194 30')
  })

  it('standing, begin below the words, however many lines those have', () => {
    expect(stepLine(step(100, 0, 60), step(100, 200), false)).toBe('M130 126L130 194')
    expect(stepLine(step(100, 0), step(0, 200), false)).toBe('M130 86C130 140 30 140 30 194')
  })

  it('to a place go down past the words of the other steps before they turn', () => {
    expect(placeLine(step(0, 0), box(300, 220, 100, 50), 180)).toBe('M30 86L30 180C30 200 350 200 350 220')
  })

  it('reach only the first row of cards, as the others lie behind it', () => {
    expect(reachable([])).toBe(0)
    expect(reachable([box(0, 300), box(100, 300)])).toBe(2)
    expect(reachable([box(0, 300), box(100, 300), box(0, 400), box(100, 400)])).toBe(2)
  })

  it('lie where each step has room, small where the page is low or the steps are many, and else stand', () => {
    const forms = (isLow: boolean): string[] => [[900, 5], [800, 3], [900, 7], [1056, 10], [900, 10], [470, 3]].map(([width, columns]) => formOf(width!, columns!, isLow))
    expect(forms(false)).toEqual(['lying', 'standing', 'small', 'small', 'standing', 'standing'])
    expect(forms(true)).toEqual(['small', 'small', 'small', 'small', 'standing', 'standing'])
    // Not measured yet.
    expect(formOf(0, 4, true)).toBe('standing')
  })
})

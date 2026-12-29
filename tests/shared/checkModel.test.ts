import { describe, expect, it } from 'vitest'
import { besideChecks, isSmall, ofChecks } from '@shared/checkModel'

describe('the model of a check', () => {
  it.each(['haiku', 'claude-haiku-5-5', 'Haiku', 'us.anthropic.claude-haiku-4-5-v1:0'])('%s is the small one, and has the effort that it was tried with', (model) => {
    expect(isSmall(model)).toBe(true)
    expect(ofChecks(model)).toEqual({ model, effort: 'medium' })
  })

  it('any other one that the user has picked keeps his own effort, and none stays the default of his Claude Code', () => {
    expect(ofChecks('opus')).toEqual({ model: 'opus' })
    expect(ofChecks(undefined)).toEqual({})
    expect([undefined, '', 'opus', 'sonnet', 'myhaikus'].map(isSmall)).toEqual([false, false, false, false, false])
  })

  it('whatever else takes the model of the checks has Sonnet in the place of the small one', () => {
    expect(['haiku', 'claude-haiku-5-5', 'opus', undefined].map(besideChecks)).toEqual(['sonnet', 'sonnet', 'opus', undefined])
  })
})

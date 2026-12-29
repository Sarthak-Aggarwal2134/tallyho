import { describe, expect, it } from 'vitest'
import { choiceNote, commandFor, EFFORTS, isModelName, MODELS, modelLabel, otherThanAsked } from '@shared/modelChoice'
import { settingsSchema } from '@shared/settings'
import { applySettingsPatch, settingsPatchSchema } from '@shared/settingsPatch'
import { ticketSchema } from '@shared/ticket'

const ticket = { id: 't', source: 'manual', key: 'TD-1', title: 'Fix it', createdAt: 1, updatedAt: 1, done: false }
/** What must never stand on a command line, nor in the terminal behind `/model`. */
const FOREIGN = ['--dangerously-skip-permissions', '-p', '', ' opus', 'opus --effort max', 'opus\n/clear', 'opus\r', 'a'.repeat(201), '$(id)', ';ls', "o'pus", 'opus\u0000']

describe('a model name', () => {
  it('can be an alias, a full name, one of a cloud provider or one with a large context', () => {
    for (const name of [...MODELS, 'claude-opus-5-6', 'claude-opus-4-6[1m]', 'us.anthropic.claude-opus-4-8-v1:0', 'claude-sonnet-4-5@20250929', 'my-gateway/claude-opus-5-5', 'arn:aws:bedrock:us-east-1:123456789012:custom-model/abc'])
      expect(isModelName(name), name).toBe(true)
  })
  it('is never a flag, more than one word, or longer than a name can be', () => {
    for (const name of FOREIGN) expect(isModelName(name), JSON.stringify(name)).toBe(false)
  })
})

describe('what is saved', () => {
  it('a ticket keeps its model and effort, and one without them stays without', () => {
    expect(ticketSchema.parse({ ...ticket, model: 'opus', effort: 'xhigh' })).toMatchObject({ model: 'opus', effort: 'xhigh' })
    expect(ticketSchema.parse(ticket)).toEqual(ticket)
  })
  it('a damaged value goes alone, and the ticket and the settings are read all the same', () => {
    for (const bad of [...FOREIGN, 7, null, {}, ['opus']]) {
      const t = ticketSchema.parse({ ...ticket, model: bad, effort: bad })
      expect(t).toMatchObject(ticket)
      expect([t.model, t.effort]).toEqual([undefined, undefined])
      const s = settingsSchema.parse({ jiraJql: 'project = SHOP', sessionModel: bad, sessionEffort: bad })
      expect([s.jiraJql, s.sessionModel, s.sessionEffort]).toEqual(['project = SHOP', undefined, undefined])
    }
  })
  it('settings take a default and give it up again, and refuse what is none', () => {
    const none = settingsSchema.parse({})
    const patch = settingsPatchSchema.parse({ sessionModel: 'sonnet', sessionEffort: 'low' })
    const saved = applySettingsPatch(none, patch)
    expect(saved).toMatchObject({ sessionModel: 'sonnet', sessionEffort: 'low' })
    const cleared = applySettingsPatch(saved, settingsPatchSchema.parse({ sessionModel: null, sessionEffort: null }))
    expect(cleared).toEqual(none)
    expect(Object.keys(cleared)).not.toContain('sessionModel')
    for (const bad of FOREIGN) expect(settingsPatchSchema.safeParse({ sessionModel: bad }).success, JSON.stringify(bad)).toBe(false)
    expect(settingsPatchSchema.safeParse({ sessionEffort: 'ultracode' }).success).toBe(false)
  })
})

describe('the command for a running session', () => {
  it('is one line with one word behind it', () => {
    expect(commandFor({ model: 'claude-opus-4-6[1m]' })).toBe('/model claude-opus-4-6[1m]')
    for (const effort of EFFORTS) expect(commandFor({ effort })).toBe(`/effort ${effort}`)
  })
  it("is not there for Claude Code's own choice", () => {
    expect([commandFor({ model: null }), commandFor({ effort: null })]).toEqual([undefined, undefined])
  })
  it('is never made of anything that is no name', () => {
    for (const name of FOREIGN) expect(() => commandFor({ model: name }), JSON.stringify(name)).toThrow('model name')
    expect(() => commandFor({ effort: 'max\n/clear' as never })).toThrow('effort')
  })
})

describe('the name that is shown', () => {
  it('is short for the models Claude Code has, and otherwise as Claude Code writes it', () => {
    const shown = { opus: 'Opus', fable: 'Fable', 'claude-opus-5-6': 'Opus 5.6', 'claude-sonnet-5': 'Sonnet 5', 'claude-sonnet-4-5-20250929': 'Sonnet 4.5', 'claude-opus-4-20250514': 'Opus 4', 'claude-opus-4-6[1m]': 'Opus 4.6 [1m]', 'us.anthropic.claude-haiku-5-5-v1:0': 'Haiku 5.5', 'my-model-3': 'my-model-3' }
    for (const [id, name] of Object.entries(shown)) expect(modelLabel(id)).toBe(name)
  })
})

describe('asked for and reported', () => {
  const both = { model: 'claude-opus-5-6', effort: 'high' }
  it('are the same for an alias of the model, a part of its name, or another size of its context', () => {
    for (const model of ['opus', 'claude-opus-5-6', 'Claude-Opus-5-6[1m]', 'opus[1m]', 'claude-opus-5']) expect(otherThanAsked({ model }, both), model).toEqual({})
  })
  it('are not compared where the name leaves the model open, where nothing was asked for, or nothing reported', () => {
    for (const model of ['default', 'best', 'opusplan', 'opusplan[1m]']) expect(otherThanAsked({ model }, { model: 'claude-sonnet-5-6', effort: null })).toEqual({})
    expect(otherThanAsked({}, both)).toEqual({})
    expect(otherThanAsked({ model: 'sonnet', effort: 'low' }, { model: null, effort: null })).toEqual({})
  })
  it('differ by the model, the effort or both', () => {
    expect(otherThanAsked({ model: 'sonnet', effort: 'high' }, both)).toEqual({ model: 'sonnet' })
    expect(otherThanAsked({ model: 'opus', effort: 'xhigh' }, both)).toEqual({ effort: 'xhigh' })
    expect(otherThanAsked({ model: 'haiku', effort: 'low' }, both)).toEqual({ model: 'haiku', effort: 'low' })
  })
})

describe('what is said of the two', () => {
  const both = { model: 'claude-opus-5-6', effort: 'high' }
  it('nothing while they are the same, or while a session has not reported yet', () => {
    expect(choiceNote({ model: 'opus', effort: 'high' }, both, true)).toBeUndefined()
    expect(choiceNote({ model: 'opus', effort: 'high' }, both, false)).toBeUndefined()
    expect(choiceNote({}, both, false)).toBeUndefined()
    expect(choiceNote({ model: 'sonnet' }, { model: null, effort: null }, true)).toBeUndefined()
  })
  it('while a session runs: both, and that the report is the last one', () => {
    expect(choiceNote({ model: 'sonnet', effort: 'high' }, both, true)).toBe('You asked for Sonnet. Claude Code last reported Opus 5.6.')
    expect(choiceNote({ effort: 'xhigh' }, both, true)).toBe('You asked for xhigh effort. Claude Code last reported high effort.')
    expect(choiceNote({ model: 'sonnet', effort: 'low' }, both, true)).toBe('You asked for Sonnet and low effort. Claude Code last reported Opus 5.6 and high effort.')
  })
  it('without one: from when the choice holds, also when nothing was reported', () => {
    expect(choiceNote({ model: 'sonnet' }, both, false)).toBe('From the next Resume: Sonnet. Claude Code last reported Opus 5.6.')
    expect(choiceNote({ model: 'sonnet', effort: 'low' }, { model: null, effort: null }, false)).toBe('From the next Resume: Sonnet and low effort.')
    expect(choiceNote({ model: 'sonnet', effort: 'low' }, { model: 'claude-opus-5-6', effort: null }, false)).toBe('From the next Resume: Sonnet and low effort. Claude Code last reported Opus 5.6.')
  })
})

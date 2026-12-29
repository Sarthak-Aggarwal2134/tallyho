// What draws a board: one model and one effort, set in one place. Without them Claude Code takes what the user has saved for his own sessions, and that can
// be the dearest there is.
import { describe, expect, it } from 'vitest'
import { BOARD_MODEL, boardModel } from '../../src/main/board/boardModel'

describe('the model and the effort of a drawing', () => {
  it('are always both there', () => {
    expect(BOARD_MODEL).toEqual({ model: 'sonnet', effort: 'medium' })
    expect(boardModel({}, true)).toEqual(BOARD_MODEL)
    expect(boardModel({}, false)).toEqual(BOARD_MODEL)
  })

  it('can be others for a trial, each by itself, and in no app that somebody has installed', () => {
    const env = { TD_BOARD_MODEL: 'opus', TD_BOARD_EFFORT: 'low' }
    expect(boardModel(env, false)).toEqual({ model: 'opus', effort: 'low' })
    expect(boardModel({ TD_BOARD_EFFORT: 'high' }, false)).toEqual({ model: BOARD_MODEL.model, effort: 'high' })
    expect(boardModel(env, true)).toEqual(BOARD_MODEL)
  })

  it('in no form that is one end with an error at once: a trial with another pair than the one that was asked for would say something untrue', () => {
    expect(() => boardModel({ TD_BOARD_MODEL: '--mcp-config' }, false)).toThrow(/TD_BOARD_MODEL/)
    expect(() => boardModel({ TD_BOARD_EFFORT: 'most' }, false)).toThrow(/TD_BOARD_EFFORT.*low, medium, high/)
    expect(boardModel({ TD_BOARD_MODEL: '', TD_BOARD_EFFORT: '' }, false)).toEqual(BOARD_MODEL)
  })
})

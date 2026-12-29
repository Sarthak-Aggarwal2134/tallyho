// What draws a board. It is set here and nowhere else, and always said to Claude Code: a run without a model or an effort takes what the user has saved for
// his own sessions, and the first real drawings came so to the dearest effort there is.
import { EFFORTS, isEffort, isModelName, type ModelChoice } from '@shared/modelChoice'

export type BoardModel = Required<ModelChoice>
/**
 * Tried on 29 December 2026 on real changes of four kinds, each story read against its code: this pair was true in all four, for a fifth of the price of the
 * dearest one. A smaller model named every line rightly and told a false "before", which nothing here can notice.
 */
export const BOARD_MODEL: BoardModel = { model: 'sonnet', effort: 'medium' }

/** With `TD_BOARD_MODEL` and `TD_BOARD_EFFORT` another pair can be tried, but not in an app that somebody has installed. A word that is none ends the start. */
export function boardModel(env: NodeJS.ProcessEnv, isPackaged: boolean): BoardModel {
  if (isPackaged) return BOARD_MODEL
  const { model, effort } = { model: env['TD_BOARD_MODEL'] || BOARD_MODEL.model, effort: env['TD_BOARD_EFFORT'] || BOARD_MODEL.effort }
  if (!isModelName(model)) throw new Error('TD_BOARD_MODEL is no name of a model')
  if (!isEffort(effort)) throw new Error(`TD_BOARD_EFFORT is none of ${EFFORTS.join(', ')}`)
  return { model, effort }
}

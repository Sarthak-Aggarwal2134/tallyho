// Every sentence about Claude's memory. Nothing here says more than is known.
import { levelOfMemory, percentOf, type Checkpoint, type CheckpointHead, type CommandEnd, type MemoryLevel, type MemoryReading } from '@shared/memory'
import { atTime, clockOrDate, relativeTime } from '../util/time'

type Known = Extract<MemoryReading, { is: 'known' }>

/** The one name of all this, wherever it is shown. */
export const MEMORY = "Claude's memory"
export const SHORTENS = 'When it is nearly full, Claude Code shortens it to a summary and may forget details.'

export const labelOf = (r: MemoryReading): string => (r.is === 'known' ? `Memory ${r.limit === 'usual' ? 'about ' : ''}${percentOf(r)}%` : r.is === 'shortened' ? 'Memory: just shortened' : 'Memory: not known yet')

const LEVEL: Record<MemoryLevel, string> = { plenty: '', high: ', filling up', full: ', nearly full' }
/** For a screen reader and for a tip: the colour in words. */
export const spokenOf = (r: MemoryReading): string => `${labelOf(r)}${r.is === 'known' ? LEVEL[levelOfMemory(percentOf(r))] : ''}`

const inTokens = (n: number): string => (n < 1000 ? n : Math.round(n / 1000) * 1000).toLocaleString('en-US')

const LIMIT: Record<Known['limit'], (of: string) => string[]> = {
  own: (of) => [SHORTENS, `By your settings of Claude Code it does so near ${of}.`],
  usual: (of) => [SHORTENS, `Claude Code usually shortens such a conversation near ${of} tokens. You can set that with /autocompact in its terminal.`],
  unknown: () => [SHORTENS, 'Claude Code may shorten it earlier. Type /autocompact in its terminal to see when.'],
  off: () => ['Your settings of Claude Code turn the shortening off, so Claude cannot go on once this is full.']
}
/** The card's sentences, one paragraph each. */
export function cardWords(r: MemoryReading): string[] {
  if (r.is === 'shortened') return ['Claude Code has just shortened this conversation to a summary.', 'How much Claude holds now is known after its next answer.']
  if (r.is === 'unknown') return ['Nobody has said yet how much of this conversation Claude holds.', 'It shows after Claude has answered, with Claude Code 2.1.345 or newer.']
  const of = inTokens(r.of)
  const holds = `Claude holds about ${inTokens(r.tokens)}`
  const says = r.limit === 'usual' ? `${holds} tokens of this conversation.` : r.tokens > r.of ? `${holds} tokens of this conversation, more than the ${of} of your settings.` : `${holds} of ${of} tokens of this conversation.`
  return [says, ...LIMIT[r.limit](of)]
}
export const ageWords = ({ at }: Known, now: number): string => (at === undefined ? 'Nobody knows how old this number is.' : `As of Claude's last answer, ${relativeTime(Math.min(at, now), now)}.`)

const timeOf = (c: CheckpointHead): number => c.endedAt ?? c.at
export const lineWords = (c: CheckpointHead, now: number): string => `Claude's memory was shortened ${atTime(timeOf(c), now)}.`
export const SEE = 'See what it knew'
/** In the card's list, and the name of the dialog. */
export const headWords = (c: CheckpointHead, now: number): string => `What Claude knew ${atTime(timeOf(c), now)}`
export const NO_END = 'Claude Code never said that this shortening was done.'
export const shortTime = (c: CheckpointHead, now: number): string => `${clockOrDate(timeOf(c), now)}${c.endedAt === undefined ? ', its end was not heard' : ''}`

export const whyWords = (c: Checkpoint): string =>
  c.endedAt === undefined ? NO_END : c.by === 'manual' ? 'You asked for it with /compact.' : c.by === 'auto' ? 'Claude Code did it by itself.' : 'Claude Code has shortened its memory.'

/** With a sign of its own each, as no state is told by colour alone. */
export const END: Record<CommandEnd, { word: string; sign: string }> = {
  well: { word: 'Went well', sign: '✓' },
  failed: { word: 'Failed', sign: '✕' },
  'cut-off': { word: 'Cut off', sign: '✕' },
  background: { word: 'Went on in the background', sign: '→' },
  ended: { word: 'Ended, not clear how', sign: '?' },
  unseen: { word: 'No end was seen', sign: '?' }
}
export const leftWords = (left: number): string => `${left.toLocaleString('en-US')} earlier ${left === 1 ? 'command is' : 'commands are'} not kept.`
export const LEFT_OUT = 'The ways or the ideas that Why / Impact shows were not written in this conversation, so they are left out here.'
export const cutWords = (kept: number, all: number): string => `Only the first ${kept.toLocaleString('en-US')} of ${all.toLocaleString('en-US')} characters are kept.`

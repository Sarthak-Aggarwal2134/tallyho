// A small drawing for each kind of idea. It shows the idea alone, not this change: nothing in it is a number or a name of Claude's.
import type { JSX, ReactNode } from 'react'
import type { IdeaKind } from '@shared/summary'

const Box = ({ x, y, w = 44, h = 18, is = 'soft' }: { x: number; y: number; w?: number; h?: number; is?: string }): JSX.Element => <rect className={`is-${is}`} x={x} y={y} width={w} height={h} rx={5} />
const Dot = ({ x, y = 29, r = 4.5, is }: { x: number; y?: number; r?: number; is: string }): JSX.Element => <circle className={`is-${is}`} cx={x} cy={y} r={r} />
const Line = ({ d, is = 'line' }: { d: string; is?: string }): JSX.Element => <path className={`is-${is}`} d={d} />

/** Tries, each after a longer pause than the one before, until one works. */
const TRIES = [10, 18, 32, 56]
const PICTURES: Record<IdeaKind, ReactNode> = {
  repeat: (
    <>
      {TRIES.map((w, i) => {
        const x = 5 + TRIES.slice(0, i).reduce((sum, n) => sum + n + 22, 0)
        return (
          <g key={w}>
            <Dot x={x} is="bad" />
            <Box x={x + 11} y={25} w={w} h={8} />
          </g>
        )
      })}
      <Dot x={209} is="good" />
    </>
  ),
  wait: (
    <>
      <Dot x={5} is="main" />
      <Line d="M18 29H74M134 29H190" is="dash" />
      <circle className="is-line" cx={104} cy={29} r={20} />
      <Line d="M104 17V29L112 34" is="stroke" />
      <Dot x={203} is="good" />
    </>
  ),
  twice: (
    <>
      <Box x={0} y={7} w={60} />
      <Box x={0} y={33} w={60} />
      <Line d="M68 16C96 16 96 29 120 29M68 42C96 42 96 29 120 29" />
      <Box x={128} y={20} w={60} is="good" />
    </>
  ),
  gate: (
    <>
      <Line d="M2 15H92M104 15H176M168 9L176 15L168 21" />
      <Line d="M2 43H78" />
      <Line d="M98 2V9M98 21V56" is="stroke" />
      <Line d="M80 36L94 50M94 36L80 50" is="cross" />
      <Dot x={190} y={15} is="good" />
    </>
  ),
  order: (
    <>
      <Box x={0} y={18} w={44} h={22} is="main" />
      <Line d="M50 29H72M66 23L73 29L66 35" />
      <Box x={80} y={18} w={44} h={22} />
      <Line d="M130 29H152M146 23L153 29L146 35" />
      <Box x={160} y={18} w={44} h={22} is="faint" />
    </>
  ),
  limit: (
    <>
      <Box x={0} y={20} w={148} />
      <Line d="M156 8V50" is="stroke" />
      <Line d="M168 23L180 35M180 23L168 35" is="cross" />
    </>
  ),
  store: (
    <>
      <Box x={0} y={20} />
      <Line d="M52 29H82M76 23L83 29L76 35" />
      <path className="is-soft" d="M96 13V45C96 49.5 109 53 125 53S154 49.5 154 45V13Z" />
      <ellipse className="is-main" cx={125} cy={13} rx={29} ry={8} />
    </>
  ),
  split: (
    <>
      <Box x={0} y={18} w={56} h={22} is="main" />
      <Line d="M64 29C88 29 88 9 112 9M64 29H112M64 29C88 29 88 49 112 49" />
      <Box x={120} y={2} h={14} />
      <Box x={120} y={22} h={14} />
      <Box x={120} y={42} h={14} />
    </>
  ),
  join: (
    <>
      <Box x={0} y={2} h={14} />
      <Box x={0} y={22} h={14} />
      <Box x={0} y={42} h={14} />
      <Line d="M52 9C76 9 76 29 100 29M52 29H100M52 49C76 49 76 29 100 29" />
      <Box x={108} y={18} w={56} h={22} is="main" />
    </>
  ),
  trust: (
    <>
      <Box x={0} y={18} w={44} h={22} />
      <Line d="M50 29H76M124 29H150" />
      <path className="is-main" d="M100 6L118 12V27C118 39 110 47 100 52C90 47 82 39 82 27V12Z" />
      <Line d="M92 28L98 34L109 22" is="on-main" />
      <Box x={156} y={18} w={44} h={22} />
    </>
  ),
  other: (
    <>
      <Line d="M34 29H74M74 29L112 12M74 29L112 46" />
      <Dot x={24} r={9} is="main" />
      <Dot x={74} r={6} is="soft" />
      <Dot x={122} y={10} r={7} is="soft" />
      <Dot x={122} y={48} r={7} is="soft" />
    </>
  )
}

export const IdeaPicture = ({ kind }: { kind: IdeaKind }): JSX.Element => (
  <svg className="idea-picture" data-kind={kind} viewBox="0 0 216 58" preserveAspectRatio="xMinYMid meet" aria-hidden="true">
    {PICTURES[kind]}
  </svg>
)

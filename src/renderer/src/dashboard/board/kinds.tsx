import type { JSX } from 'react'
import type { BoardKind } from '@shared/board'
import { Icon, type IconName } from '../../shell/Icon'

const ICON: Record<BoardKind, IconName> = {
  service: 'server',
  program: 'terminal',
  store: 'database',
  file: 'file',
  queue: 'layers-2',
  log: 'list',
  person: 'user',
  outside: 'cloud',
  model: 'bot',
  clock: 'clock'
}
/** A kind of a newer version is drawn as a service. */
export const KindIcon = ({ kind }: { kind: BoardKind }): JSX.Element => <Icon name={ICON[kind] ?? 'server'} size={24} strokeWidth={1.7} />

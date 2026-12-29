import type { ComponentProps, JSX } from 'react'
import { useHandsOn } from './useHandsOn'

/** A button that can go by itself. `to` takes the keyboard then, if it was here. */
export function LeavingButton({ to, ...props }: ComponentProps<'button'> & { to(): void }): JSX.Element {
  const ref = useHandsOn<HTMLButtonElement>(to)
  return <button ref={ref} type="button" {...props} />
}

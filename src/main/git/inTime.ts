// A limit for a look at files that can be very many. Who is out of time has seen only a part, and must not speak for the whole.
export class OutOfTime extends Error {}

/** `until`: by `performance.now()`. */
export function mustBeInTime(until: number): void {
  if (performance.now() > until) throw new OutOfTime()
}

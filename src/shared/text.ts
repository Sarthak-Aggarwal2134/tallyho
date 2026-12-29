/** Cuts to at most `max` characters without splitting a surrogate pair. */
export function clip(text: string, max: number): string {
  return text.length <= max ? text : Array.from(text).slice(0, max).join('')
}

/** At most `max` characters, the last of them an ellipsis when something is cut. */
export function shorten(text: string, max: number): string {
  return clip(text, max) === text ? text : `${clip(text, max - 1).trimEnd()}…`
}

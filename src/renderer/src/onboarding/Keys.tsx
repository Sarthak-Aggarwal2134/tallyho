/** The keys of a feature, each in a frame of its own, with a space before it: a screen reader reads them apart. */
export function Keys({ of: keys }: { of: readonly string[] }) {
  return keys.map((k) => (
    <span key={k}>
      {' '}
      <kbd className="guide-key">{k}</kbd>
    </span>
  ))
}

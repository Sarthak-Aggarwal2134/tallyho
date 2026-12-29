// A HUD label (spec §5.0): a small mono uppercase pill above a card, with a thin leader line down to it.
// It states facts from hooks only; the text is plain React text.

export function HudLabel({ text }: { text: string }) {
  return (
    <span className="diagram-hud" title={text}>
      {text}
    </span>
  )
}

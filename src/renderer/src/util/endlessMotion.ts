/** The window is minimised, hidden or fully covered: nothing in it can be seen moving. */
export const isWindowHidden = (): boolean => document.visibilityState === 'hidden'

/** Whether the animation that just started on `el`, or on its ::before or ::after, repeats for ever. */
const isEndless = (el: Element, name: string): boolean =>
  el.getAnimations({ subtree: true }).some((a) => (a as CSSAnimation).animationName === name && a.effect?.getComputedTiming().iterations === Infinity)

/**
 * Marks what styles/motion.css pauses endless animations for: the page while the window is hidden, and an animated
 * element while it is scrolled, panned or clipped out of sight. The browser goes on drawing frames for an animation that is
 * out of sight, so that takes an observer; for `display: none` it stops by itself. Called once, by each page's entry.
 */
export function watchEndlessMotion(): void {
  const markWindow = (): void => void document.documentElement.toggleAttribute('data-window-hidden', isWindowHidden())
  document.addEventListener('visibilitychange', markWindow)
  markWindow()

  if (typeof IntersectionObserver !== 'function') return
  // It holds its elements weakly: one that leaves the page needs no goodbye.
  const inSight = new IntersectionObserver((entries) => {
    for (const e of entries) e.target.toggleAttribute('data-offscreen', !e.isIntersecting)
  })
  // Every endless animation reports its start here, so no component has to know about this.
  document.addEventListener('animationstart', (e) => {
    if (e.target instanceof Element && isEndless(e.target, e.animationName)) inSight.observe(e.target)
  })
}

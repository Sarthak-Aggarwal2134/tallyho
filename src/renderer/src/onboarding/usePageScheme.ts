import { useEffect, useState } from 'react'

/** What the theme on the page is, whatever the system has (theme/applyTheme.ts). */
const pageScheme = (): 'light' | 'dark' => (document.documentElement.style.getPropertyValue('color-scheme') === 'light' ? 'light' : 'dark')

/** For a picture of the app: it can change while the picture is there, as with the system's own theme in the evening. */
export function usePageScheme(): 'light' | 'dark' {
  const [scheme, setScheme] = useState(pageScheme)
  useEffect(() => {
    const page = new MutationObserver(() => setScheme(pageScheme()))
    page.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    return () => page.disconnect()
  }, [])
  return scheme
}

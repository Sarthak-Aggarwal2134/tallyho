import { lazy, StrictMode, Suspense, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { pageFor } from './popout/pageFor'
import './theme.css'
import { applyInitialFonts, useLiveFonts } from './theme/fonts'
import { applyInitialTheme, useLiveTheme } from './theme/useLiveTheme'
import { watchEndlessMotion } from './util/endlessMotion'

// Dev-only pages, reachable by hash. Compiled out of normal builds: they exist under `npm run dev`
// and in `electron-vite build --mode screenshot` builds (used by the TD_SCREENSHOT_ROUTE dev hook).
const devPages = import.meta.env.DEV || import.meta.env.MODE === 'screenshot'
const DiagramDemo = devPages ? lazy(() => import('./diagram/DiagramDemo')) : null

function subscribeHash(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

function Root() {
  useLiveTheme()
  useLiveFonts()
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash)
  if (DiagramDemo && hash === '#/diagram-demo') {
    return (
      <Suspense fallback={null}>
        <DiagramDemo />
      </Suspense>
    )
  }
  return <App />
}

const container = document.getElementById('root')
if (!container) throw new Error('Missing #root element')

applyInitialTheme()
applyInitialFonts()
watchEndlessMotion()
const root = createRoot(container)
void pageFor(<Root />).then((page) => root.render(<StrictMode>{page}</StrictMode>))

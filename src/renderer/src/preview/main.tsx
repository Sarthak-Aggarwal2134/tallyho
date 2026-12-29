// Web entry for the browser preview: installs the in-memory API, then renders the same App as the desktop app.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { FACES, OWN_PAGES } from '@shared/ipc'
import { setApi } from '../api'
import App from '../App'
import { useUi } from '../store'
import '../theme.css'
import { applyInitialFonts, useLiveFonts } from '../theme/fonts'
import { applyInitialTheme, useLiveTheme } from '../theme/useLiveTheme'
import { pageFor } from '../popout/pageFor'
import { watchEndlessMotion } from '../util/endlessMotion'
import './preview.css'
import { DEMO_LEAD } from './demoJoined'
import { DEMO_STORY } from './demoData'
import { DEMO_EPIC } from './demoFolderPage'
import { DEMO_PLAN } from './demoPlans'
import { createPreviewApi, previewOptionsFrom } from './previewApi'

// ?speed=, ?empty=1 and ?tour=1 (the onboarding tour starts by itself; otherwise only the "?" button opens it).
const options = previewOptionsFrom(location.search)
// ?popout=SHOP-214: the page of that ticket's own window, with &face=ticket all of the ticket. With &page=graph the one that shows its graph.
const popout = new URLSearchParams(location.search).get('popout')
const page = OWN_PAGES.find((p) => p === new URLSearchParams(location.search).get('page'))
const face = FACES.find((f) => f === new URLSearchParams(location.search).get('face'))
const empty = options.empty === true
const api = createPreviewApi({ meetings: 'day', ...options, ...(popout !== null && { popout }), ...(page && { page }), ...(face && { face }) })
setApi(api)
// ?view=worktrees opens that view directly (used for screenshots).
const viewParam = new URLSearchParams(location.search).get('view')
if (viewParam === 'questions' || viewParam === 'worktrees' || viewParam === 'settings') useUi.getState().setView(viewParam)

// Live motion without a tap: the session of the demo's story begins shortly after load.
if (!empty) {
  if (!options.way) setTimeout(() => void api.tickets.resume(DEMO_STORY), 1000)
  // Once it works: its row is up in its group by then, and the list need not scroll down to it.
  if (popout === null) setTimeout(() => useUi.getState().select(options.plan ? DEMO_PLAN : options.joined || options.way ? DEMO_LEAD : DEMO_STORY), 1300)
  if (options.folderPage) {
    useUi.getState().setListView('folders')
    setTimeout(() => useUi.getState().openFolderPage(DEMO_EPIC), 1400)
  }
}

function PreviewRoot() {
  useLiveTheme()
  useLiveFonts()
  return (
    <div className="preview-shell">
      <div className="preview-banner">Preview with demo data: nothing here touches your machine.</div>
      <App />
    </div>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('Missing #root element')

applyInitialTheme()
applyInitialFonts()
watchEndlessMotion()
const root = createRoot(container)
void pageFor(<PreviewRoot />).then((page) => root.render(<StrictMode>{page}</StrictMode>))

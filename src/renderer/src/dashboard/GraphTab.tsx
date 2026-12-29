import { useContext, useEffect, useRef, type JSX } from 'react'
import { OnlyReads } from '../popout/onlyReads'
import { useUi } from '../store'
import { AllCode } from './AllCode'
import { BoardTab } from './board/BoardTab'
import { ChangeView } from './change/ChangeView'
import { StoryMark } from './change/StoryMark'
import { PresetSwitch, usePresetSetting } from './PresetSwitch'

/** What the change does to a service, its story, or the drawing of every function around it (`GraphSwitches`). Keyed by ticket id by its parent. */
export function GraphTab({ ticketId }: { ticketId: string }): JSX.Element {
  const page = useGraphPage()[0]
  return page === 'board' ? <BoardTab ticketId={ticketId} /> : page === 'functions' ? <AllCode ticketId={ticketId} /> : <ChangeView ticketId={ticketId} />
}

/** The window of the graph has the story and the functions: the board has a window of its own. */
export function useGraphPage(): ReturnType<typeof usePresetSetting<'graphPage'>> {
  const [page, set] = usePresetSetting('graphPage')
  const isOwn = useContext(OnlyReads)
  return [isOwn && page === 'board' ? 'story' : page, set]
}

/** What the graph shows, and how every function is drawn: beside the tabs, and in the header of its own window. */
export function GraphSwitches({ ticketId }: { ticketId: string }): JSX.Element {
  const [page, setPage] = useGraphPage()
  const [view, setView] = usePresetSetting('graphView')
  const isOwn = useContext(OnlyReads)
  // Before the settings are there nobody knows which page is chosen.
  const isChosen = useUi((s) => s.settings !== null)
  /** Where "Every function" leads back to. */
  const cameFrom = useRef<'board' | 'story'>(isOwn ? 'story' : 'board')
  useEffect(() => {
    if (page !== 'functions') cameFrom.current = page
  }, [page])
  return (
    <>
      <PresetSwitch
        label="What the graph shows"
        tour="layouts"
        value={page}
        options={[
          ...(isOwn ? [] : [{ id: 'board', label: 'Board' }]),
          { id: 'story', label: 'Story', mark: isChosen && page !== 'story' && <StoryMark key={ticketId} ticketId={ticketId} /> }
        ]}
        onChange={(id) => setPage(id === 'board' ? 'board' : 'story')}
      />
      <button type="button" className={`graph-functions${page === 'functions' ? ' is-on' : ''}`} aria-pressed={page === 'functions'} onClick={() => setPage(page === 'functions' ? cameFrom.current : 'functions')}>
        Every function
      </button>
      {page === 'functions' && (
        <PresetSwitch
          label="Graph view"
          value={view}
          options={[
            { id: 'folders', label: 'Folders' },
            { id: 'left-right', label: 'Left to right' },
            { id: 'rings', label: 'Rings' }
          ]}
          onChange={(id) => setView(id === 'left-right' ? 'left-right' : id === 'rings' ? 'rings' : 'folders')}
        />
      )}
    </>
  )
}

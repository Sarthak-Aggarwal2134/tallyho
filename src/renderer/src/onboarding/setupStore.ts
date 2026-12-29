// What the last look has found of git, Claude Code and the sign-in, and when the next one is due. Nobody looks before it is on the page.
import { useEffect } from 'react'
import { create } from 'zustand'
import { isMissingSome, isSetUp, type SetupCheck } from '@shared/setupCheck'
import { getApi } from '../api'
import { isOwnWindow } from '../popout/ownWindow'
import { useUi } from '../store'

interface Setup {
  check: SetupCheck | null
  isLooking: boolean
  /** The last look came to nothing: `check` is what the one before it has found. */
  hasFailed: boolean
}
const FIRST: Setup = { check: null, isLooking: false, hasFailed: false }
const setupStore = create<Setup>(() => FIRST)

/** Claude Code answers for some hundred milliseconds each time: Settings can be opened often. */
const KEPT_MS = 60_000
/** A window gets the focus with each click that comes back to it. */
const PAUSE_MS = 5_000

let last: { at: number; binary: string | undefined } | undefined
let going: Promise<void> | undefined
/** In how many places it stands on the page now. */
let places = 0

/** All of it is there, and known to be. */
export const isReady = (check: SetupCheck): check is SetupCheck & { claude: { is: 'found'; version: string } } => isSetUp(check) && check.claude.is === 'found'

const binaryNow = (): string | undefined => useUi.getState().settings?.claudeBinary

async function look(again: boolean): Promise<void> {
  last = { at: performance.now(), binary: binaryNow() }
  setupStore.setState({ isLooking: true })
  try {
    const api = getApi()
    const check = await api.setup.look(again)
    // Start goes by it, and the bar at the bottom. Main still has it from this very look.
    await api.system.claudeInfo().then(useUi.getState().setClaude, () => undefined)
    setupStore.setState({ check, hasFailed: false })
  } catch {
    setupStore.setState({ hasFailed: true })
  } finally {
    setupStore.setState({ isLooking: false })
  }
}
/** One at a time: who asks meanwhile gets the answer to the one that is under way. */
export const lookAtSetup = (again: boolean): Promise<void> => (going ??= look(again).finally(() => (going = undefined)))

function lookIfOld(): void {
  // What is under way may be about another path.
  if (going) return void going.then(lookIfOld)
  const { check } = setupStore.getState()
  if (check === null || last === undefined || performance.now() - last.at >= KEPT_MS || last.binary !== binaryNow()) void lookAtSetup(false)
}
/** It is installed somewhere else, so the way back to this window is when it can be there. */
function lookAgain(): void {
  const { check } = setupStore.getState()
  if (check && isMissingSome(check) && last && performance.now() - last.at >= PAUSE_MS) void lookAtSetup(true)
}

/** Whether the check is on the page, and so looks for Claude Code by itself. */
export const isSetupInSight = (): boolean => places > 0

export function useSetup(): Setup {
  // Another path in Settings is another Claude Code.
  const binary = useUi((s) => s.settings?.claudeBinary)
  useEffect(lookIfOld, [binary])
  useEffect(() => {
    places++
    window.addEventListener('focus', lookAgain)
    return () => {
      places--
      window.removeEventListener('focus', lookAgain)
    }
  }, [])
  return setupStore()
}

/** How far the check is, for what stands beside it. It does not look by itself: the lines do (`SetupCheck`). */
export const useSetupFound = (): 'looking' | 'ready' | 'missing' =>
  setupStore(({ check, hasFailed }) => (check === null ? (hasFailed ? 'missing' : 'looking') : isReady(check) ? 'ready' : 'missing'))

/** For tests: as after a start of the app. */
export function forgetSetup(): void {
  ;[last, going, places] = [undefined, undefined, 0]
  setupStore.setState(FIRST)
}

export const SETUP_ID = 'settings-setup'
/** From wherever something says that Claude Code cannot be used: the check in Settings, under About. */
export function openSetupCheck(): void {
  if (isOwnWindow()) return getApi().popouts.openPage('settings')
  useUi.getState().setView('settings')
  setTimeout(() => {
    const el = document.getElementById(SETUP_ID)
    el?.scrollIntoView?.({ block: 'start' })
    el?.focus({ preventScroll: true })
  }, 0)
}

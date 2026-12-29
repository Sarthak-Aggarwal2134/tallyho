// How a field of Settings gets saved (whatWaits.ts says when). Each save is laid on what is saved by then and names its own places
// alone, so that what waits, what is wrong beside it and what another part of the app has saved meanwhile all stay as they are.
import { isEmptyPatch } from '@shared/settingsPatch'
import { errorMessage } from '../api'
import { selectOpenEdits, useUi } from '../store'
import { repoName } from '../util/repoPath'
import { inTurn, saveSettings } from './saveSettings'
import { formPatch, toForm, validate, type SettingsForm } from './settingsForm'
import { coming, editsOf, errorAt, lay, namesOf, placeId, placeName, waits, type Place, type RemovedRepo, type Way } from './whatWaits'

/** How long "Saved" stands beside a field. */
const SAID_MS = 2000

/** The saved form, the one on the page, and what no save has been asked for yet. A repo that is going has nothing more to send. */
function formsNow(): { saved: SettingsForm; form: SettingsForm; unsent: Place[] } | null {
  const { settings, settingsDraft, settingsWays } = useUi.getState()
  if (!settings) return null
  const saved = toForm(settings)
  const form = settingsDraft ?? saved
  return { saved, form, unsent: editsOf(coming(saved, settingsWays), form) }
}

function forget(id: string): void {
  useUi.setState((s) => (id in s.settingsSaid ? { settingsSaid: Object.fromEntries(Object.entries(s.settingsSaid).filter(([k]) => k !== id)) } : s))
}

function sayAt(id: string, ok: boolean, text: string): void {
  const outcome = { ok, text }
  useUi.setState((s) => ({ settingsSaid: { ...s.settingsSaid, [id]: outcome } }))
  if (ok) setTimeout(() => useUi.getState().settingsSaid[id] === outcome && forget(id), SAID_MS)
}

/** Main gets what the save makes of the settings that are saved by then. False when that was nothing new. */
function go(way: Way): Promise<boolean> {
  useUi.setState((s) => ({ settingsWays: [...s.settingsWays, way] }))
  return inTurn(async () => {
    let isDone = false
    try {
      const { settings } = useUi.getState()
      const patch = settings ? formPatch(settings, way.apply(toForm(settings))) : {}
      const isNew = !isEmptyPatch(patch)
      // Shown as saved only once it is: main answers with what it saved.
      if (isNew) await saveSettings(patch, { optimistic: false })
      isDone = true
      return isNew
    } finally {
      useUi.getState().settingsWayOver(way, isDone)
    }
  })
}

/** Saves these places as they are in `typed`. What is typed at one of them from now on stays. */
const send = (typed: SettingsForm, places: readonly Place[]): Promise<boolean> => go({ typed, places, apply: (saved) => places.reduce((form, p) => lay(form, typed, p), saved) })

/**
 * Saves a field that saves by itself, if it was changed and is valid. When that fails, `isChoice` puts a switch or a menu back to what
 * holds; what was typed stays, to be tried again.
 */
export function settle(place: Place, isChoice = false): void {
  const forms = formsNow()
  if (!forms || waits(place)) return
  const typed = forms.form
  const id = placeId(place)
  if (!forms.unsent.some((p) => placeId(p) === id)) {
    // On its way already, or what was refused is gone from the page by hand. A "Saved" stays its time.
    if (useUi.getState().settingsSaid[id]?.ok === false) forget(id)
    return
  }
  if (errorAt(validate(typed), typed, place) !== undefined) return
  forget(id)
  send(typed, [place])
    .then((isNew) => {
      if (isNew) sayAt(id, true, `Saved: ${placeName(place, typed)}`)
    })
    .catch((err: unknown) => {
      // Not when it was pressed again since.
      const isLast = !useUi.getState().settingsWays.some((w) => w.places.some((p) => placeId(p) === id))
      if (isChoice && isLast) takeBack(place)
      sayAt(id, false, `This could not be saved: ${errorMessage(err)}`)
    })
}

/** What was typed or chosen there goes, and what is saved is back. */
export function takeBack(place: Place): void {
  const forms = formsNow()
  if (forms) useUi.getState().editSettings(lay(forms.form, forms.saved, place))
  forget(placeId(place))
}

/** Settings is left, perhaps in the middle of a field: what is there and valid is saved. */
export function settleAll(): void {
  const forms = formsNow()
  for (const p of forms?.unsent ?? []) settle(p)
}

/**
 * The window goes, perhaps in the middle of a field, and no answer is read any more. So all that is asked for already, whether it was
 * sent or stands behind another save, and what is there and valid goes in one save, at once. What waits for "Save" does not.
 */
export function saveAtLast(): void {
  const { settings, settingsWays } = useUi.getState()
  const forms = formsNow()
  if (!settings || !forms) return
  const errors = validate(forms.form)
  const last = forms.unsent.filter((p) => !waits(p) && errorAt(errors, forms.form, p) === undefined)
  const patch = formPatch(settings, last.reduce((form, p) => lay(form, forms.form, p), coming(forms.saved, settingsWays)))
  if (!isEmptyPatch(patch)) saveSettings(patch, { optimistic: false }).catch(() => undefined)
}

/** Where it is noted that what waits could not be saved. */
export const WAITING = 'waiting'
export const forgetRefusal = (): void => forget(WAITING)

const namesIn = (places: readonly Place[], form: SettingsForm): string => namesOf(places, form).map((n) => n.name).join(', ')

/** "Save": all that waits goes in one save, and nothing else does. Not while something of it is not valid. */
export async function saveWaiting(): Promise<void> {
  const forms = formsNow()
  if (!forms) return
  const places = forms.unsent.filter(waits)
  const typed = forms.form
  const errors = validate(typed)
  if (places.length === 0 || places.some((p) => errorAt(errors, typed, p) !== undefined)) return
  forget(WAITING)
  try {
    await send(typed, places)
    for (const p of places) sayAt(placeId(p), true, `Saved: ${namesIn(places, typed)}`)
  } catch (err) {
    sayAt(WAITING, false, `This could not be saved: ${errorMessage(err)}`)
  }
}

/** "Discard": after a save that is on its way, whose edits are none any more. What saves by itself stays as it is typed. */
export function discardWaiting(): Promise<void> {
  return inTurn(async () => {
    const forms = formsNow()
    if (!forms) return
    const places = selectOpenEdits(useUi.getState()).filter(waits)
    const form = places.reduce((f, p) => lay(f, forms.saved, p), forms.form)
    useUi.getState().editSettings(form)
    forget(WAITING)
    if (places.length > 0) sayAt('discarded', true, `Discarded: ${namesIn(places, forms.form)}`)
  })
}

/** Where it is noted that a repo could not be removed, or brought back. */
export const removalId = (path: string): string => `removal ${path}`

/** Takes a repo away at once, with what waited in it. Undefined when it is still there, or was going already. */
export async function removeRepo(path: string): Promise<RemovedRepo | undefined> {
  const forms = formsNow()
  const now = (): RemovedRepo | undefined => {
    const { saved = [], form = [] } = { saved: formsNow()?.saved.repos, form: formsNow()?.form.repos }
    const at = saved.findIndex((r) => r.path === path)
    return at < 0 ? undefined : { at, saved: saved[at]!, typed: form.find((r) => r.path === path) ?? saved[at]! }
  }
  let last = now()
  if (!forms || !last || useUi.getState().settingsWays.some((w) => w.takes === path)) return undefined
  // As it stood at the end: with the answer it is gone from both.
  const off = useUi.subscribe(() => (last = now() ?? last))
  forget(removalId(path))
  try {
    await go({ typed: forms.form, places: [], takes: path, apply: (form) => ({ ...form, repos: form.repos.filter((r) => r.path !== path) }) })
    return last
  } catch (err) {
    // It stays, and so what was typed in it meanwhile is saved after all.
    for (const p of formsNow()?.unsent ?? []) if (p.repo === path) settle(p)
    sayAt(removalId(path), false, `${path} was not removed: ${errorMessage(err)}`)
    return undefined
  } finally {
    off()
  }
}

/** The way back stands from now on, until the settings are others than now. */
export function offerBack({ at, saved, typed }: RemovedRepo): void {
  useUi.setState(({ settings, settingsDraft: draft }) => ({ settingsRemoved: { at, saved, typed, settings, draft, isOver: false } }))
}

/** Brings it back as it was saved, and on the page as it stood there: a command that waited waits again. Once in the list, also when it is there again already. */
export async function bringBackRepo(repo: RemovedRepo): Promise<void> {
  const forms = formsNow()
  if (!forms) return
  const { at, saved, typed } = repo
  forget(removalId(saved.path))
  try {
    await go({ typed: forms.form, places: [], brings: saved.path, apply: (form) => ({ ...form, repos: form.repos.filter((r) => r.path !== saved.path).toSpliced(at, 0, saved) }) })
    useUi.getState().editSettings({ repos: (formsNow()?.form.repos ?? []).map((r) => (r.path === typed.path ? typed : r)) })
  } catch (err) {
    // To be pressed again, also when Settings was left meanwhile.
    offerBack(repo)
    sayAt(removalId(saved.path), false, `${repoName(saved.path)} did not come back: ${errorMessage(err)}`)
  }
}

/**
 * Settings is left: what was refused was seen there, but for what is still to be saved, and the way back to a repo ends, but for one that is
 * being gone. Returns what forgets it, a moment later. What is said in between is for the next time.
 */
export function forgetSeen(): () => void {
  const { settingsSaid: said, settingsRemoved: removed } = useUi.getState()
  return () =>
    useUi.setState((s) => {
      const edits = selectOpenEdits(s)
      const isOpen = (id: string): boolean => (id === WAITING ? edits.some(waits) : edits.some((p) => placeId(p) === id))
      const isBeingGone = s.settingsWays.some((w) => w.brings === removed?.saved.path)
      return {
        settingsSaid: Object.fromEntries(Object.entries(s.settingsSaid).filter(([id, x]) => x.ok || x !== said[id] || isOpen(id))),
        settingsRemoved: s.settingsRemoved === removed && !isBeingGone ? null : s.settingsRemoved
      }
    })
}

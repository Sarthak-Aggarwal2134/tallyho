// What Claude writes down for a ticket with `update_summary`: the summary, and with it the test plan and its findings.
import { SUMMARY_FIELDS, UNREAD, type ClaimedCode, type Claims, type SummaryInput, type TicketSummary } from '@shared/summary'
import { DOUBT, readCommand, runsOthers } from '@shared/testing/command'
import { nextPlan, type PlanStep } from '@shared/testing/plan'
import { FINDINGS_NOTE, PLAN_NOTE, type TicketStore } from '../store/ticketStore'
import { fitSummary } from './fitSummary'
import { readStart } from './place'

/** Told to Claude at once, while it can still change the step: what the app will never be able to follow. */
async function hintFor(step: PlanStep, folder: string | undefined): Promise<string[]> {
  if (step.command === undefined) return []
  const { parts, doubt } = readCommand(step.command)
  if (doubt !== undefined) return [`"${step.name}" can never show as passed: ${doubt}`]
  if (parts.length === 0 || parts.some((p) => p.kind === 'other')) return [`"${step.name}" can never show as passed: the dashboard does not know this program, or not with these options.`]
  if (parts.some(runsOthers)) return [`"${step.name}" can never show as passed: ${DOUBT.others}`]
  if (folder === undefined) return []
  const facts = await readStart(folder, folder, step.command)
  if (facts.doubt === undefined || facts.doubt === 'place') return []
  // Both can still change before the step runs.
  return [`"${step.name}" would not show as passed now: ${facts.script ? 'its script in package.json: ' : ''}${DOUBT[facts.doubt]}`]
}

/** The fields that have a time of their own, `<field>At`: a summary written anew without them must not make them look fresh. */
const TIMED = ['affected', 'story', 'ways', 'ideas', 'claims'] as const

/** What stays from an older file without times of its own is as old as that file. */
function timesOf(sent: SummaryInput, old: TicketSummary | null, at: number): Partial<TicketSummary> {
  const times: Partial<TicketSummary> = {}
  for (const field of TIMED) {
    const time = sent[field] ? at : old?.[field] && (old[`${field}At`] ?? old.updatedAt)
    if (time !== undefined) times[`${field}At`] = time
  }
  return times
}

const LIST = new Intl.ListFormat('en-GB')
/** What could be read of it, and what is to be said of the rest. */
function readClaims(sent: Claims | undefined): { claims?: Claims; unread?: string } {
  const parts = Object.entries(sent ?? {}).filter(([, v]) => v !== undefined) as Array<[string, string]>
  const [read, not] = [parts.filter(([, v]) => v !== UNREAD), parts.flatMap(([name, v]) => (v === UNREAD ? [name] : []))]
  return {
    ...(read.length > 0 && { claims: Object.fromEntries(read) as Claims }),
    ...(not.length > 0 && { unread: `${LIST.format(not)} could not be read: tests is passed, failed or not run, the others are yes or no.` })
  }
}

/**
 * Saves what is there and keeps the rest. Gives what Claude is answered. `hasNotes`: the user lets it write a plan. `codeNow`: which code Claude
 * speaks of when it says how its work stands; undefined when nobody can say, and then its word is held against nothing.
 */
export async function saveSummary(store: TicketStore, id: string, input: SummaryInput, at: number, hasNotes: boolean, codeNow?: () => Promise<ClaimedCode | undefined>): Promise<string> {
  const { testPlan, findings, claims: sentClaims, ...given } = input
  const said: string[] = []
  const { claims: read, unread } = readClaims(hasNotes ? sentClaims : undefined)
  const isPlanned = hasNotes && testPlan !== undefined
  const isFound = hasNotes && findings !== undefined
  const isGiven = Object.values(given).some((v) => v !== undefined)
  // Without a word the summary would only get a new time, and look fresh.
  if (!isGiven && !isPlanned && !isFound && !read) throw new Error(unread ? `Nothing was saved. ${unread}` : 'Nothing was saved: the call had no field.')
  // They stand beside a summary, and nobody has to write one for them, as for a question. git is not asked for what is not kept.
  const hasPlace = read !== undefined && (isGiven || (await store.readSummary(id)) !== null)
  const claims = hasPlace ? read : undefined
  let unkept = read && !hasPlace ? 'this ticket has no summary yet' : undefined
  let unsaid: string | undefined
  if (isGiven || claims) {
    // One that is there and undefined must not take the place of what is saved.
    const { fits: sent, said: ofSent } = fitSummary(Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) as typeof given)
    // Nothing of it could be read. Saved, it would only be a new time.
    const isSent = Object.keys(sent).length > 0
    if (!isSent && !isPlanned && !isFound && !claims) throw new Error(`Nothing was saved. ${ofSent.join(' ')}`)
    // Claude waits for the answer, so nothing that it does itself comes between.
    const isWhole = SUMMARY_FIELDS.every((f) => sent[f] !== undefined) || (claims && (await store.readSummary(id)) !== null)
    const claimsOn = claims && isWhole ? await codeNow?.().catch(() => undefined) : undefined
    const copy = await store.updateSummary(id, (old, isDamaged) => {
      const missing = SUMMARY_FIELDS.filter((f) => (sent[f] ?? old?.[f]) === undefined)
      if (missing.length === 0) {
        // The look at the code of an earlier call can be over later than that of the next one.
        const isOld = claims !== undefined && (old?.claimsAt ?? 0) > at
        if (isOld) unkept = 'a later call has said it anew'
        const its = isOld ? undefined : claims
        if (!isSent && !its) return null
        // How the work stands says nothing of the change: the summary must not look fresh by it. The code of an earlier word goes with that one.
        return { ...sent, ...(its && { claims: its, claimsOn }), ...timesOf({ ...sent, claims: its }, old, at), updatedAt: isSent ? at : (old?.updatedAt ?? at) }
      }
      unsaid = `${isDamaged ? "this ticket's summary cannot be read" : 'this ticket has no summary yet'}, so send all five fields. Missing: ${missing.join(', ')}.`
      return null
    })
    if (unsaid === undefined) said.push(...(isSent ? ['Summary updated.'] : []), ...ofSent, ...(claims && unkept === undefined ? ['Claims saved.'] : []))
    // The plan and the findings beside it are whole, and Claude would have to send them all again.
    else if (!isPlanned && !isFound) throw new Error(`Nothing was saved: ${unsaid as string}`)
    if (copy !== undefined) said.push(`The one before could not be read, so it is kept as ${copy}, and nothing of it is in the new one: send changes, affected, story, ways and ideas again if they were not in this call.`)
  }
  if (isFound) {
    const { list } = await store.updateNote(id, FINDINGS_NOTE, (before) => {
      const next = { ...before, ...findings, updatedAt: at }
      // Another list has its own question, or none.
      if (findings.question === undefined) delete next.question
      return next
    })
    said.push(`Findings saved: ${list.length}.`)
  }
  if (isPlanned) {
    const folder = (await store.get(id))?.worktreePath
    const plan = await store.updateNote(id, PLAN_NOTE, (before) => ({ ...before, ...nextPlan(before, testPlan, at, folder) }))
    said.push(`Test plan saved: ${plan.steps.length} ${plan.steps.length === 1 ? 'step' : 'steps'}.`, ...(await Promise.all(plan.steps.map((s) => hintFor(s, folder)))).flat())
  }
  if (unkept !== undefined) said.push(`Claims not kept, as ${unkept}.`)
  if (unread !== undefined) said.push(unread)
  if (unsaid !== undefined) said.push(`The summary was not saved: ${unsaid}`)
  return said.join(' ')
}

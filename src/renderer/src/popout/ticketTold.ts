// What the page of a window with one ticket hears of it from main. Its store has this ticket alone, with those that are joined to it.
import { useEffect, useState } from 'react'
import { fileOf, whereRowsStand } from '@shared/joined'
import type { Ticket } from '@shared/ticket'
import { getApi } from '../api'
import { noteOthers } from '../dashboard/allTickets'
import { settingsTold } from '../settings/saveSettings'
import { queueEvent, ticketWith, useUi } from '../store'
import { loadThemes } from '../theme/themeChoice'

/** The ticket, its log, which sessions run, and the settings. True once main has said which tickets there are. */
export function useTicketTold(ticketId: string): boolean {
  const [hasAnswer, setHasAnswer] = useState(false)
  useEffect(() => {
    const api = getApi()
    const ui = useUi.getState
    const all = new Map<string, Ticket>()
    /** Which of them are of this window can change with each. */
    const sort = (): void => {
      const { othersOf } = whereRowsStand([...all.values()])
      const its = [...(all.has(ticketId) ? [all.get(ticketId)!] : []), ...(othersOf.get(ticketId) ?? [])]
      const gone = Object.keys({ ...ui().tickets, ...ui().merged }).filter((id) => all.has(id) && !its.some((t) => t.id === id))
      if (gone.length > 0) ui().dropTickets(gone)
      for (const t of its) {
        const known = ticketWith(ui(), t.id)
        if (!known || fileOf(known) !== t) ui().upsertTicket(t)
      }
      noteOthers([...all.values()].filter((t) => !its.includes(t)))
    }
    const offs = [
      api.tickets.onChanged((t) => {
        all.set(t.id, t)
        sort()
      }),
      api.events.onEvent((id, e) => id === ticketId && queueEvent(id, e)),
      api.terminal.onRunningChanged((ids) => ui().setRunning(ids)),
      api.settings.onSaved((s) => {
        const { themeLight, themeDark } = s.appearance
        const known = ui().themes.map((t) => t.id)
        settingsTold(s)
        // A theme from a file that came after this window.
        if (![themeLight, themeDark].every((id) => known.includes(id))) loadThemes().catch(() => undefined)
      })
    ]
    api.tickets
      .list()
      .then(
        (list) => {
          // What was told meanwhile is newer.
          for (const t of list) if (!all.has(t.id)) all.set(t.id, t)
          sort()
          ui().setTickets([])
        },
        () => undefined
      )
      .then(() => setHasAnswer(true))
    api.events.read(ticketId).then((events) => ui().setEvents(ticketId, events), () => undefined)
    api.terminal.running().then((ids) => ui().setRunning(ids), () => undefined)
    return () => offs.forEach((off) => off())
  }, [ticketId])
  return hasAnswer
}

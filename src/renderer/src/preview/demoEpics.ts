// Many tickets for the list "In folders": an epic with as many tasks as asked for, some of them with subtasks, and others around it.
import type { Ticket } from '@shared/ticket'

const HOUR = 3_600_000
const WORDS = ['Save the address', 'Show the delivery date', 'Check the postcode', 'Send the receipt', 'Pay with a gift card', 'Keep the basket for a week', 'Name what is out of stock']
/** Beside those in the epic. */
const OTHERS = 280

export function demoEpics(tasks: number, now: number): Ticket[] {
  const ticket = (key: string, title: string, n: number, over: Partial<Ticket> = {}): Ticket => {
    const at = now - n * HOUR
    return { id: key, source: 'jira', key, title, url: `https://example.com/browse/${key}`, sourceStatus: 'To Do', sourceTime: { at, kind: 'assigned' }, createdAt: at, updatedAt: at, done: false, ...over }
  }
  const epic = { key: 'BIG-1', title: 'Everything about the new shop, from the first page to the last receipt' }
  // As many as asked for are open, and a tenth more are done.
  const inEpic = Array.from({ length: Math.ceil(tasks * 1.1) }, (_, n): Ticket => {
    // Each fifth is a subtask of the one before it.
    const parent = n % 5 === 4 ? { key: `BIG-${n + 1}`, title: WORDS[(n - 1) % WORDS.length]! } : epic
    return ticket(`BIG-${n + 2}`, WORDS[n % WORDS.length]!, n, { parent, ...(n >= tasks && { done: true }) })
  })
  // Ten to a folder, and each third without one.
  const around = Array.from({ length: OTHERS }, (_, n): Ticket => {
    const folder = Math.floor(n / 10) + 1
    return ticket(`MORE-${1000 + n}`, WORDS[(n * 3) % WORDS.length]!, n + 0.5, n % 3 === 2 ? {} : { parent: { key: `MORE-${folder}`, title: `Shop part ${folder}` } })
  })
  return [ticket(epic.key, epic.title, tasks), ...inEpic, ...around]
}

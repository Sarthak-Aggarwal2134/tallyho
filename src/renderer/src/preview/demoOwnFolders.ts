// Folders of one's own for the preview, and what main does with them, in memory. `?folders=1` has some, with thirty threads of one channel in the
// first, one that is empty, and one with as long a name as there can be.
import { chatOf, cleanFolderName, folderNameProblem, withFolder, type Chat, type OwnFolder } from '@shared/folders'
import type { Refusal, TdApi } from '@shared/ipc'
import type { SlackMessage, Ticket } from '@shared/ticket'

const HOUR = 3_600_000
const CHANNEL = 'C0PAYMENTS'
const PERSON = 'D0IVOBRANDT'
const ASKS = ['can you look at the refund that hangs since noon?', 'the receipt has the wrong currency, is that yours?', 'who knows why the card form is slow today?', 'can we ship the new limits this week?', 'the export to the bank stopped at line 40, any idea?']
const PEOPLE = ['Jane Doe', 'Ivo Brandt', 'Mei Li', 'Eva Orr']

function thread(n: number, at: number, channelId: string, channel: string, author: string, text: string): Ticket {
  const ts = `${Math.floor(at / 1000)}.000100`
  const messages: SlackMessage[] = [
    { ts, author, text, mentionsMe: true },
    // Two of three are answered.
    ...(n % 3 === 0 ? [] : [{ ts: `${Math.floor(at / 1000) + 600}.000100`, author: 'Sam Roe', text: 'looking at it', mine: true }])
  ]
  return { id: `demo-thread-${n}`, source: 'slack', key: `SLACK-${400 + n}`, title: `${author}: ${text}`, description: text, slack: { channel, channelId, author, permalink: `https://example.slack.com/archives/${channelId}/p${ts.replace('.', '')}`, threadTs: ts, messages, readAt: at }, sourceTime: { at, kind: 'sent' }, createdAt: at, updatedAt: at, done: false }
}

const chat = (id: string, name: string): Chat => ({ app: 'slack', id, name })

export const demoOwnFolders = (now: number): OwnFolder[] => [
  { id: 'own-payments', name: 'Payments', madeAt: now - 90 * HOUR, conversations: [chat(CHANNEL, '#payments-help')] },
  { id: 'own-empty', name: 'Next quarter', madeAt: now - 5 * HOUR, conversations: [] },
  { id: 'own-long', name: 'Everything that somebody has to look at before the next move', madeAt: now - 80 * HOUR, conversations: [] }
]
export const demoFolderTickets = (now: number): Ticket[] => [
  ...Array.from({ length: 30 }, (_, n) => thread(n + 1, now - (n * 3 + 2) * HOUR, CHANNEL, '#payments-help', PEOPLE[n % PEOPLE.length]!, ASKS[n % ASKS.length]!)),
  ...Array.from({ length: 4 }, (_, n) => thread(n + 41, now - (n * 9 + 4) * HOUR, PERSON, 'Ivo Brandt', 'Ivo Brandt', ASKS[(n + 2) % ASKS.length]!)),
  { ...thread(51, now - 30 * HOUR, 'C0ONCALL01', '#on-call', 'Eva Orr', 'which of the old jobs can go?'), inFolder: 'own-long' }
]

export function createDemoFolders({ first, ticket, save, now }: { first: OwnFolder[]; ticket(id: string): Ticket; save(t: Ticket): Ticket; now(): number }): TdApi['folders'] {
  let folders = first
  let made = 0
  const removed = new Map<string, OwnFolder>()
  const subs = new Set<(all: OwnFolder[]) => void>()
  const set = (next: OwnFolder[]): OwnFolder[] => {
    folders = next
    for (const cb of subs) cb(folders)
    return folders
  }
  const without = (its: Chat | undefined): OwnFolder[] => folders.map((f) => ({ ...f, conversations: f.conversations.filter((c) => c.id !== its?.id) }))
  const refused = (name: string, id?: string): Refusal | undefined => {
    const problem = folderNameProblem(name, folders, id)
    return problem === undefined ? undefined : { refused: problem }
  }
  return {
    list: async () => folders,
    onChanged: (cb) => {
      subs.add(cb)
      return () => void subs.delete(cb)
    },
    put: async (ticketId, to, all) => {
      const t = ticket(ticketId)
      const its = all ? chatOf(t) : undefined
      let folder = to && 'folder' in to ? to.folder : null
      if (to && 'name' in to) {
        const name = cleanFolderName(to.name)
        const no = refused(name)
        if (no) return no
        folder = `own-new-${++made}`
        set([...folders, { id: folder, name, madeAt: now(), conversations: [] }])
      }
      if (its) set(without(its).map((f) => (f.id === folder ? { ...f, conversations: [...f.conversations, its] } : f)))
      return { ticket: its && to === null ? t : save(withFolder(t, its || folder === null ? undefined : folder)), folder, folders }
    },
    rename: async (id, typed) => {
      const name = cleanFolderName(typed)
      return refused(name, id) ?? set(folders.map((f) => (f.id === id ? { ...f, name } : f)))
    },
    remove: async (id) => {
      const its = folders.find((f) => f.id === id)
      if (its) removed.set(id, its)
      return set(folders.filter((f) => f.id !== id))
    },
    putBack: async (id) => {
      const its = removed.get(id)
      if (!its) return { refused: 'That folder is not there any more.' }
      return refused(its.name) ?? set([...folders, its])
    }
  }
}

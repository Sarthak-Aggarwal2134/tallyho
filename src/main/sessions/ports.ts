// The port of each ticket: who gets which number, and whether something listens on it. Nothing here ends a process, whatever it finds: it
// only connects, and asks the system which folder a program works in.
import { execFile } from 'node:child_process'
import { connect } from 'node:net'
import { sep } from 'node:path'
import { nextPort } from '@shared/port'
import type { Ticket } from '@shared/ticket'
import { realPathOf } from '../git/worktrees'
import type { TicketStore } from '../store/ticketStore'

/**
 * Both, as `localhost` is either: a server of Node that is told to listen on "localhost" is on ::1 alone on a Mac (measured on 28 December
 * 2026), and one that is told 127.0.0.1 only there. A server for the whole network answers on both.
 */
const HOSTS = ['127.0.0.1', '::1']
const CONNECT_MS = 1000

/** One that does not answer in time is one all the same: something holds the port. */
function answers(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host })
    const end = (is: boolean): void => {
      socket.destroy()
      resolve(is)
    }
    socket.setTimeout(CONNECT_MS, () => end(true))
    socket.once('connect', () => end(true))
    socket.once('error', () => end(false))
  })
}

/** Whether something on this Mac listens on the port. */
export const isListening = async (port: number): Promise<boolean> => (await Promise.all(HOSTS.map((host) => answers(port, host)))).includes(true)

const LSOF = '/usr/sbin/lsof'
const ASK_MS = 2000
/**
 * What it could say, also when it ends with an error: it does so when one of several things was not found. One that hangs, as on a disk that is gone, is
 * not waited for: every later start stands behind this one.
 */
const ask = (file: string, args: string[]): Promise<string[]> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve([]), ASK_MS)
    execFile(file, args, { timeout: ASK_MS, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 }, (_e, stdout) => {
      clearTimeout(timer)
      resolve(stdout.split('\n'))
    })
  })
const those = (lines: string[], field: string): string[] => lines.filter((l) => l.startsWith(field)).map((l) => l.slice(1))

/** Whether what listens on the port works in this folder or below it: then it is a server that the ticket's own session or setup has left running. */
export async function worksIn(port: number, folder: string, lsof = LSOF): Promise<boolean> {
  const pids = those(await ask(lsof, ['-nP', '-a', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp']), 'p')
  if (pids.length === 0) return false
  const root = await realPathOf(folder)
  return those(await ask(lsof, ['-nP', '-a', '-d', 'cwd', '-p', pids.join(','), '-Fn']), 'n').some((cwd) => cwd === root || cwd.startsWith(root + sep))
}

export interface PortsDeps {
  store: Pick<TicketStore, 'listAll' | 'update'>
  isListening(port: number): Promise<boolean>
  worksIn(port: number, folder: string): Promise<boolean>
}

export interface Ports {
  /**
   * The port for a launch in `folder`, saved with the ticket. It stays the same for good, unless something listens there that does not work in that folder:
   * then the ticket gets the next free one, and `portWas` until the launch after. Never rejects: a start does not fail for want of a port.
   */
  forLaunch(ticketId: string, folder: string): Promise<number | undefined>
}

/** How many are tried. More that are taken in a row are no chance. */
const MAX_TRIES = 50

export function createPorts(d: PortsDeps): Ports {
  /** One ticket after another: two that start at once would both find the same number free. */
  let queue: Promise<unknown> = Promise.resolve()

  async function free(tickets: Ticket[]): Promise<number | undefined> {
    const given = tickets.flatMap((t) => t.port ?? [])
    for (let n = 0; n < MAX_TRIES; n++) {
      const port = nextPort(given)
      if (port === undefined || !(await d.isListening(port))) return port
      given.push(port)
    }
    return undefined
  }

  async function give(ticketId: string, folder: string): Promise<number | undefined> {
    // Hidden and done ones too: their numbers are theirs.
    const tickets = await d.store.listAll()
    const its = tickets.find((t) => t.id === ticketId)
    if (!its) return undefined
    const { port: had, portWas } = its
    const isShared = had !== undefined && tickets.some((t) => t.id !== ticketId && t.port === had)
    const isIts = had !== undefined && !isShared && (!(await d.isListening(had)) || (await d.worksIn(had, folder)))
    if (isIts && portWas === undefined) return had
    const port = isIts ? had : await free(tickets)
    if (port === undefined) return undefined
    // No change of the ticket that anybody waits for: its time stays, and so does its place in the list.
    await d.store.update(ticketId, (t) => {
      const next: Ticket = { ...t, port }
      delete next.portWas
      delete next.wasShared
      return isIts || had === undefined ? next : { ...next, portWas: had, ...(isShared && { wasShared: true }) }
    })
    return port
  }

  return {
    forLaunch(ticketId, folder) {
      const run = queue.then(() => give(ticketId, folder)).catch(() => undefined)
      queue = run
      return run
    }
  }
}

/** How often a port is looked at for the window, at most. */
const LOOK_MS = 10_000

/** For the header of a ticket that is on screen: whether something listens on its port. Two windows that ask have one answer. */
export function createPortLook(d: { isListening(port: number): Promise<boolean>; now(): number }): { isOpen(port: number): Promise<boolean> } {
  const looks = new Map<number, { at: number; answer: Promise<boolean> }>()
  return {
    isOpen(port) {
      const last = looks.get(port)
      const at = d.now()
      if (last && at >= last.at && at - last.at < LOOK_MS) return last.answer
      const answer = d.isListening(port)
      looks.set(port, { at, answer })
      return answer
    }
  }
}

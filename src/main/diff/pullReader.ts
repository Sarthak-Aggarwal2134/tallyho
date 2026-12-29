// A pull request as GitHub has it, read with the user's `gh`. Nothing of it is checked out, and nothing of it is run: it is the work of
// somebody else. These calls only read; the one that writes is in reviewSender.ts.
import * as z from 'zod'
import { boundedBody, isOf, linesOf, parsePatch, pictureKind, type DiffFile, type PatchFile, type ReadBody } from '@shared/diff'
import { parsePull, shortName, type Pull, type PullAddress, type PullResult } from '@shared/pulls'
import { problemOf, type Gh, type GhEnd } from './gh'
import { CHECKS_FIELDS, STANDS_FIELDS, standsOf, type Stands } from './pullChecks'

const FIELDS = 'number,title,body,url,state,isDraft,author,baseRefName,headRefName,headRefOid'
const viewSchema = z.object({
  number: z.number(),
  title: z.string(),
  body: z.string(),
  url: z.string(),
  state: z.string(),
  isDraft: z.boolean(),
  author: z.object({ login: z.string() }).nullish(),
  baseRefName: z.string(),
  headRefName: z.string(),
  headRefOid: z.string().regex(/^[0-9a-f]{40,64}$/)
})

/** What is kept of one that was read, for as long as the app runs. */
export interface ReadPull {
  at: PullAddress
  pull: Pull
  files: Map<string, PatchFile>
  /** The whole files that were asked for, at this commit. */
  afters: Map<string, string[]>
  /** Its review and its checks. Of the ticket's own one alone, and empty when GitHub would not say them. */
  stands: Stands
}
/** One of these: the ticket's own by its branch, one of its repo by number, or any other by its address. */
export type Which = { is: 'own'; folder: string } | { is: 'number'; folder: string; number: number } | { is: 'address'; at: PullAddress }

export interface PullReader {
  read(which: Which): Promise<{ ok: true; read: ReadPull } | Extract<PullResult, { ok: false }>>
  /** The commit that its branch is at now, or why nobody can say. */
  commitNow(at: PullAddress): Promise<{ commit: string } | { reason: string }>
  /** All lines of a file as it is there, for what stands between its parts. Null when GitHub does not give them, or they are others. */
  after(read: ReadPull, path: string): Promise<string[] | null>
}

const MAX_AFTER = 2 * 1024 * 1024
const HTTP_READ = ['api', '--method', 'GET']

const fileOf = (f: PatchFile): DiffFile => ({ path: f.path, state: f.state, ...(!f.isBinary && { added: f.added, removed: f.removed }), ...(f.was !== undefined && { was: f.was }) })

/** The lines of one file of it, within the same bounds as those of a ticket. */
export function pullBody(f: PatchFile, whole: boolean, after?: string[]): ReadBody {
  if (f.isBinary) return { is: 'binary', ...(pictureKind(f.path) && { picture: pictureKind(f.path)! }) }
  if (f.hunks.length === 0) return { is: 'nothing', why: f.was !== undefined ? 'renamed' : f.hasOtherMode ? 'rights' : 'empty' }
  return boundedBody(f.hunks, whole, { after, noEnd: f.noEnd })
}

export function createPullReader(gh: Gh): PullReader {
  const refused = (end: GhEnd, host?: string): Extract<PullResult, { ok: false }> => {
    const { why, reason } = problemOf(end, host)
    return { ok: false, why, reason }
  }
  const failed = (reason: string): Extract<PullResult, { ok: false }> => ({ ok: false, why: 'other', reason })

  async function commitNow({ url, host }: PullAddress): Promise<{ commit: string } | { reason: string }> {
    const end = await gh(['pr', 'view', url, '--json', 'headRefOid'])
    if (end.code !== 0) return { reason: problemOf(end, host).reason }
    try {
      return { commit: viewSchema.pick({ headRefOid: true }).parse(JSON.parse(end.stdout)).headRefOid }
    } catch {
      return { reason: 'gh gave an answer that the app cannot read. Update gh, and try again.' }
    }
  }

  /** By itself, as some sign-ins may read a pull request and not its checks: then nothing else is lost. */
  const standsNow = async (url: string): Promise<Stands> => {
    const [end, runs] = await Promise.all([gh(['pr', 'view', url, '--json', STANDS_FIELDS]), gh(['pr', 'checks', url, '--json', CHECKS_FIELDS]).catch(() => undefined)])
    return end.code === 0 ? standsOf(end.stdout, runs?.stdout) : {}
  }

  return {
    commitNow,

    async read(which) {
      const cwd = which.is === 'address' ? {} : { cwd: which.folder }
      const named = which.is === 'own' ? [] : [which.is === 'number' ? String(which.number) : which.at.url]
      // Its branch can move between the two calls: then the lines would be of another commit than the one that is named.
      for (let tries = 0; tries < 2; tries++) {
        const seen = await gh(['pr', 'view', ...named, '--json', FIELDS], cwd)
        if (seen.code !== 0) return refused(seen, which.is === 'address' ? which.at.host : undefined)
        let view: z.output<typeof viewSchema>
        try {
          view = viewSchema.parse(JSON.parse(seen.stdout))
        } catch {
          return failed('gh gave an answer that the app cannot read. Update gh, and try again.')
        }
        const at = parsePull(view.url)
        // A repo can have moved to another name, but not to another server.
        if (!at || (which.is === 'address' && (at.number !== which.at.number || at.host !== which.at.host))) return failed('GitHub answered about another address than a pull request.')
        const [patch, stands] = await Promise.all([gh(['pr', 'diff', at.url, '--color', 'never']), which.is === 'own' ? standsNow(at.url) : {}])
        if (patch.code !== 0) return refused(patch, at.host)
        const now = await commitNow(at)
        if ('reason' in now) return failed(now.reason)
        if (now.commit !== view.headRefOid) continue
        const files = parsePatch(patch.stdout)
        const state = view.state === 'MERGED' ? 'merged' : view.state === 'CLOSED' ? 'closed' : view.isDraft ? 'draft' : 'open'
        const pull: Pull = { on: at.url, name: shortName(at), title: view.title, body: view.body, state, author: view.author?.login ?? '', base: view.baseRefName, head: view.headRefName, commit: view.headRefOid, files: files.map(fileOf) }
        return { ok: true, read: { at, pull, files: new Map(files.map((f) => [f.path, f])), afters: new Map(), stands } }
      }
      return failed('Somebody is pushing to this pull request just now. Try again in a moment.')
    },

    async after({ at, pull, files, afters }, path) {
      const known = afters.get(path)
      if (known) return known
      const file = files.get(path)
      if (!file || file.state === 'deleted' || file.isBinary) return null
      // Each part of the name by itself, so that none of its characters is read as part of the address.
      const where = `repos/${at.owner}/${at.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${pull.commit}`
      const end = await gh([...HTTP_READ, '--hostname', at.host, '-H', 'Accept: application/vnd.github.raw+json', where])
      if (end.code !== 0 || end.stdout.length > MAX_AFTER || end.stdout.includes('\0')) return null
      const lines = linesOf(end.stdout)
      if (!isOf(lines, file.hunks)) return null
      afters.set(path, lines)
      return lines
    }
  }
}

// Which refs of a repo tell what is on the server of a branch, as far as this Mac knows since its last fetch. A repo can have several servers, and one
// that fetches only some branches never hears of the others: then nobody here can say what is on it.
import { git, type GitOptions } from '../git/git'

const SETTINGS = '^(branch\\..*\\.(pushremote|remote|merge)|remote\\.(pushdefault|.*\\.(url|fetch)))$'

interface Spec {
  from: string
  to: string
}
/** `+refs/heads/*:refs/remotes/origin/*`. A name alone is that of a branch, and `^` leaves out what the others name. */
const readSpec = (text: string): Spec & { isNot: boolean } => {
  const isNot = text.startsWith('^')
  const [from = '', to = ''] = text.replace(/^[+^]/, '').split(':')
  return { from: from.startsWith('refs/') ? from : `refs/heads/${from}`, to, isNot }
}
const fits = (pattern: string, ref: string): boolean => {
  const [before = '', after] = pattern.split('*')
  return after === undefined ? pattern === ref : ref.length >= before.length + after.length && ref.startsWith(before) && ref.endsWith(after)
}
/** For `git rev-list`. Without a sign of its own such a pattern would be taken for a folder of refs. */
const asGlob = (to: string): string => `--glob=${to.includes('*') ? to : `${to.slice(0, -1)}[${to.at(-1)!}]`}`

/**
 * What `git rev-list` is to be told, so that it names all commits that the server of this branch has. The server is where the branch is pushed to, else
 * where it comes from, else `origin`, else the only one. Undefined when there is none, when it is an address without a name, when it was never
 * fetched from, or when what is fetched from it leaves this branch out.
 */
export async function serverRefs(folder: string, branch: string, quiet: GitOptions): Promise<string[] | undefined> {
  const said = await git(folder, ['config', '--null', '--get-regexp', SETTINGS], quiet).catch(() => '')
  const all = said.split('\0').filter(Boolean).map((record): [string, string] => {
    const end = record.indexOf('\n')
    return end === -1 ? [record, ''] : [record.slice(0, end), record.slice(end + 1)]
  })
  const setting = (name: string): string | undefined => all.findLast(([key]) => key === name)?.[1]
  const remotes = new Set(all.flatMap(([key]) => /^remote\.([\s\S]+)\.(?:url|fetch)$/.exec(key)?.[1] ?? []))
  const upstream = setting(`branch.${branch}.remote`)
  const name = setting(`branch.${branch}.pushremote`) ?? setting('remote.pushdefault') ?? (upstream === '.' ? undefined : upstream) ?? (remotes.has('origin') ? 'origin' : remotes.size === 1 ? [...remotes][0] : undefined)
  if (name === undefined || !remotes.has(name)) return undefined

  const specs = all.filter(([key]) => key === `remote.${name}.fetch`).map(([, text]) => readSpec(text))
  const isFetched = (ref: string): boolean => specs.some((s) => !s.isNot && s.to !== '' && fits(s.from, ref)) && !specs.some((s) => s.isNot && fits(s.from, ref))
  // It can have another name there.
  const there = upstream === name ? setting(`branch.${branch}.merge`) : undefined
  if (![`refs/heads/${branch}`, ...(there === undefined ? [] : [there])].every(isFetched)) return undefined
  const kept = specs.flatMap((s) => (s.isNot || s.to === '' ? [] : [s.to]))
  const known = await git(folder, ['for-each-ref', '--count=1', '--format=%(refname)', ...kept.map((to) => to.replace(/\/\*$/, ''))], quiet).catch(() => '')
  return known === '' ? undefined : kept.map(asGlob)
}

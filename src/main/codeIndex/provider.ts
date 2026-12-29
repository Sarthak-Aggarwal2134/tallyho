// The graph of the Graph tab, made of the app's own index: always of the ticket's code, and nothing has to be built.
import type { CodeGraph } from '@shared/codeGraph'
import { git } from '../git/git'
import { defaultTips, sharedCommits } from '../graph/changes'
import type { GraphProvider } from '../graph/service'
import type { IndexClient } from './client'
import { LIMITS } from './files'

/**
 * The graph is of the commit where the ticket's work began, since `changes.ts` tells a change in the lines of the graph's commit: with it they
 * always fit, whatever was added above. That commit is in the branch, so nothing is approximate. What the changed files use by now is in it
 * too. Without any commit it is of the folder as it is.
 */
export function createIndexProvider(client: IndexClient): GraphProvider {
  const beginOf = async (dir: string): Promise<string | undefined> => {
    const { tips } = await defaultTips(dir).catch(() => ({ tips: [] }))
    const [first] = tips.length === 0 ? [] : await sharedCommits(dir, ['HEAD', ...tips])
    return first ?? ((await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD'], { timeoutMs: LIMITS.listMs }).catch(() => '')).trim() || undefined)
  }
  return {
    async load(dir): Promise<CodeGraph | null> {
      const commit = await beginOf(dir)
      const graph = await client.ask('graph', { dir, ...(commit !== undefined && { commit }) })
      return graph.nodes.length === 0 ? null : graph
    }
  }
}
